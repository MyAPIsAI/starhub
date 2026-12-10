import { ConsoleTime as ConsoleTimestamp } from "../components/console-time";
import { useGatewayDraft } from "./gateway-draft-guard";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../components/ui/button";
import { ConfirmDialog } from "../components/ui/overlay";
import { ApiError, apiGet, apiPost, apiPut } from "../lib/api/http";
import {
  ROLE_ROOT,
  useSessionQueryIdentity,
  useSystemAccess,
} from "../lib/system-access";
import { useSettingsText } from "./settings-text";
import "./gateway-settings.css";
import "./upstream-protection.css";

type Policy = {
  enabled: boolean;
  retry: boolean;
  retry_status_codes: string;
  no_retry_status_codes: string;
} & Record<string, number | boolean | string>;
type Snapshot = {
  version: number;
  value: string;
  history: {
    id: number;
    created_at: number;
    actor_id: number;
    new_value: string;
  }[];
};
type Health = {
  version: number;
  id: string;
  channel_id: number;
  model: string;
  scope: string;
  capability: string;
  stream: boolean;
  failures: number;
  open_until: number;
  lease_until: number;
  reason: string;
  probe_result: string;
  updated_at: number;
};
type Event = {
  id: string;
  request_id: string;
  channel_id: number;
  model: string;
  kind: string;
  class: string;
  status: number;
  sent: boolean;
  retry: boolean;
  decision: string;
  routing_stage?: string;
  fallback_reason?: string;
  protection_overrides?: string;
  open_until: number;
  created_at: number;
};
const fields = [
  [
    "fallback_interval_seconds",
    "受保护资源兜底最小间隔（秒）",
    "Protected fallback minimum interval (seconds)",
    "الحد الأدنى بين محاولات الاحتياط المحمية بالثواني",
    1,
    3600,
  ],
  [
    "max_attempts",
    "最多尝试次数（含首次）",
    "Maximum attempts (including first)",
    "الحد الأقصى للمحاولات",
    1,
    10,
  ],
  [
    "retry_window_seconds",
    "重试时间预算（秒）",
    "Retry window (seconds)",
    "مهلة إعادة المحاولة بالثواني",
    1,
    600,
  ],
  [
    "failure_threshold",
    "连续失败阈值",
    "Consecutive failure threshold",
    "حد الإخفاقات المتتالية",
    1,
    100,
  ],
  [
    "open_seconds",
    "首次熔断（秒）",
    "Initial open interval (seconds)",
    "مدة العزل الأولية بالثواني",
    1,
    3600,
  ],
  [
    "max_open_seconds",
    "最大故障退避（秒）",
    "Maximum failure backoff (seconds)",
    "أقصى تراجع للأعطال بالثواني",
    1,
    3600,
  ],
  [
    "rate_limit_seconds",
    "429 默认冷却（秒）",
    "Default 429 cooldown (seconds)",
    "تبريد 429 الافتراضي بالثواني",
    1,
    86400,
  ],
  [
    "isolation_seconds",
    "凭证与额度复查间隔（秒）",
    "Credential and quota recheck (seconds)",
    "فترة فحص الاعتماد والحصة بالثواني",
    60,
    86400,
  ],
  [
    "probe_concurrency",
    "探测并发上限",
    "Concurrent probe limit",
    "حد الفحوص المتزامنة",
    1,
    16,
  ],
  [
    "probe_timeout_seconds",
    "探测超时（秒）",
    "Probe timeout (seconds)",
    "مهلة الفحص بالثواني",
    1,
    120,
  ],
] as const;

function useProtectionLabels() {
  const { text } = useSettingsText();
  const labels: Record<string, string> = {
    normal: text("正常选路", "Normal routing", "التوجيه العادي"),
    platform_fallback: text("平台后备", "Platform fallback", "احتياطي المنصة"),
    ordinary_fallback: text(
      "普通渠道兜底",
      "Ordinary channel fallback",
      "القناة الاحتياطية",
    ),
    normal_candidates_exhausted: text(
      "正常资源已耗尽",
      "Normal candidates exhausted",
      "نفدت الموارد العادية",
    ),
    normal_and_platform_candidates_exhausted: text(
      "正常及平台后备资源已耗尽",
      "Normal and platform candidates exhausted",
      "نفدت الموارد العادية واحتياطي المنصة",
    ),
    manual_reset: text("人工解除", "Manually reset", "إلغاء يدوي"),
    resource_protected: text("资源保护中", "Resource protected", "المورد محمي"),
    not_sent: text(
      "跳过，未发起调用",
      "Skipped; not sent",
      "تم التخطي دون إرسال",
    ),
    success: text("成功", "Success", "نجاح"),
    local_protection_cleared: text(
      "已解除本地资源保护",
      "Local resource protection cleared",
      "أُزيلت حماية المورد المحلية",
    ),
    handshake_success: text(
      "握手成功，尚未确认业务完成",
      "Handshake succeeded; business completion pending",
      "نجاح الاتصال؛ بانتظار اكتمال الطلب",
    ),
    business_incomplete: text(
      "业务未正常完成",
      "Business response incomplete",
      "لم تكتمل الاستجابة",
    ),
    fallback_recovered: text(
      "兜底成功，已恢复",
      "Recovered by fallback",
      "تم التعافي عبر الاحتياطي",
    ),
    fallback_recovery_skipped: text(
      "保护已变化，跳过恢复",
      "Protection changed; recovery skipped",
      "تغيرت الحماية؛ تم تخطي التعافي",
    ),
    protection_changed: text(
      "保护版本已变化",
      "Protection version changed",
      "تغير إصدار الحماية",
    ),
    protection_cleared: text(
      "已解除对应保护",
      "Matching protection cleared",
      "أُزيلت الحماية المطابقة",
    ),
    failure: text("失败", "Failure", "فشل"),
    unknown: text("结果不确定", "Unknown", "غير معروف"),
    recovered: text("已恢复", "Recovered", "تم التعافي"),
    rate_limited: text("上游限流", "Upstream rate limit", "حد طلبات المنبع"),
    credential_rejected: text(
      "凭证被拒绝",
      "Credential rejected",
      "رفض الاعتماد",
    ),
    quota_exhausted: text(
      "上游额度不足",
      "Upstream quota exhausted",
      "نفاد حصة المنبع",
    ),
    model_unavailable: text(
      "模型不可用",
      "Model unavailable",
      "النموذج غير متاح",
    ),
    upstream_failure: text("上游故障", "Upstream failure", "عطل المنبع"),
    protocol_failure: text(
      "响应不完整",
      "Incomplete response",
      "استجابة غير مكتملة",
    ),
    transport_failure: text(
      "连接失败或超时",
      "Connection failure or timeout",
      "فشل الاتصال أو انتهاء المهلة",
    ),
    request_rejected: text("请求被拒绝", "Request rejected", "رفض الطلب"),
    local_error: text("本地错误", "Local error", "خطأ محلي"),
    client_disconnected: text(
      "客户端断开",
      "Client disconnected",
      "انقطاع العميل",
    ),
    completed: text("已完成", "Completed", "مكتمل"),
    retry_other_channel: text(
      "选择其他渠道重试",
      "Retry another channel",
      "إعادة المحاولة بقناة أخرى",
    ),
    response_started: text(
      "响应已开始",
      "Response already started",
      "بدأت الاستجابة",
    ),
    request_cancelled: text("请求已取消", "Request cancelled", "أُلغي الطلب"),
    already_settled: text("已结算", "Already settled", "تمت التسوية"),
    strict_affinity: text("严格亲和禁止切换", "Strict affinity", "ارتباط صارم"),
    retry_disabled_by_affinity: text(
      "亲和规则禁止重试",
      "Affinity prohibits retry",
      "الارتباط يمنع الإعادة",
    ),
    retry_disabled: text("重试已关闭", "Retry disabled", "الإعادة معطلة"),
    not_retryable: text("不可重试", "Not retryable", "غير قابل للإعادة"),
    unsafe_replay: text("无法安全重放", "Unsafe to replay", "إعادة غير آمنة"),
    attempt_budget_exhausted: text(
      "尝试次数耗尽",
      "Attempt budget exhausted",
      "نفدت المحاولات",
    ),
    retry_window_exhausted: text(
      "重试时间耗尽",
      "Retry window exhausted",
      "انتهت مهلة الإعادة",
    ),
    probe_completed: text("探测完成", "Probe completed", "اكتمل الفحص"),
    probe_not_applicable: text(
      "需人工检查或专用探测",
      "Manual review or dedicated probe required",
      "يتطلب مراجعة أو فحصاً مخصصاً",
    ),
    probe_cancelled: text("探测已取消", "Probe cancelled", "أُلغي الفحص"),
    probe_blocked: text(
      "等待其他保护解除",
      "Waiting for other protection",
      "بانتظار رفع الحماية الأخرى",
    ),
    interface: text(
      "接口与流式模式",
      "Interface and streaming mode",
      "الواجهة ووضع البث",
    ),
    handshake_completed: text(
      "握手完成",
      "Handshake completed",
      "اكتملت المصافحة",
    ),
    model: text("渠道与模型", "Channel and model", "القناة والنموذج"),
    credential: text("凭证", "Credential", "الاعتماد"),
    credential_model: text(
      "凭证与模型",
      "Credential and model",
      "الاعتماد والنموذج",
    ),
  };
  return (value: string) => labels[value] ?? value ?? "—";
}

function validStatusCodes(value: string) {
  if (value.length > 2048) return false;
  if (!value.trim()) return true;
  return value
    .replaceAll("，", ",")
    .split(",")
    .every((item) => {
      const token = item.trim();
      if (!/^[45]\d{2}(-[45]\d{2})?$/.test(token)) return false;
      const [first, last = first] = token.split("-").map(Number);
      return first <= last;
    });
}

export function readUpstreamSnapshot(data: Snapshot) {
  if (
    !data ||
    !Number.isSafeInteger(data.version) ||
    data.version < 0 ||
    !Array.isArray(data.history)
  )
    throw new Error("Invalid upstream policy response");
  const policy = {
    retry_status_codes: "",
    no_retry_status_codes: "400",
    ordinary_fallback: true,
    fallback_interval_seconds: 30,
    ...JSON.parse(data.value),
  } as Policy;
  if (
    !["enabled", "retry", "ordinary_fallback"].every(
      (key) => typeof policy[key] === "boolean",
    ) ||
    !fields.every(
      ([key, , , , min, max]) =>
        Number.isInteger(policy[key]) &&
        Number(policy[key]) >= min &&
        Number(policy[key]) <= max,
    ) ||
    typeof policy.retry_status_codes !== "string" ||
    typeof policy.no_retry_status_codes !== "string" ||
    !validStatusCodes(policy.retry_status_codes) ||
    !validStatusCodes(policy.no_retry_status_codes) ||
    Number(policy.max_open_seconds) < Number(policy.open_seconds)
  )
    throw new Error("Invalid upstream policy values");
  return { ...data, policy };
}

export function UpstreamProtectionSettings() {
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const query = useQuery({
    queryKey: ["upstream-policy", ...identity],
    queryFn: async ({ signal }) =>
      readUpstreamSnapshot(
        await apiGet<Snapshot>("/api/option/upstream", signal),
      ),
    retry: false,
  });
  const client = useQueryClient();
  const [draft, setDraft] = useState<{
    version: number;
    values: Policy;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const data = query.data;
  const values: Policy | null = draft?.values ?? data?.policy ?? null;
  const save = useMutation({
    mutationFn: (input: NonNullable<typeof draft>) =>
      apiPut<{ applied: boolean }>("/api/option/upstream", {
        expected_version: input.version,
        value: JSON.stringify(input.values),
      }),
    onSuccess: async (result) => {
      setDraft(null);
      setNotice(
        result.applied
          ? text(
              "配置已保存并加载。",
              "Settings saved and loaded.",
              "تم حفظ الإعدادات وتحميلها.",
            )
          : text(
              "配置已保存，等待同步。",
              "Saved; synchronization pending.",
              "حُفظت؛ المزامنة معلقة.",
            ),
      );
      await Promise.all([
        query.refetch(),
        client.invalidateQueries({ queryKey: ["option-status"] }),
        client.invalidateQueries({ queryKey: ["gateway-options"] }),
      ]);
    },
  });
  useGatewayDraft(!!draft || save.isPending);
  useEffect(() => {
    if (!draft) return;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [draft]);
  const edit = (key: string, value: number | boolean | string) => {
    if (!data || !values) return;
    setNotice("");
    save.reset();
    setDraft({
      version: draft?.version ?? data.version,
      values: { ...values, [key]: value },
    });
  };
  const conflict =
    (!!draft && draft.version !== data?.version) ||
    (save.error instanceof ApiError && save.error.status === 409);
  const valid =
    values &&
    fields.every(
      ([key, , , , min, max]) =>
        Number.isInteger(values[key]) &&
        Number(values[key]) >= min &&
        Number(values[key]) <= max,
    ) &&
    Number(values.max_open_seconds) >= Number(values.open_seconds) &&
    validStatusCodes(values.retry_status_codes) &&
    validStatusCodes(values.no_retry_status_codes);
  return (
    <section className="gateway-panel upstream-panel">
      <h2>
        {text(
          "上游重试与资源熔断",
          "Upstream retries and circuit protection",
          "إعادة المحاولة وحماية الموارد",
        )}
      </h2>
      <p className="gateway-description">
        {text(
          "保护普通渠道和资源路由。熔断不移除模型能力或持久绑定；恢复探测会产生少量上游用量，不向用户扣费。",
          "Protects channel and resource routes. Model capabilities and bindings remain available. Recovery probes use a small amount of upstream capacity without charging users.",
          "تحمي القنوات والموارد دون إزالة القدرات أو الارتباطات. تستهلك الفحوص قدراً صغيراً من المنبع دون رسوم للمستخدمين.",
        )}
      </p>
      {query.isPending && <p>{text("加载中…", "Loading…", "جارٍ التحميل…")}</p>}
      {query.isError && (
        <p role="alert">
          {text(
            "无法读取配置，请确认后端已更新。",
            "Could not load settings. Ensure the backend is updated.",
            "تعذر تحميل الإعدادات. تحقق من تحديث الخادم.",
          )}
        </p>
      )}
      {values && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (draft && valid && !conflict) save.mutate(draft);
          }}
        >
          <fieldset
            className="gateway-fields"
            disabled={save.isPending || query.isError}
          >
            <legend className="sr-only">
              {text("保护策略", "Protection policy", "سياسة الحماية")}
            </legend>
            {(
              [
                [
                  "ordinary_fallback",
                  text(
                    "启用普通渠道兜底（允许突破流量规则）",
                    "Enable ordinary fallback (bypass traffic rules)",
                    "تمكين القنوات الاحتياطية مع تجاوز قواعد توزيع الحركة",
                  ),
                ],
                [
                  "retry",
                  text(
                    "启用跨渠道重试",
                    "Enable channel retry",
                    "تمكين إعادة المحاولة",
                  ),
                ],
                [
                  "enabled",
                  text(
                    "启用资源熔断与恢复探测",
                    "Enable protection and recovery probes",
                    "تمكين الحماية وفحوص التعافي",
                  ),
                ],
              ] as const
            ).map(([key, label]) => (
              <label className="gateway-toggle" key={key}>
                <input
                  type="checkbox"
                  checked={Boolean(values[key])}
                  onChange={(event) => edit(key, event.target.checked)}
                />
                {label}
              </label>
            ))}
            {[
              {
                title: text(
                  "兜底与重试",
                  "Fallback and retry",
                  "الاحتياط وإعادة المحاولة",
                ),
                start: 0,
                end: 3,
              },
              {
                title: text(
                  "熔断与冷却",
                  "Circuit protection and cooldown",
                  "الحماية والتبريد",
                ),
                start: 3,
                end: 8,
              },
              {
                title: text("恢复探测", "Recovery probes", "فحوص التعافي"),
                start: 8,
                end: 10,
              },
            ].map(({ title, start, end }) => (
              <div className="upstream-field-group" key={start}>
                <h3>{title}</h3>
                {fields.slice(start, end).map(([key, zh, en, ar, min, max]) => (
                  <div className="gateway-field" key={key}>
                    <label htmlFor={`upstream-${key}`}>
                      {text(zh, en, ar)}
                    </label>
                    <div className="gateway-number">
                      <input
                        id={`upstream-${key}`}
                        type="number"
                        min={min}
                        max={max}
                        step={1}
                        required
                        value={
                          Number.isFinite(values[key])
                            ? String(values[key])
                            : ""
                        }
                        onChange={(event) =>
                          edit(
                            key,
                            event.target.value === ""
                              ? NaN
                              : Number(event.target.value),
                          )
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            ))}
            <h3 className="upstream-status-heading">
              {text("状态码规则", "Status code rules", "قواعد رموز الحالة")}
            </h3>
            {(
              [
                [
                  "retry_status_codes",
                  text(
                    "需要重试的状态码",
                    "Retry status codes",
                    "رموز الحالة لإعادة المحاولة",
                  ),
                  "401,429,500-599",
                ],
                [
                  "no_retry_status_codes",
                  text(
                    "不重试的状态码",
                    "Do not retry status codes",
                    "رموز الحالة دون إعادة المحاولة",
                  ),
                  "400",
                ],
              ] as const
            ).map(([key, label, placeholder]) => (
              <div className="gateway-field" key={key}>
                <label htmlFor={`upstream-${key}`}>{label}</label>
                <div className="gateway-number">
                  <input
                    id={`upstream-${key}`}
                    type="text"
                    dir="ltr"
                    maxLength={2048}
                    value={values[key]}
                    placeholder={placeholder}
                    aria-invalid={!validStatusCodes(values[key])}
                    aria-describedby="upstream-status-help"
                    onChange={(event) => edit(key, event.target.value)}
                  />
                </div>
                {!validStatusCodes(values[key]) && (
                  <small role="alert">
                    {text(
                      "请输入 400–599 的状态码或升序范围，以逗号分隔。",
                      "Enter codes or ascending ranges from 400 to 599, separated by commas.",
                      "أدخل رموزًا أو نطاقات تصاعدية من 400 إلى 599 مفصولة بفواصل.",
                    )}
                  </small>
                )}
              </div>
            ))}
          </fieldset>
          <p className="gateway-rule">
            {text(
              "普通兜底仅在正常及平台后备渠道耗尽后启用，使用渠道默认优先级和权重，允许选中流量规则中权重为 0 或未加入规则的渠道。关闭后不进入普通兜底。人工禁用和授权限制始终有效；商业模式等待首份路由快照。受保护资源按同一渠道凭证共享兜底间隔，429 冷却期间不调用。",
              "Ordinary fallback runs after normal and platform candidates are exhausted. It uses channel defaults and may select zero-weight or unlisted channels. Disabling it removes this final stage. Manual denials and authorization remain enforced; commercial mode waits for its first routing snapshot. Protected fallback attempts share an interval per channel credential across replicas; 429 cooldowns are honored.",
              "تعمل القنوات الاحتياطية بعد نفاد القنوات العادية واحتياط المنصة، باستخدام أوزان القنوات الافتراضية، وقد تختار قنوات بوزن صفر أو غير مدرجة. إيقافها يلغي هذه المرحلة. تبقى قيود التفويض والتعطيل اليدوي سارية وينتظر الوضع التجاري أول لقطة توجيه. تتشارك المحاولات المحمية فترة انتظار لكل اعتماد قناة عبر النسخ مع احترام تبريد 429.",
            )}
          </p>
          <p id="upstream-status-help" className="gateway-rule">
            {text(
              "仅针对上游 HTTP 错误，支持 401,429,500-599；不重试优先。未列出的状态码沿用内置分类，需要重试留空表示不额外覆盖；默认 400 不重试。配置不改变熔断判定，重试仍受开关、预算及安全重放条件限制。",
              "Applies to upstream HTTP errors. Use 401,429,500-599; do-not-retry takes precedence. Unlisted codes retain built-in classification; an empty retry list adds no overrides. By default, 400 is not retried. Protection classification is unchanged; retry switches, budgets and safe replay constraints still apply.",
              "لأخطاء HTTP من المنبع فقط. استخدم 401,429,500-599؛ الأولوية لعدم إعادة المحاولة. الرموز غير المدرجة تتبع التصنيف المدمج والقائمة الفارغة لا تضيف تجاوزات. افتراضيًا لا تعاد محاولة 400. يبقى تصنيف الحماية وحدود المحاولات وشروط الإعادة الآمنة سارية.",
            )}
          </p>
          <p className="gateway-rule">
            {text(
              "重试预算仅限制新尝试，不截断已开始的响应。优先遵循上游冷却时间；凭证与额度隔离单独复查。配置由共享数据库同步。",
              "The retry window limits new attempts without truncating active responses. Upstream cooldown hints take precedence; credential and quota isolation use a separate recheck interval. Settings synchronize through the shared database.",
              "تحد المهلة المحاولات الجديدة دون قطع الاستجابة. تُراعى مهلة المنبع وتُفحص الاعتمادات والحصص بشكل منفصل. تتزامن الإعدادات عبر قاعدة البيانات المشتركة.",
            )}
          </p>
          {conflict && (
            <p role="alert" className="gateway-error">
              {text(
                "配置已变化，草稿已保留。请重新读取后编辑。",
                "Settings changed; your draft is retained. Reload before editing.",
                "تغيرت الإعدادات وحُفظت المسودة. أعد التحميل قبل التعديل.",
              )}
            </p>
          )}
          {save.isError && !conflict && (
            <p role="alert" className="gateway-error">
              {text(
                "未能确认保存结果，请重新读取。",
                "Save could not be confirmed. Reload settings.",
                "تعذر تأكيد الحفظ. أعد التحميل.",
              )}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          <footer className="gateway-actions gateway-form-actions">
            <span role="status">
              {save.isPending
                ? text("正在保存…", "Saving…", "جارٍ الحفظ…")
                : draft
                  ? text(
                      "有未保存的更改",
                      "Unsaved changes",
                      "تغييرات غير محفوظة",
                    )
                  : text(
                      "当前已保存的配置",
                      "Saved configuration",
                      "الإعدادات المحفوظة",
                    )}
            </span>
            <Button
              disabled={save.isPending || query.isFetching}
              onClick={async () => {
                const result = await query.refetch();
                if (result.isSuccess) {
                  setDraft(null);
                  save.reset();
                }
              }}
            >
              {text("重新读取", "Reload", "إعادة التحميل")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={save.isPending}
              disabled={
                !draft ||
                !valid ||
                conflict ||
                query.isFetching ||
                query.isError
              }
            >
              {text("保存策略", "Save policy", "حفظ السياسة")}
            </Button>
          </footer>
        </form>
      )}
      {!!data?.history.length && (
        <details>
          <summary>
            {text("策略变更记录", "Policy history", "سجل السياسة")}
          </summary>
          <ul>
            {data.history.map((entry) => (
              <li key={entry.id}>
                <ConsoleTimestamp value={entry.created_at * 1000} /> ·{" "}
                {text("操作人", "Actor", "المنفذ")} {entry.actor_id}
                <pre className="upstream-history">{entry.new_value}</pre>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function UpstreamEvents({
  requestId,
  resourceId,
}: {
  requestId?: string;
  resourceId?: string;
}) {
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const label = useProtectionLabels();
  const query = useQuery({
    queryKey: ["upstream-events", ...identity, requestId, resourceId],
    queryFn: ({ signal }) =>
      apiGet<Event[]>(
        `/api/upstream/events?${new URLSearchParams({ ...(requestId ? { request_id: requestId } : {}), ...(resourceId ? { resource_id: resourceId } : {}) })}`,
        signal,
      ),
    retry: false,
  });
  return (
    <section className="upstream-events">
      <h3>
        {text(
          "上游尝试与恢复事件",
          "Upstream attempts and recovery events",
          "محاولات المنبع وأحداث التعافي",
        )}
      </h3>
      <p>
        {text(
          "最近 100 条，保留 7 天。重试决策表示是否继续选路；是否发出调用单独记录。",
          "Latest 100 events, retained for 7 days. Retry decisions indicate whether routing continues; actual sends are recorded separately.",
          "آخر 100 حدث محفوظة لسبعة أيام. قرار الإعادة يعني استمرار التوجيه؛ تُسجّل الطلبات المرسلة منفصلة.",
        )}
      </p>
      {query.isError && (
        <p role="alert">
          {text("事件读取失败", "Could not load events", "تعذر تحميل الأحداث")}
        </p>
      )}
      {query.isPending && <p>{text("加载中…", "Loading…", "جارٍ التحميل…")}</p>}
      {query.data?.length === 0 && (
        <p>
          {text(
            "暂无事件（历史请求不会补写）。",
            "No events. Historical requests are not backfilled.",
            "لا أحداث. لا تُضاف الطلبات التاريخية بأثر رجعي.",
          )}
        </p>
      )}
      {!!query.data?.length && (
        <div
          className="gateway-history"
          tabIndex={0}
          role="region"
          aria-label={text("上游事件", "Upstream events", "أحداث المنبع")}
        >
          <table>
            <thead>
              <tr>
                {[
                  text("时间", "Time", "الوقت"),
                  text("渠道 / 模型", "Channel / model", "القناة / النموذج"),
                  text("结果", "Result", "النتيجة"),
                  text("决策", "Decision", "القرار"),
                ].map((s) => (
                  <th scope="col" key={s}>
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {query.data.map((event) => (
                <tr key={event.id}>
                  <td>
                    <ConsoleTimestamp value={event.created_at * 1000} />
                    <small>
                      {event.kind === "recovery"
                        ? text(
                            "兜底恢复",
                            "Fallback recovery",
                            "التعافي عبر الاحتياطي",
                          )
                        : event.kind === "probe"
                          ? text("恢复探测", "Recovery probe", "فحص التعافي")
                          : event.sent
                            ? text(
                                "已调用上游",
                                "Sent upstream",
                                "أُرسل للمنبع",
                              )
                            : text(
                                "未调用上游",
                                "Not sent upstream",
                                "لم يُرسل للمنبع",
                              )}
                    </small>
                  </td>
                  <td>
                    {event.channel_id} / {event.model}
                  </td>
                  <td>
                    {event.status || "—"} · {label(event.class)}
                  </td>
                  <td>
                    {label(event.decision)}
                    {event.routing_stage && (
                      <small>{label(event.routing_stage)}</small>
                    )}
                    {event.fallback_reason && (
                      <small>{label(event.fallback_reason)}</small>
                    )}
                    {event.protection_overrides && (
                      <details>
                        <summary>
                          {text(
                            "兜底覆盖记录",
                            "Fallback overrides",
                            "تجاوزات الاحتياطي",
                          )}
                        </summary>
                        <small
                          style={{
                            overflowWrap: "anywhere",
                            whiteSpace: "normal",
                          }}
                        >
                          {event.protection_overrides}
                        </small>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function UpstreamHealth() {
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const role = useSystemAccess((state) => state.role);
  const label = useProtectionLabels();
  const query = useQuery({
    queryKey: ["upstream-health", ...identity],
    queryFn: ({ signal }) =>
      apiGet<{
        states: Health[];
        enabled: boolean;
        diagnostics?: {
          persistence_failures: number;
          last_persistence_failure: number;
        };
      }>("/api/upstream/health", signal),
    refetchInterval: 10000,
    retry: false,
  });
  const [selected, setSelected] = useState<string | undefined>();
  const [resetTarget, setResetTarget] = useState<Health | null>(null);
  const reset = useMutation({
    mutationFn: (state: Health) =>
      apiPost("/api/upstream/reset", { id: state.id, version: state.version }),
    onSuccess: () => query.refetch(),
  });
  const [allEvents, setAllEvents] = useState(false);
  const probe = useMutation({
    mutationFn: (id: string) => apiPost("/api/upstream/probe", { id }),
    onSuccess: () => query.refetch(),
  });
  const now = Date.now() / 1000;
  return (
    <section className="gateway-panel upstream-panel">
      <h2>
        {text(
          "资源熔断与恢复",
          "Resource protection and recovery",
          "حماية الموارد والتعافي",
        )}
      </h2>
      <p>
        {text(
          "状态由共享数据库协调。展示最多 500 条有效保护及近 24 小时更新的故障或恢复记录；从未出现故障的资源不单独建档。",
          "State is coordinated through the shared database. Shows up to 500 current protections or failure/recovery records updated in the last 24 hours; resources without failures have no state row.",
          "تُنسّق الحالة عبر قاعدة البيانات المشتركة. تُعرض حتى 500 حالة حماية أو سجل فشل وتعافٍ محدث خلال 24 ساعة؛ لا يُنشأ سجل للموارد التي لم تفشل.",
        )}
      </p>
      {!!query.data?.diagnostics?.persistence_failures && (
        <p role="alert">
          {text(
            "本副本启动以来，保护状态或事件保存失败次数：",
            "Protection state or event persistence failures since this replica started: ",
            "إخفاقات حفظ الحماية أو الأحداث منذ بدء هذه النسخة: ",
          )}
          {query.data.diagnostics.persistence_failures}
          {" · "}
          {text("最近一次：", "Last failure: ", "آخر إخفاق: ")}
          <ConsoleTimestamp
            value={query.data.diagnostics.last_persistence_failure * 1000}
          />
        </p>
      )}
      {query.data && !query.data.enabled && (
        <p role="status">
          {text(
            "保护已关闭，下列历史状态不限制选路。",
            "Protection is disabled; stored states do not restrict routing.",
            "الحماية معطلة؛ الحالات المحفوظة لا تقيد التوجيه.",
          )}
        </p>
      )}
      {query.isError && (
        <p role="alert">
          {text(
            "无法读取资源健康状态，请确认后端已更新。",
            "Could not load resource health. Ensure the backend is updated.",
            "تعذر تحميل صحة الموارد. تحقق من تحديث الخادم.",
          )}
        </p>
      )}
      {query.isPending && <p>{text("加载中…", "Loading…", "جارٍ التحميل…")}</p>}
      {query.data?.states.length === 0 && (
        <p>
          {text(
            "暂无资源保护记录。",
            "No resource protection records yet.",
            "لا توجد سجلات حماية بعد.",
          )}
        </p>
      )}
      {!!query.data?.states.length && (
        <div
          className="gateway-history"
          tabIndex={0}
          role="region"
          aria-label={text("资源健康状态", "Resource health", "صحة الموارد")}
        >
          <table>
            <thead>
              <tr>
                {[
                  text("渠道 / 模型", "Channel / model", "القناة / النموذج"),
                  text("状态 / 范围", "State / scope", "الحالة / النطاق"),
                  text(
                    "原因 / 失败次数",
                    "Cause / failures",
                    "السبب / الإخفاقات",
                  ),
                  text(
                    "下次探测 / 最近结果",
                    "Next probe / last result",
                    "الفحص التالي / آخر نتيجة",
                  ),
                  text("操作", "Actions", "الإجراءات"),
                ].map((s) => (
                  <th scope="col" key={s}>
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {query.data.states.map((s) => (
                <tr key={s.id}>
                  <td>
                    {s.channel_id} / {s.model}
                    <small>
                      {s.capability} ·{" "}
                      {s.stream
                        ? text("流式", "Streaming", "بث")
                        : text("非流式", "Non-streaming", "دون بث")}
                    </small>
                  </td>
                  <td>
                    <strong>
                      {!s.open_until
                        ? text("正常", "Healthy", "سليم")
                        : s.open_until > now
                          ? text(
                              "熔断 / 冷却",
                              "Open / cooling",
                              "معزول / تبريد",
                            )
                          : text("半开待探测", "Half-open", "بانتظار الفحص")}
                    </strong>
                    <small>{label(s.scope)}</small>
                  </td>
                  <td>
                    {label(s.reason) || "—"} / {s.failures}
                  </td>
                  <td>
                    {s.open_until ? (
                      <ConsoleTimestamp value={s.open_until * 1000} />
                    ) : (
                      "—"
                    )}
                    <small>{label(s.probe_result) || "—"}</small>
                  </td>
                  <td>
                    <div className="upstream-row-actions">
                      {role === ROLE_ROOT && s.open_until > 0 && (
                        <Button
                          disabled={reset.isPending}
                          onClick={() => setResetTarget(s)}
                        >
                          {text("人工解除", "Manual reset", "إلغاء يدوي")}
                        </Button>
                      )}
                      <Button
                        onClick={() => {
                          setSelected(s.id);
                          setAllEvents(true);
                        }}
                      >
                        {text("事件", "Events", "الأحداث")}
                      </Button>
                      {role === ROLE_ROOT && s.open_until > 0 && (
                        <Button
                          disabled={
                            !query.data.enabled ||
                            s.open_until > now ||
                            s.lease_until > now ||
                            probe.isPending
                          }
                          onClick={() => probe.mutate(s.id)}
                        >
                          {text("探测恢复", "Probe recovery", "فحص التعافي")}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {probe.isError && (
        <p role="alert">
          {text(
            "未能执行探测，资源可能仍在冷却或已有探测运行。",
            "Probe could not run; cooldown or another probe may be active.",
            "تعذر الفحص؛ قد يكون التبريد أو فحص آخر نشطاً.",
          )}
        </p>
      )}
      {reset.isError && (
        <p role="alert">
          {text(
            "状态已变化或无法解除，请刷新后重试。",
            "State changed or reset failed. Refresh and retry.",
            "تغيرت الحالة أو تعذر الإلغاء. حدّث وأعد المحاولة.",
          )}
        </p>
      )}
      <ConfirmDialog
        open={!!resetTarget}
        onOpenChange={(open) => {
          if (!open) setResetTarget(null);
        }}
        onConfirm={() => {
          if (resetTarget) reset.mutate(resetTarget);
          setResetTarget(null);
        }}
        title={text(
          "解除临时资源保护？",
          "Clear temporary resource protection?",
          "إلغاء حماية المورد المؤقتة؟",
        )}
        description={text(
          "仅在已确认上游恢复后操作。后续请求将重新参与选路；渠道禁用和资源平台的限制仍然有效。",
          "Use after confirming upstream recovery. Routing may resume; channel disables and resource platform restrictions remain in force.",
          "استخدم بعد تأكيد تعافي المنبع. قد يُستأنف التوجيه مع بقاء تعطيل القنوات وقيود المنصة سارية.",
        )}
        confirmLabel={text("确认解除", "Clear protection", "إلغاء الحماية")}
      />
      <div className="gateway-actions">
        <Button onClick={() => void query.refetch()}>
          {text("刷新状态", "Refresh", "تحديث")}
        </Button>
        <Button
          onClick={() => {
            setSelected(undefined);
            setAllEvents(!allEvents);
          }}
        >
          {text("最近事件", "Recent events", "الأحداث الأخيرة")}
        </Button>
      </div>
      {allEvents && (
        <UpstreamEvents key={selected ?? "all"} resourceId={selected} />
      )}
    </section>
  );
}
