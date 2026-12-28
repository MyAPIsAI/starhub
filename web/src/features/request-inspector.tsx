import { Link, useLocation } from "react-router-dom";
import {
  formatRequestTimestamp,
  requestDisplayTimeZone,
} from "../lib/request-history";
import { ConsoleTime, useConsoleTime } from "../components/console-time";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Copy,
  Plus,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Drawer } from "../components/ui/overlay";
import { TierBadge } from "../components/tier-badge";
import { formatMoney } from "../lib/money";
import { useProductPreview, type PreviewRequest } from "../lib/product-preview";
import { useBackendKeys } from "../lib/api/key-adapter";
import { useLedger, adaptLedgerEntry } from "../lib/api/billing";
import { copyText } from "./code-example";
import "../components/demo-scenarios.css";
import { PricingSnapshot } from "../components/pricing-snapshot";
import { FrozenBillingDetails } from "../components/frozen-billing-details";
import { RoutingDiagnostics } from "../components/routing-diagnostics";
import { useSystemAccess, isAdmin, ROLE_ROOT } from "../lib/system-access";
import { UpstreamEvents } from "./upstream-protection";
import { AdmissionEvidence } from "../components/admission-evidence";
import { useRegionRuntime } from "../lib/region-runtime";
import { reusableRequestDraft } from "../lib/request-replay";
import {
  requestFailureReason,
  requestFailureDestination,
} from "../lib/request-failure";

const errors: Record<string, [string, string, string]> = {
  insufficient_balance: [
    "账户可用余额不足以预留本次请求预算。本次未执行，可降低最大输出词元或补充余额后重试。",
    "The available balance cannot cover this request's reservation. It was not run. Reduce max output tokens or add funds, then retry.",
    "الرصيد المتاح أقل من حجز ميزانية الطلب. لم ينفذ الطلب. قلل حد الإخراج أو أضف رصيداً.",
  ],
  key_quota_exceeded: [
    "本密钥剩余额度不足以承担本次请求的最大预估费用。降低最大输出词元、调整额度或选择另一把兼容密钥后重试。",
    "This request’s maximum estimated cost exceeds the key’s remaining budget. Reduce max output tokens, adjust the limit or use another compatible key.",
    "تتجاوز التكلفة القصوى المتوقعة الميزانية المتبقية للمفتاح. قلل حد الإخراج أو عدّل الميزانية أو اختر مفتاحاً آخر.",
  ],
  model_unauthorized: [
    "本密钥未授权此模型。选择已授权模型，或在密钥管理中明确修改白名单。",
    "This model is not authorized for the key. Select an authorized model or explicitly update its allowlist.",
    "النموذج غير مصرح لهذا المفتاح. اختر نموذجاً مصرحاً أو عدّل القائمة صراحةً.",
  ],
  protocol_incompatible: [
    "请求协议与模型不兼容。返回接入中心，选择适配目标工具的模型与地址。",
    "The protocol is incompatible with this model. Select a matching model and endpoint in the connection center.",
    "البروتوكول غير متوافق مع النموذج. اختر نموذجاً وعنواناً متوافقين في مركز الاتصال.",
  ],
  capability_incompatible: [
    "该模型或智能路由候选不支持本次请求能力。保留输入，调整模型或请求参数后重试。",
    "No authorized model supports the requested capability. Keep your input and adjust the model or parameters.",
    "لا يدعم نموذج مصرح قدرات الطلب. احتفظ بالمدخلات وعدّل النموذج أو المعلمات.",
  ],
  tool_chain_incompatible: [
    "工具调用链已固定到兼容模型，当前请求与该上下文不匹配。请恢复原模型或开始新的调用链。",
    "This tool chain is pinned to a compatible model. Restore that model or start a new chain.",
    "سلسلة الأدوات مرتبطة بنموذج متوافق. استعده أو ابدأ سلسلة جديدة.",
  ],
  unknown_model: [
    "请求的模型标识不存在。平台未替换模型，请检查标识后重试。",
    "The requested model ID does not exist. No substitute was used; check the ID.",
    "معرّف النموذج غير موجود. لم يُستخدم بديل؛ تحقق من المعرّف.",
  ],
  model_unavailable: [
    "此模型已下架或未向当前服务分组开放。请选择当前可用模型。",
    "This model is offline or unavailable in this service group. Choose an available model.",
    "النموذج غير متاح أو غير مفتوح لهذه المجموعة. اختر نموذجاً متاحاً.",
  ],
  ip_unauthorized: [
    "当前模拟来源地址不在密钥允许范围内。请在密钥管理中检查来源地址白名单。",
    "The simulated source address is outside the key's allowed range. Check its IP allowlist in key management.",
    "عنوان المصدر المحاكى خارج النطاق المسموح للمفتاح. راجع قائمة العناوين في إدارة المفاتيح.",
  ],
  key_disabled: [
    "密钥已停用。启用密钥或选择其他兼容密钥后重试。",
    "This key is disabled. Enable it or use another compatible key.",
    "المفتاح معطل. فعّله أو استخدم مفتاحاً متوافقاً آخر.",
  ],
  key_expired: [
    "密钥已过期。更新有效期或选择其他兼容密钥后重试。",
    "This key has expired. Update its validity or use another compatible key.",
    "انتهت صلاحية المفتاح. حدّث الصلاحية أو اختر مفتاحاً آخر.",
  ],
  key_not_found: [
    "密钥不存在，请选择一把有效密钥。",
    "The key was not found. Select a valid key.",
    "المفتاح غير موجود. اختر مفتاحاً صالحاً.",
  ],
  upstream_unavailable: [
    "模拟上游故障，请求未完成。关闭演示故障后可用原输入重试，平台不会静默改用其他模型。",
    "The simulated upstream failed. Restore the demo upstream and retry with your original input; no model was silently substituted.",
    "فشل المزوّد المحاكى. استعد حالته وأعد المحاولة بالمدخلات الأصلية؛ لم يُستبدل النموذج تلقائياً.",
  ],
  account_unavailable: [
    "当前账户状态不允许调用。恢复演示账户后重试。",
    "The account cannot make requests in its current state. Restore the demo account before retrying.",
    "حالة الحساب تمنع الطلبات. استعد الحساب التجريبي قبل إعادة المحاولة.",
  ],
  invalid_request: [
    "请求参数无效。保留输入并修正标记的参数后重试。",
    "Request parameters are invalid. Preserve your input and correct the parameters.",
    "معلمات الطلب غير صالحة. احتفظ بالمدخلات وصحح المعلمات.",
  ],
  pricing_invalid: [
    "计价规则或所需用量无效，本次未计费。保留输入，检查计费单位、表达式变量与费率后重试。",
    "The pricing rule or required usage is invalid. No charge was made. Retain the input and correct the billing unit, variables or rates.",
    "قاعدة التسعير أو الاستخدام المطلوب غير صالح. لم تحتسب رسوم. احتفظ بالمدخلات وصحح الوحدة أو المتغيرات أو الأسعار.",
  ],
  stream_interrupted: [
    "模拟输出中断，请检查已记录的用量与计费金额后重试。",
    "The simulated stream was interrupted. Check recorded usage and charges before retrying.",
    "انقطع الإخراج المحاكى. تحقق من الاستخدام والتكلفة المسجلين قبل إعادة المحاولة.",
  ],
};

export default function RequestInspector({
  record,
  onClose,
  onRetry,
  retryError,
}: {
  record: PreviewRequest | null;
  onClose: () => void;
  onRetry: () => void;
  retryError?: string;
}) {
  const time = useConsoleTime();
  const displayTimeZone = requestDisplayTimeZone(
    new URLSearchParams(useLocation().search),
    time.zone,
  );
  const { i18n, t } = useTranslation();
  const lang = i18n.language.startsWith("zh")
    ? "zh"
    : i18n.language.startsWith("ar")
      ? "ar"
      : "en";
  const text = (zh: string, en: string, ar: string) =>
    lang === "zh" ? zh : lang === "ar" ? ar : en;
  const { keys } = useBackendKeys();
  const ledgerQuery = useLedger();
  const ledger = (ledgerQuery.data ?? []).map(adaptLedgerEntry) as any[];
  const setOutage = useProductPreview((s) => s.demoSetUpstreamOutage);
  const role = useSystemAccess((s) => s.role);
  const accountID = useSystemAccess((s) => s.session.accountId);
  const contentAllowed = useRegionRuntime(
    (s) => s.policy?.browser_content_allowed === true,
  );
  const hasRequestInput = !!reusableRequestDraft(
    record,
    accountID,
    contentAllowed,
  );
  const actionLanguage = i18n.language.startsWith("zh")
    ? 0
    : i18n.language.startsWith("ar")
      ? 2
      : i18n.language.startsWith("ko")
        ? 3
        : 1;
  const replayLabel = (
    record?.metered_demo
      ? [
          "复用计价参数",
          "Reuse pricing inputs",
          "إعادة استخدام مدخلات التسعير",
          "가격 계산 입력 재사용",
        ]
      : hasRequestInput
        ? [
            "保留输入并修改请求",
            "Edit request with input",
            "تعديل الطلب مع المدخلات",
            "입력을 유지하고 요청 수정",
          ]
        : [
            "使用相同模型重新配置",
            "Configure the same model",
            "إعداد النموذج نفسه مجدداً",
            "같은 모델로 다시 설정",
          ]
  )[actionLanguage];
  const ledgerOwner = record?.owner_id;
  const canReadLedger = Boolean(
    ledgerOwner && (ledgerOwner === accountID || role === ROLE_ROOT),
  );
  // M6 §3.5：详情抽屉不向客户显示渠道或资源实例。仅运营视角（非 customer）可见内部来源标识。
  const isOps = isAdmin(role);
  const failed = record?.status !== "success";
  const error = record?.error_code ? errors[record.error_code] : undefined;
  const reason =
    requestFailureReason(
      record?.error_code,
      i18n.language,
      record?.billing_recovery_status,
      record?.failure_stage,
    ) ??
    (error
      ? error[lang === "zh" ? 0 : lang === "ar" ? 2 : 1]
      : text(
          record?.error_message ?? "请检查请求配置后重试。",
          "Review the request configuration, then retry.",
          "راجع إعداد الطلب ثم أعد المحاولة.",
        ));
  const key = keys.find((item) => item.id === record?.key_id);
  const entry = ledger.find((item) => item.trace_id === record?.trace_id);
  const requestFix = [
    "unknown_model",
    "model_unavailable",
    "capability_incompatible",
    "tool_chain_incompatible",
    "invalid_request",
    "pricing_invalid",
    "invalid_json",
    "invalid_request_body",
    "model_required",
    "unsupported_stream_format",
  ].includes(record?.error_code ?? "");
  const destination = requestFailureDestination(record?.error_code);
  const destinationInfo = {
    upstream: {
      path: isOps ? "/console/system/channels" : "/console/account",
      label: isOps
        ? [
            "检查上游渠道配置",
            "Review upstream channels",
            "مراجعة إعدادات القنوات العليا",
            "상위 채널 설정 확인",
          ]
        : [
            "查看账户与支持信息",
            "Review account and support",
            "مراجعة الحساب والدعم",
            "계정 및 지원 정보 확인",
          ],
    },
    session: {
      path: "/login",
      label: [
        "重新确认登录账户",
        "Confirm signed-in account",
        "تأكيد حساب الدخول",
        "로그인 계정 확인",
      ],
    },
    security: {
      path: "/console/account?tab=security",
      label: [
        "查看账户安全设置",
        "Review account security",
        "مراجعة أمان الحساب",
        "계정 보안 확인",
      ],
    },
    support: {
      path: "/console/account",
      label: [
        "查看账户与支持信息",
        "Review account and support",
        "مراجعة الحساب والدعم",
        "계정 및 지원 정보 확인",
      ],
    },
    models: {
      path: "/models",
      label: [
        "查看已定价模型",
        "View priced models",
        "عرض النماذج المسعرة",
        "가격이 설정된 모델 보기",
      ],
    },
    billing: {
      path: "/console/usage/logs?status=failed",
      label: [
        "查看失败与恢复记录",
        "Review failures and recovery",
        "مراجعة حالات الفشل والاسترداد",
        "실패 및 복구 기록 확인",
      ],
    },
  };
  const failureAction =
    destination === "keys" ? undefined : destinationInfo[destination];
  const actionPath =
    failureAction?.path ??
    (record?.error_code === "insufficient_balance"
      ? "/console/billing/recharge"
      : record?.error_code === "protocol_incompatible"
        ? "/console/connect"
        : "/console/keys");
  const actionLabel = failureAction
    ? failureAction.label[
        i18n.language.startsWith("ko")
          ? 3
          : lang === "zh"
            ? 0
            : lang === "ar"
              ? 2
              : 1
      ]
    : record?.error_code === "insufficient_balance"
      ? text("前往模拟充值", "Simulated top-up", "إضافة رصيد محاكى")
      : record?.error_code === "protocol_incompatible"
        ? text("检查工具配置", "Check configuration", "تحقق من الإعداد")
        : text(
            "管理密钥权限与额度",
            "Manage key access & limits",
            "إدارة صلاحيات المفتاح وحدوده",
          );
  return (
    <Drawer
      className="request-detail-drawer"
      open={!!record}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={text(
        "请求与尝试详情",
        "Request and attempt details",
        "تفاصيل الطلب والمحاولات",
      )}
      description={
        record?.source === "api"
          ? text(
              "网关记录 · 已记录费用与用量来源",
              "Gateway record · recorded charge and usage source",
              "سجل البوابة · الرسوم ومصدر الاستخدام المسجل",
            )
          : text(
              "模拟调用 · 一笔业务记录对应一次计费",
              "Simulated call · one business record, one charge",
              "طلب محاكى · سجل واحد ورسوم واحدة",
            )
      }
      footer={
        <div className="request-inspector-footer">
          <Button
            onClick={() =>
              record &&
              copyText(
                JSON.stringify(
                  {
                    trace_id: record.trace_id,
                    request_id: record.request_id,
                    billing_details: record.billing_details,
                    billing_exemption: record.billing_exemption,
                    routing_trace: isOps ? record.routing_trace : undefined,
                    requested_model: record.requested_model ?? record.model,
                    actual_model:
                      record.actual_model ??
                      (record.status === "success" ? record.model : null),
                    key_id: record.key_id,
                    status: record.status,
                    error_code: record.error_code,
                    billing_status: record.billing_status,
                    cost_nano: record.cost_nano,
                    usage_source: record.usage_source,
                    pricing_revision: record.pricing_revision,
                    input_rate_usd: record.input_rate_usd,
                    output_rate_usd: record.output_rate_usd,
                    pricing_snapshot: record.pricing_snapshot,
                    metered_usage: record.metered_usage,
                    ledger_id: entry?.id,
                  },
                  null,
                  2,
                ),
                t("copied"),
                t("copyFailed"),
              )
            }
          >
            <Copy size={14} />
            {text("复制诊断信息", "Copy diagnostics", "نسخ التشخيص")}
          </Button>
          {record?.error_code !== "settlement_failed" && (
            <Button
              variant="primary"
              onClick={onRetry}
              disabled={record?.metered_demo && !isAdmin(role)}
            >
              {replayLabel}
              <ArrowRight size={14} />
            </Button>
          )}
        </div>
      }
    >
      {record && (
        <>
          {retryError && <p role="alert">{retryError}</p>}
          {record.billing_exemption && (
            <p className="request-billing-exemption" role="status">
              {text(
                "渠道策略免计费：",
                "Waived by channel policy: ",
                "أُعفيت الرسوم وفق سياسة القناة: ",
              )}
              {record.billing_exemption === "empty_response"
                ? text("空响应", "empty response", "رد فارغ")
                : record.billing_exemption === "content_filtered"
                  ? text("内容被过滤", "content filtered", "المحتوى مُرشّح")
                  : text("响应中途断开", "response interrupted", "انقطاع الرد")}
              {text(
                "。实扣为零，词元用量仍保留在记录中。",
                ". Charged zero; token usage remains recorded.",
                ". الرسوم صفر مع الاحتفاظ باستخدام الرموز.",
              )}
            </p>
          )}
          <div className={`request-outcome ${failed ? "is-failed" : ""}`}>
            {failed ? <CircleAlert size={20} /> : <CheckCircle2 size={20} />}
            <h3>
              {record.source === "api"
                ? record.outcome === "cancelled"
                  ? text("请求已取消", "Request cancelled", "أُلغي الطلب")
                  : failed
                    ? text(
                        "接口调用失败",
                        "API request failed",
                        "فشل طلب الواجهة",
                      )
                    : text(
                        "接口调用成功",
                        "API request succeeded",
                        "نجح طلب الواجهة",
                      )
                : record.outcome === "cancelled"
                  ? text("请求已取消", "Request cancelled", "أُلغي الطلب")
                  : failed
                    ? text(
                        "请求未完成",
                        "Request incomplete",
                        "الطلب غير مكتمل",
                      )
                    : text(
                        "模拟请求已完成",
                        "Simulated request completed",
                        "اكتمل الطلب المحاكى",
                      )}
            </h3>
            <p>
              {failed
                ? reason
                : record.source === "api"
                  ? text(
                      "此记录来自网关调用日志，费用与实际模型以记录为准。",
                      "This record comes from gateway logs and shows the recorded charge and actual model.",
                      "هذا السجل من البوابة ويعرض الرسوم والنموذج الفعلي المسجلين.",
                    )
                  : text(
                      "结果由本地演示生成，可用于核对接入、权限与计费流程。",
                      "This local demo result verifies configuration, access and billing flows.",
                      "النتيجة محاكاة محلية للتحقق من الاتصال والصلاحيات والفوترة.",
                    )}
            </p>
            {failed && (
              <div className="request-inspector-actions">
                {record.source !== "api" &&
                record.error_code === "upstream_unavailable" ? (
                  <Button
                    onClick={() => {
                      setOutage(false);
                      onRetry();
                    }}
                  >
                    {text(
                      "恢复模拟上游并重试",
                      "Restore upstream & retry",
                      "استعادة المزوّد وإعادة المحاولة",
                    )}
                  </Button>
                ) : requestFix ? (
                  <Button onClick={onRetry}>{replayLabel}</Button>
                ) : (
                  <Button asChild>
                    <Link to={actionPath} onClick={onClose}>
                      {actionLabel}
                    </Link>
                  </Button>
                )}
              </div>
            )}
          </div>
          <div className="request-charge">
            <span>
              {record.source === "api" &&
              record.error_code === "settlement_failed"
                ? text(
                    "原记录金额",
                    "Original recorded amount",
                    "المبلغ المسجل أصلاً",
                  )
                : BigInt(record.cost_nano) > 0n
                  ? text("已计费", "Charged", "تمت المحاسبة")
                  : record.status === "success"
                    ? text(
                        "已结算 · 零费用",
                        "Settled · zero cost",
                        "تمت التسوية · دون تكلفة",
                      )
                    : text(
                        "未计费 · 余额与额度未扣减",
                        "Not charged · balance and quota unchanged",
                        "دون رسوم · الرصيد والحد لم يتغيرا",
                      )}
            </span>
            <strong className="money">
              {formatMoney(record.cost_nano, "call")}
            </strong>
          </div>
          <h3>{text("基础信息", "Request information", "معلومات الطلب")}</h3>
          <dl className="product-detail-list">
            {record.source === "api" && (
              <>
                <div>
                  <dt>{text("请求 ID", "Request ID", "معرّف الطلب")}</dt>
                  <dd className="mono" dir="ltr">
                    {record.request_id || "—"}
                  </dd>
                </div>
                <div>
                  <dt>{text("HTTP 状态", "HTTP status", "حالة HTTP")}</dt>
                  <dd>
                    {record.http_status ||
                      text("未记录", "Not recorded", "غير مسجل")}
                  </dd>
                </div>
                <div>
                  <dt>
                    {text(
                      isOps ? "渠道 ID / 上游尝试次数" : "上游尝试次数",
                      isOps
                        ? "Channel ID / upstream attempts"
                        : "Upstream attempts",
                      isOps
                        ? "معرّف القناة / محاولات المزوّد"
                        : "محاولات المزوّد",
                    )}
                  </dt>
                  <dd>
                    {isOps ? `${record.channel_id || "—"} / ` : ""}
                    {record.upstream_attempts ??
                      text("未记录", "Not recorded", "غير مسجل")}
                  </dd>
                </div>
                {isOps && record.error_code === "settlement_failed" && (
                  <div
                    data-billing-recovery={
                      record.billing_recovery_status || "unknown"
                    }
                  >
                    <dt>
                      {text("账务恢复", "Billing recovery", "استعادة التسوية")}
                    </dt>
                    <dd>
                      <strong>
                        {record.billing_recovery_status === "recovered"
                          ? text("已恢复", "Recovered", "تمت الاستعادة")
                          : record.billing_recovery_status === "pending"
                            ? text(
                                "待补偿",
                                "Pending settlement",
                                "بانتظار التسوية",
                              )
                            : text(
                                "证据不足",
                                "Insufficient evidence",
                                "أدلة غير كافية",
                              )}
                      </strong>
                      {record.billing_recovery_status === "recovered" &&
                        !!record.billing_recovery_completed_at && (
                          <p>
                            <ConsoleTime
                              seconds={record.billing_recovery_completed_at}
                            />
                          </p>
                        )}
                      <p>
                        {text(
                          "恢复仅表示结算证据已核验；原始失败及响应完成状态保留。",
                          "Recovery confirms settlement evidence. The original failure and response completion facts are preserved.",
                          "تؤكد الاستعادة أدلة التسوية. تبقى معلومات الفشل الأصلي واكتمال الاستجابة محفوظة.",
                        )}
                      </p>
                    </dd>
                  </div>
                )}
                {failed && (
                  <>
                    <div>
                      <dt>
                        {text("失败阶段", "Failure stage", "مرحلة الفشل")}
                      </dt>
                      <dd>
                        {record.failure_stage ||
                          text("未记录", "Not recorded", "غير مسجل")}
                      </dd>
                    </div>
                    <div>
                      <dt>
                        {text(
                          "错误代码 / 原因",
                          "Error code / reason",
                          "رمز الخطأ / السبب",
                        )}
                      </dt>
                      <dd>
                        <code>{record.error_code || "—"}</code>
                        <p>
                          {record.error_message ||
                            text("未记录", "Not recorded", "غير مسجل")}
                        </p>
                      </dd>
                    </div>
                  </>
                )}
              </>
            )}
            {failed && (
              <AdmissionEvidence
                evidence={record.admission_evidence}
                language={i18n.language}
              />
            )}
            <div>
              <dt>{text("业务记录", "Business record", "سجل العملية")}</dt>
              <dd className="mono" dir="ltr">
                {record.trace_id}
              </dd>
            </div>
          </dl>
          <h3>{text("模型与路由", "Model and routing", "النموذج والتوجيه")}</h3>
          <dl className="product-detail-list">
            <div>
              <dt>{text("请求模型", "Requested model", "النموذج المطلوب")}</dt>
              <dd className="mono" dir="ltr">
                {record.requested_model || record.model || "—"}
              </dd>
            </div>
            <div>
              <dt>{text("实际模型", "Actual model", "النموذج الفعلي")}</dt>
              <dd className="mono" dir="ltr">
                {record.actual_model ||
                  (record.status === "success" ? record.model : "—")}
              </dd>
            </div>
            <div>
              <dt>{text("使用密钥", "Key", "المفتاح")}</dt>
              <dd>
                {key?.name ??
                  record.key_id ??
                  text("历史样例", "Historical sample", "عينة سابقة")}
              </dd>
            </div>
            <div>
              <dt>{text("服务分组", "Service group", "مجموعة الخدمة")}</dt>
              <dd>
                {record.source === "api" ? (
                  record.billing_details?.group || "—"
                ) : record.tier ? (
                  <TierBadge id={record.tier} />
                ) : (
                  "—"
                )}
              </dd>
            </div>
          </dl>
          <h3>
            {text(
              "消费明细与记录用量",
              "Billing details and recorded usage",
              "تفاصيل الفوترة والاستخدام المسجل",
            )}
          </h3>
          <dl className="product-detail-list">
            {record.source === "api" && record.billing_details ? (
              <FrozenBillingDetails
                details={record.billing_details}
                facts={record.token_billing}
                text={text}
              />
            ) : record.pricing_snapshot ? (
              <PricingSnapshot snapshot={record.pricing_snapshot} />
            ) : record.metered_demo ? (
              <div>
                <dt>
                  {text(
                    "模拟用量（未结算）",
                    "Simulated usage (unsettled)",
                    "الاستخدام المحاكى غير المسوى",
                  )}
                </dt>
                <dd>
                  <code style={{ overflowWrap: "anywhere" }}>
                    {JSON.stringify(record.metered_usage)}
                  </code>
                  <small className="request-rate-note">
                    {record.error_message}
                  </small>
                </dd>
              </div>
            ) : (
              <>
                <div>
                  <dt>
                    {text(
                      "输入 / 输出词元",
                      "Input / output tokens",
                      "رموز الإدخال / الإخراج",
                    )}
                  </dt>
                  <dd>
                    {record.usage_source === "admission_estimate"
                      ? text(
                          "上游未报告用量；费用按提交估算结算。",
                          "The provider did not report usage; billing uses the admission estimate.",
                          "لم يبلّغ المزوّد عن الاستخدام؛ تعتمد الفاتورة على تقدير القبول.",
                        )
                      : `${record.input_tokens.toLocaleString()} / ${record.output_tokens.toLocaleString()}`}
                  </dd>
                </div>
                {record.token_billing && (
                  <div>
                    <dt>
                      {text(
                        "分类用量与冻结基准价",
                        "Usage classes and frozen base rates",
                        "فئات الاستخدام والأسعار الأساسية المثبتة",
                      )}
                    </dt>
                    <dd>
                      {record.token_billing
                        .filter((item) => item.tokens > 0)
                        .map((item) => (
                          <p key={item.kind}>
                            {
                              (
                                {
                                  input: text("普通输入", "Input", "إدخال"),
                                  output: text("输出", "Output", "إخراج"),
                                  read: text(
                                    "缓存读取",
                                    "Cache read",
                                    "قراءة ذاكرة",
                                  ),
                                  write: text(
                                    "缓存写入·期限未知",
                                    "Cache write · unknown TTL",
                                    "كتابة بمدة غير معروفة",
                                  ),
                                  "5m": text(
                                    "缓存写入·5分钟",
                                    "Cache write · 5m",
                                    "كتابة 5 دقائق",
                                  ),
                                  "1h": text(
                                    "缓存写入·1小时",
                                    "Cache write · 1h",
                                    "كتابة ساعة",
                                  ),
                                  audio_in: text(
                                    "音频输入",
                                    "Audio input",
                                    "إدخال صوتي",
                                  ),
                                  audio_out: text(
                                    "音频输出",
                                    "Audio output",
                                    "إخراج صوتي",
                                  ),
                                } as Record<string, string>
                              )[item.kind]
                            }
                            :{" "}
                            <bdi>
                              {item.tokens.toLocaleString()}
                              {item.rate !== undefined
                                ? ` · $${item.rate}/1M`
                                : ""}
                            </bdi>
                          </p>
                        ))}
                      <small>
                        {text(
                          "单价为调用时基准价，最终金额按该调用冻结的分组与时间倍率计算。",
                          "Base rates were frozen at admission; the call's frozen group and time multipliers determine its total.",
                          "ثُبتت الأسعار عند القبول؛ تحدد معاملات المجموعة والوقت المثبتة المبلغ النهائي.",
                        )}
                      </small>
                    </dd>
                  </div>
                )}
                <div>
                  <dt>
                    {text(
                      "调用时输入 / 输出单价",
                      "Input / output rate at request",
                      "سعر الإدخال / الإخراج وقت الطلب",
                    )}
                  </dt>
                  <dd>
                    {record.input_rate_usd !== undefined &&
                    record.output_rate_usd !== undefined
                      ? `$${record.input_rate_usd} / $${record.output_rate_usd}`
                      : record.input_price_nano !== undefined &&
                          record.output_price_nano !== undefined
                        ? `${formatMoney(record.input_price_nano, "detail")} / ${formatMoney(record.output_price_nano, "detail")}`
                        : text("未记录", "Not recorded", "غير مسجل")}
                    <small className="request-rate-note">
                      {text(
                        "美元 / 百万词元，已包含分组倍率",
                        "USD / 1M tokens, group multiplier included",
                        "دولار / مليون رمز، شاملاً معامل المجموعة",
                      )}
                    </small>
                  </dd>
                </div>
              </>
            )}
            <div>
              <dt>{text("费率快照", "Rate snapshot", "لقطة السعر")}</dt>
              <dd className="mono" dir="ltr">
                {record.pricing_revision ??
                  (record.source === "api"
                    ? text("未记录", "Not recorded", "غير مسجل")
                    : text(
                        "历史样例费率",
                        "Historical sample rates",
                        "أسعار العينة السابقة",
                      ))}
              </dd>
            </div>
            <div>
              <dt>{text("关联账本流水", "Ledger entry", "قيد السجل")}</dt>
              <dd>
                {record.source === "api" && canReadLedger ? (
                  <Link
                    to={`/console/billing?log=${record.trace_id.replace(/^log_/, "")}&owner=${ledgerOwner}`}
                    onClick={onClose}
                  >
                    {text(
                      "查看关联账本",
                      "View related ledger entries",
                      "عرض قيود الدفتر المرتبطة",
                    )}
                  </Link>
                ) : record.source === "api" ? (
                  text(
                    "当前权限无法查看此账号账本",
                    "Your role cannot view this account's ledger",
                    "لا تسمح صلاحيتك بعرض دفتر هذا الحساب",
                  )
                ) : entry ? (
                  <Link
                    to={`/console/billing?trace=${encodeURIComponent(record.trace_id)}`}
                    onClick={onClose}
                  >
                    {entry.id}
                  </Link>
                ) : (
                  text("无扣款流水", "No debit entry", "لا يوجد قيد خصم")
                )}
              </dd>
            </div>
            <div>
              <dt>{text("时间", "Time", "الوقت")}</dt>
              <dd>
                <time dateTime={new Date(record.time).toISOString()}>
                  {formatRequestTimestamp(record.time, lang, displayTimeZone)}
                </time>
              </dd>
            </div>
          </dl>
          <p className="request-inspector-note">
            {text(
              "费率与金额在调用时保存。运营后续改价不会重算此记录；智能路由不会把请求模型和实际模型拆成两笔收费。",
              "Rates and amounts were saved at request time. Later pricing changes do not recalculate this record; smart routing does not create duplicate charges.",
              "حُفظت الأسعار والمبالغ وقت الطلب. تغيير السعر لاحقاً لا يعيد حساب هذا السجل ولا يضاعف التوجيه الذكي الرسوم.",
            )}
          </p>
          <details className="technical-details">
            <summary>
              {text("路由诊断", "Routing diagnostics", "تشخيص التوجيه")}
              <Plus size={15} />
            </summary>
            <dl className="product-detail-list">
              {isOps && record.routing_trace?.schema === "routing_trace_v1" && (
                <RoutingDiagnostics trace={record.routing_trace} text={text} />
              )}
              {isOps && record.local_resource_instance_id && (
                <div>
                  <dt>
                    {text(
                      "本地资源实例编号",
                      "Local resource instance ID",
                      "معرّف مثيل المورد المحلي",
                    )}
                  </dt>
                  <dd>
                    <code dir="ltr">#{record.local_resource_instance_id}</code>
                  </dd>
                </div>
              )}
              {isOps && record.resource_id && (
                <>
                  <div>
                    <dt>
                      {text(
                        "资源实例 / 渠道",
                        "Resource / channel",
                        "المورد / القناة",
                      )}
                    </dt>
                    <dd>
                      <code>
                        {record.resource_id} / {record.channel_id}
                      </code>
                    </dd>
                  </div>
                  <div>
                    <dt>
                      {text(
                        "来源快照 / 上游模型",
                        "Snapshot / upstream model",
                        "اللقطة / نموذج المصدر",
                      )}
                    </dt>
                    <dd>
                      <code>
                        {record.resource_snapshot_id} / {record.upstream_model}
                      </code>
                    </dd>
                  </div>
                </>
              )}
              <div>
                <dt>{text("错误代码", "Error code", "رمز الخطأ")}</dt>
                <dd className="mono">{record.error_code ?? "—"}</dd>
              </div>
              <div>
                <dt>
                  {text(
                    "耗时 / 首字延迟",
                    "Duration / first token",
                    "المدة / أول رمز",
                  )}
                </dt>
                <dd>
                  {record.duration_ms} / {record.ttft_ms}{" "}
                  {text("毫秒", "ms", "مللي ثانية")}
                </dd>
              </div>
              <div>
                <dt>{text("精确费用", "Exact cost", "التكلفة الدقيقة")}</dt>
                <dd>{formatMoney(record.cost_nano, "detail")}</dd>
              </div>
              <div>
                <dt>{text("来源", "Source", "المصدر")}</dt>
                <dd>
                  {record.metered_demo
                    ? text(
                        "管理员计费模拟（未生成媒体）",
                        "Admin billing simulation (no media generated)",
                        "محاكاة فوترة المسؤول دون إنشاء وسائط",
                      )
                    : record.source === "playground"
                      ? text(
                          "调试台模拟",
                          "Playground simulation",
                          "محاكاة مساحة التجربة",
                        )
                      : text(
                          "模拟客户端请求",
                          "Simulated client request",
                          "طلب عميل محاكى",
                        )}
                </dd>
              </div>
            </dl>
            {record.request && (
              <pre className="request-inspector-code" dir="ltr">
                {JSON.stringify(record.request, null, 2)}
              </pre>
            )}
          </details>
          {isOps && record.request_id && (
            <section
              aria-label={text(
                "上游尝试时间线",
                "Upstream attempt timeline",
                "الجدول الزمني لمحاولات المنبع",
              )}
            >
              <h3>
                {text(
                  "上游尝试时间线",
                  "Upstream attempt timeline",
                  "الجدول الزمني لمحاولات المنبع",
                )}
              </h3>
              <UpstreamEvents requestId={record.request_id} />
            </section>
          )}
        </>
      )}
    </Drawer>
  );
}
