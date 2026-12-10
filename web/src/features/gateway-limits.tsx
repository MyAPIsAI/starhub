import { useConsoleTime as useConsoleClock } from "../components/console-time";
import { useGatewayDraft } from "./gateway-draft-guard";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../components/ui/button";
import { Input, Switch } from "../components/ui/primitives";
import { ApiError, apiGet, apiPut } from "../lib/api/http";
import {
  type Option,
  type OptionChange,
  useOptionStatus,
} from "../lib/api/option";
import { useSessionQueryIdentity } from "../lib/system-access";
import { useSettingsText } from "./settings-text";
import { ConfigurationSync } from "./configuration-sync";
import "./gateway-settings.css";

const keys = [
  "ip_rate_limit",
  "user_rate_limit",
  "token_rate_limit",
  "model_rate_limit",
  "account_concurrency_limit",
  "global_concurrency_limit",
  "routing_hard_failure_threshold",
  "routing_hard_failure_threshold_window_seconds",
] as const;
type LimitKey = (typeof keys)[number];
type Values = Record<LimitKey, string>;
type Snapshot = { version: number; options: Option[]; history: OptionChange[] };
type Draft = { version: number; values: Values; original: Values };

function range(key: LimitKey): [number, number] {
  if (key === "routing_hard_failure_threshold") return [2, 100];
  if (key === "routing_hard_failure_threshold_window_seconds")
    return [1, 86400];
  return [
    key === "ip_rate_limit" || key === "user_rate_limit" ? 1 : 0,
    1000000,
  ];
}

function validValue(key: LimitKey, raw: string) {
  const [min, max] = range(key);
  return /^\d+$/.test(raw) && Number(raw) >= min && Number(raw) <= max;
}

function readValues(data: Snapshot): Values {
  return Object.fromEntries(
    keys.map((key) => [
      key,
      data.options.find((o) => o.key === key)?.value ?? "",
    ]),
  ) as Values;
}

function validateSnapshot(data: Snapshot): Snapshot {
  if (
    !data ||
    !Number.isSafeInteger(data.version) ||
    data.version < 0 ||
    !Array.isArray(data.options) ||
    !Array.isArray(data.history)
  )
    throw new Error("Invalid gateway configuration response");
  for (const key of keys) {
    const options = data.options.filter((o) => o.key === key);
    if (
      options.length !== 1 ||
      typeof options[0].value !== "string" ||
      !/^\d+$/.test(options[0].value)
    )
      throw new Error("Incomplete gateway configuration");
    if (!validValue(key, options[0].value))
      throw new Error("Invalid gateway limit");
  }
  return data;
}

export function GatewayLimits() {
  const consoleClock = useConsoleClock();
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["gateway-options", ...identity],
    queryFn: async ({ signal }) =>
      validateSnapshot(await apiGet<Snapshot>("/api/option/gateway", signal)),
    retry: false,
  });
  const sync = useOptionStatus(5000);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState("");
  const [syncOpen, setSyncOpen] = useState(false);
  const [unlimitedPrevious, setUnlimitedPrevious] = useState<Partial<Values>>(
    {},
  );
  const data = query.data;
  const values = draft?.values ?? (data ? readValues(data) : null);
  const dirty =
    !!draft && keys.some((key) => draft.values[key] !== draft.original[key]);
  const conflict = !!draft && !!data && draft.version !== data.version;
  const labels: Record<LimitKey, string> = {
    routing_hard_failure_threshold: text(
      "连续硬故障次数",
      "Consecutive hard failures",
      "عدد الأعطال المتتالية",
    ),
    routing_hard_failure_threshold_window_seconds: text(
      "硬故障统计窗口（秒）",
      "Hard failure window (seconds)",
      "نافذة الأعطال (بالثواني)",
    ),
    account_concurrency_limit: text(
      "每账号最大并发请求数",
      "Concurrent requests per account",
      "الطلبات المتزامنة لكل حساب",
    ),
    global_concurrency_limit: text(
      "当前网关副本最大并发请求数",
      "Concurrent requests per gateway replica",
      "الطلبات المتزامنة لكل نسخة بوابة",
    ),
    ip_rate_limit: text("每个 IP", "Per IP address", "لكل عنوان IP"),
    user_rate_limit: text("每个用户", "Per user", "لكل مستخدم"),
    token_rate_limit: text("每个 API 密钥", "Per API key", "لكل مفتاح API"),
    model_rate_limit: text("每个模型", "Per model", "لكل نموذج"),
  };
  const descriptions: Record<LimitKey, string> = {
    routing_hard_failure_threshold: text(
      "阈值上报模式下，同一资源连续失败达到此次数时触发告警。",
      "In threshold mode, alert when a resource reaches this number of consecutive hard failures.",
      "في وضع العتبة، يصدر التنبيه عند بلوغ هذا العدد من الأعطال المتتالية للمورد.",
    ),
    routing_hard_failure_threshold_window_seconds: text(
      "从第一次到最后一次硬故障允许的最大间隔。300 秒为 5 分钟。",
      "Maximum span from the first to the last failure. 300 seconds is 5 minutes.",
      "أقصى مدة بين العطل الأول والأخير. 300 ثانية تساوي 5 دقائق.",
    ),
    account_concurrency_limit: text(
      "当前副本内，同一账号的全部密钥、模型与协议共享。流式请求完成或中断后释放槽位；0 表示不限制。",
      "All keys, models and protocols for one account share this replica's limit. Slots release when streaming requests finish or stop; 0 means unlimited.",
      "تشترك مفاتيح الحساب ونماذجه وبروتوكولاته في حد هذه النسخة. تتحرر الفتحات عند انتهاء البث أو توقفه؛ 0 بلا حدود.",
    ),
    global_concurrency_limit: text(
      "当前网关进程内所有账号合计；不跨副本共享计数。0 表示不限制。",
      "Total requests across all accounts in this gateway process. Counts are not shared across replicas; 0 means unlimited.",
      "إجمالي الطلبات لكل الحسابات في عملية البوابة الحالية. لا تُشارك العدادات بين النسخ؛ 0 بلا حدود.",
    ),
    ip_rate_limit: text(
      "同一来源 IP 的请求共享限额。",
      "Requests from the same IP share this limit.",
      "تتشارك طلبات عنوان IP نفسه هذا الحد.",
    ),
    user_rate_limit: text(
      "同一用户的多个 API 密钥共享限额。",
      "All API keys owned by one user share this limit.",
      "تتشارك مفاتيح المستخدم الواحد هذا الحد.",
    ),
    token_rate_limit: text(
      "同一密钥调用不同模型、渠道时共享限额。",
      "One key shares this limit across models and channels.",
      "يتشارك المفتاح هذا الحد عبر النماذج والقنوات.",
    ),
    model_rate_limit: text(
      "同一模型的请求跨用户共享限额。",
      "Requests for the same model share this limit across users.",
      "تتشارك طلبات النموذج نفسه هذا الحد عبر المستخدمين.",
    ),
  };
  const valid = !!values && keys.every((key) => validValue(key, values[key]));
  const save = useMutation({
    mutationFn: (input: Draft) =>
      apiPut<{ version: number; applied: boolean }>("/api/option/gateway", {
        expected_version: input.version,
        options: keys.map((key) => ({ key, value: input.values[key] })),
      }),
    retry: false,
    onSuccess: async (result) => {
      setDraft(null);
      setUnlimitedPrevious({});
      setNotice(
        result.applied
          ? text(
              "配置已保存并加载；本分钟累计请求数和已有并发槽位均保留，新请求按新配置判断。",
              "Settings saved and loaded. Minute counts and existing concurrency slots are retained; new requests use the new policy.",
              "حُفظت الإعدادات وحُمّلت. تبقى عدادات الدقيقة والفتحات الحالية؛ تستخدم الطلبات الجديدة السياسة الجديدة.",
            )
          : text(
              "配置已保存，当前进程尚未成功加载。请查看配置同步详情。",
              "Settings saved, but this process has not loaded them. Check synchronization details.",
              "حُفظت الإعدادات لكن العملية لم تحمّلها. راجع تفاصيل المزامنة.",
            ),
      );
      if (!result.applied) setSyncOpen(true);
      await Promise.all([
        query.refetch(),
        ...["options", "option-status", "option-history"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      ]);
    },
  });
  useGatewayDraft(dirty || save.isPending);
  useEffect(() => {
    if (!dirty) return;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty]);
  const edit = (key: LimitKey, value: string) => {
    if (!data || !values) return;
    setNotice("");
    save.reset();
    setDraft((current) => {
      const base = current ?? {
        version: data.version,
        original: readValues(data),
        values: readValues(data),
      };
      return { ...base, values: { ...base.values, [key]: value } };
    });
  };
  const reset = async () => {
    const result = await query.refetch();
    if (result.isSuccess) {
      setDraft(null);
      setUnlimitedPrevious({});
      setNotice("");
      save.reset();
    }
  };
  const isConflict =
    conflict || (save.error instanceof ApiError && save.error.status === 409);
  const synchronized =
    !sync.isError &&
    sync.data?.in_sync &&
    data?.version === sync.data.database_version;
  const formatTime = (seconds: number) => consoleClock.format(seconds * 1000);
  return (
    <div className="gateway-settings">
      <header className="gateway-limit-context">
        <div>
          <p>
            {text(
              "管理网关请求限额，保存后自动应用。仅超级管理员可修改。",
              "Manage gateway request limits. Changes apply on save. Root access only.",
              "إدارة حدود طلبات البوابة وتطبيقها عند الحفظ. للمسؤول الأعلى فقط.",
            )}
          </p>
        </div>
        <span className="gateway-sync-badge" data-synced={!!synchronized}>
          {synchronized
            ? text(
                "当前副本配置已同步",
                "Serving replica synchronized",
                "تمت مزامنة النسخة الحالية",
              )
            : text(
                "配置同步待确认",
                "Synchronization unconfirmed",
                "المزامنة غير مؤكدة",
              )}
        </span>
      </header>
      {notice && (
        <p className="gateway-notice" role="status">
          {notice}
        </p>
      )}
      {query.isPending && (
        <p role="status">
          {text(
            "正在读取网关配置…",
            "Loading gateway settings…",
            "جارٍ تحميل إعدادات البوابة…",
          )}
        </p>
      )}
      {query.isError && (
        <div className="gateway-error" role="alert">
          <p>
            {text(
              "无法读取网关配置，请确认后端已更新并重新登录或重试。",
              "Cannot read gateway settings. Ensure the backend is updated, then sign in again or retry.",
              "تعذر قراءة الإعدادات. تأكد من تحديث الخادم ثم أعد تسجيل الدخول أو المحاولة.",
            )}
          </p>
          <Button
            onClick={() => void query.refetch()}
            loading={query.isFetching}
          >
            {text("重新读取", "Retry", "إعادة المحاولة")}
          </Button>
        </div>
      )}
      {data && values && (
        <>
          <form
            className="gateway-panel"
            aria-label={text("请求限流", "Request limits", "حدود الطلبات")}
            onSubmit={(event) => {
              event.preventDefault();
              if (
                draft &&
                dirty &&
                valid &&
                !isConflict &&
                !query.isError &&
                !save.isPending
              )
                save.mutate(draft);
            }}
          >
            <p className="gateway-description">
              {text(
                "以下限额分别应用于每个网关副本。副本间同步配置，不共享请求计数。",
                "Limits apply separately to each gateway replica. Settings synchronize; request counts are independent.",
                "تطبق الحدود على كل نسخة بوابة بشكل مستقل. تتزامن الإعدادات ولا تتشارك أعداد الطلبات.",
              )}
            </p>
            {[
              {
                keys: keys.slice(0, 4),
                title: text(
                  "每分钟请求数",
                  "Requests per minute",
                  "الطلبات في الدقيقة",
                ),
              },
              {
                keys: keys.slice(4, 6),
                title: text(
                  "同时处理请求数",
                  "Concurrent requests",
                  "الطلبات المتزامنة",
                ),
              },
              {
                keys: keys.slice(6),
                title: text(
                  "硬故障上报",
                  "Hard failure alerts",
                  "تنبيهات الأعطال",
                ),
              },
            ].map((section, index) => (
              <fieldset
                key={index}
                disabled={save.isPending || query.isError}
                className="gateway-fields"
              >
                <legend className="gateway-limit-legend">
                  {section.title}
                </legend>
                {section.keys.map((key) => {
                  const [min, max] = range(key);
                  const canDisable = min === 0;
                  const unlimited = canDisable && values[key] === "0";
                  const invalid = !validValue(key, values[key]);
                  return (
                    <div className="gateway-field" key={key}>
                      <div className="gateway-field-heading">
                        <label htmlFor={`gateway-${key}`}>{labels[key]}</label>
                        {canDisable && (
                          <label className="gateway-toggle">
                            <Switch
                              id={`gateway-${key}-unlimited`}
                              checked={unlimited}
                              label={`${labels[key]} · ${text("不限制", "Unlimited", "بلا حدود")}`}
                              disabled={save.isPending || query.isError}
                              onChange={(checked) => {
                                if (checked) {
                                  setUnlimitedPrevious((current) => ({
                                    ...current,
                                    [key]: values[key],
                                  }));
                                  edit(key, "0");
                                } else
                                  edit(
                                    key,
                                    unlimitedPrevious[key] &&
                                      Number(unlimitedPrevious[key]) > 0
                                      ? unlimitedPrevious[key]!
                                      : "",
                                  );
                              }}
                            />
                            {text("不限制", "Unlimited", "بلا حدود")}
                          </label>
                        )}
                      </div>
                      <div className="gateway-number">
                        <Input
                          id={`gateway-${key}`}
                          type="number"
                          inputMode="numeric"
                          min={min}
                          max={max}
                          step={1}
                          required
                          disabled={unlimited}
                          value={unlimited ? "" : values[key]}
                          placeholder={
                            unlimited
                              ? text("不限制", "Unlimited", "بلا حدود")
                              : ""
                          }
                          aria-invalid={invalid}
                          aria-describedby={`gateway-${key}-help${invalid ? ` gateway-${key}-error` : ""}`}
                          onChange={(event) => edit(key, event.target.value)}
                        />
                        <span>
                          {key ===
                          "routing_hard_failure_threshold_window_seconds"
                            ? text("秒", "seconds", "ثانية")
                            : key === "routing_hard_failure_threshold"
                              ? text("次", "failures", "أعطال")
                              : key.endsWith("concurrency_limit")
                                ? text("个请求", "requests", "طلبات")
                                : text("次 / 分钟", "req / min", "طلب / دقيقة")}
                        </span>
                      </div>
                      <p id={`gateway-${key}-help`}>{descriptions[key]}</p>
                      {invalid && (
                        <p
                          className="gateway-error-text"
                          id={`gateway-${key}-error`}
                        >
                          {text(
                            `请输入 ${min}～${max} 的整数。`,
                            `Enter an integer from ${min} to ${max}.`,
                            `أدخل عددًا صحيحًا من ${min} إلى ${max}.`,
                          )}
                        </p>
                      )}
                    </div>
                  );
                })}
              </fieldset>
            ))}
            <p className="gateway-rule">
              {text(
                "降低并发上限不会取消已有请求；在途数量降到新上限以下后才放行新请求。内部重试不重复占用槽位，异步任务提交结束后释放 HTTP 槽位。",
                "Reducing concurrency does not cancel existing requests. New requests enter after in-flight work falls below the new limit. Internal retries reuse a slot; asynchronous submissions release the HTTP slot when submission ends.",
                "خفض التزامن لا يلغي الطلبات الحالية؛ تُقبل طلبات جديدة بعد انخفاض العمل الجاري دون الحد الجديد. تعيد المحاولات استخدام الفتحة، وتحرر المهام غير المتزامنة فتحة HTTP عند انتهاء الإرسال.",
              )}
            </p>
            <p className="gateway-rule">
              {text(
                "按整分钟重新计数，请求需依次通过各层限制。保存不会清空本分钟的累计请求数。",
                "Counts reset at each minute boundary. Requests must pass every applicable limit. Saving does not reset current counts.",
                "تُصفّر الأعداد عند بداية كل دقيقة ويجب اجتياز كل الحدود المطبقة. لا يؤدي الحفظ إلى تصفير الأعداد الحالية.",
              )}
            </p>
            {isConflict && (
              <p className="gateway-error" role="alert">
                {text(
                  "配置已有新版本，草稿已保留。请取消更改以读取最新配置后重新编辑。",
                  "Configuration changed. Your draft is retained. Cancel changes to load the latest settings before editing again.",
                  "تغيرت الإعدادات واحتُفظ بالمسودة. ألغِ التغييرات لتحميل أحدث إعدادات ثم عدّل مجددًا.",
                )}
              </p>
            )}
            {save.isError && !isConflict && (
              <p className="gateway-error" role="alert">
                {text(
                  "未能确认保存结果，草稿已保留。可取消更改并重新读取以确认当前配置。",
                  "Could not confirm the save result. Your draft is retained. Cancel changes and reload to check the current settings.",
                  "تعذر تأكيد الحفظ واحتُفظ بالمسودة. ألغِ التغييرات وأعد التحميل للتحقق من الإعدادات الحالية.",
                )}
              </p>
            )}
            <footer className="gateway-actions gateway-form-actions">
              <span role="status">
                {save.isPending
                  ? text("正在保存…", "Saving…", "جارٍ الحفظ…")
                  : dirty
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
                disabled={
                  save.isPending ||
                  query.isFetching ||
                  (!draft && !save.isError)
                }
                onClick={() => void reset()}
              >
                {text("取消更改", "Cancel changes", "إلغاء التغييرات")}
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={save.isPending}
                disabled={
                  !dirty ||
                  !valid ||
                  isConflict ||
                  query.isError ||
                  query.isFetching
                }
              >
                {text("保存配置", "Save settings", "حفظ الإعدادات")}
              </Button>
            </footer>
          </form>
          <section className="gateway-panel">
            <h2>{text("最近变更", "Recent changes", "التغييرات الأخيرة")}</h2>
            <p className="gateway-description">
              {text(
                "仅展示最近 20 条限流变更，时间使用浏览器所在时区。",
                "Latest 20 limit changes. Times use your browser’s time zone.",
                "آخر 20 تغييرًا للحدود. الأوقات حسب المنطقة الزمنية للمتصفح.",
              )}
            </p>
            {data.history.length === 0 ? (
              <p className="gateway-empty">
                {text(
                  "暂无限流配置变更记录。",
                  "No limit configuration changes yet.",
                  "لا توجد تغييرات على الحدود بعد.",
                )}
              </p>
            ) : (
              <div
                className="gateway-history"
                tabIndex={0}
                role="region"
                aria-label={text(
                  "限流配置变更记录",
                  "Limit change history",
                  "سجل تغييرات الحدود",
                )}
              >
                <table>
                  <thead>
                    <tr>
                      {[
                        text("时间", "Time", "الوقت"),
                        text("配置项", "Setting", "الإعداد"),
                        text("变更", "Change", "التغيير"),
                        text("操作人 ID", "Actor ID", "معرّف المسؤول"),
                      ].map((label) => (
                        <th scope="col" key={label}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.history.map((entry) => (
                      <tr key={entry.id}>
                        <td>{formatTime(entry.created_at)}</td>
                        <td>{labels[entry.key as LimitKey] ?? entry.key}</td>
                        <td dir="ltr">
                          {entry.old_value === "0"
                            ? text("不限制", "Unlimited", "بلا حدود")
                            : entry.old_value || "—"}{" "}
                          →{" "}
                          {entry.new_value === "0"
                            ? text("不限制", "Unlimited", "بلا حدود")
                            : entry.new_value}
                        </td>
                        <td>{entry.actor_id}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
      <details
        className="gateway-panel gateway-details"
        open={syncOpen}
        onToggle={(event) => setSyncOpen(event.currentTarget.open)}
      >
        <summary>
          {text(
            "配置同步详情",
            "Configuration synchronization details",
            "تفاصيل مزامنة الإعدادات",
          )}
        </summary>
        {syncOpen && <ConfigurationSync />}
      </details>
    </div>
  );
}
