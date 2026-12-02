import { FinanceHistory } from "./finance-history";
import { useState } from "react";
import { FinanceReconciliation } from "./finance-reconciliation";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { Button } from "../components/ui/button";
import { useFinanceSummary } from "../lib/api/finance";
import { formatFinanceAmount } from "../lib/finance-format";
import { canReadFinance, useSessionQueryIdentity } from "../lib/system-access";
import "./finance-overview.css";

export function FinanceOverview({
  showArchive = false,
}: {
  showArchive?: boolean;
}) {
  const identity = useSessionQueryIdentity();
  const { i18n } = useTranslation();
  const [archiveOpen, setArchiveOpen] = useState(false);
  if (identity[1] === null || !canReadFinance(identity[3]))
    return <FinanceOverviewArchive />;
  return (
    <>
      <FinanceReconciliation />
      {showArchive && (
        <details
          className="finance-archive"
          open={archiveOpen}
          onToggle={(e) => setArchiveOpen(e.currentTarget.open)}
        >
          <summary>
            {i18n.language === "zh"
              ? "更多历史与平台财务汇总"
              : i18n.language === "ar"
                ? "مزيد من السجل والملخص المالي للمنصة"
                : i18n.language === "ko"
                  ? "추가 이력 및 플랫폼 재무 요약"
                  : "More history and platform financial summary"}
          </summary>
          {archiveOpen && <FinanceOverviewArchive />}
        </details>
      )}
    </>
  );
}

export function FinanceOverviewArchive() {
  const { i18n } = useTranslation();
  const text = (zh: string, en: string, ar: string) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const [params, setParams] = useSearchParams();
  const candidate = Number(params.get("days") || 30);
  const days = [7, 30, 90].includes(candidate) ? candidate : 30;
  const query = useFinanceSummary(days);
  const scope = useSessionQueryIdentity();
  if (scope[1] === null || !canReadFinance(scope[3]))
    return (
      <p role="alert">
        {text(
          "该账户没有财务访问权限。",
          "This account has no finance access.",
          "هذا الحساب لا يملك صلاحية الوصول المالي.",
        )}
      </p>
    );
  const data = query.error ? undefined : query.data;
  const date = (timestamp: number) =>
    new Intl.DateTimeFormat(i18n.language, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(new Date(timestamp * 1000));
  return (
    <section className="finance-overview">
      <header className="finance-heading">
        <div>
          <p className="finance-eyebrow">
            {text("只读财务", "Read-only finance", "المالية للقراءة فقط")}
          </p>
          <h2>{text("财务概览", "Finance overview", "نظرة مالية")}</h2>
          <p>
            {text(
              "按平台已记录的付款、钱包及配额消费核对金额。",
              "Review recorded payments, wallet balances, and API quota charges.",
              "راجع المدفوعات المسجلة وأرصدة المحافظ ورسوم حصة الواجهة.",
            )}
          </p>
        </div>
        <div className="finance-tools">
          <label>
            {text("统计周期", "Reporting window", "فترة التقرير")}
            <select
              className="select-trigger"
              value={days}
              onChange={(e) => {
                const next = new URLSearchParams(params);
                next.set("days", e.target.value);
                setParams(next);
              }}
            >
              {[7, 30, 90].map((n) => (
                <option value={n} key={n}>
                  {text(`最近 ${n} 天`, `Last ${n} days`, `آخر ${n} يومًا`)}
                </option>
              ))}
            </select>
          </label>
          <Button
            variant="secondary"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={15} />
            {text("刷新", "Refresh", "تحديث")}
          </Button>
        </div>
      </header>
      {query.isLoading && (
        <p role="status">
          {text(
            "正在读取财务记录…",
            "Loading financial records…",
            "جارٍ تحميل السجلات المالية…",
          )}
        </p>
      )}
      {query.error && (
        <div className="finance-error" role="alert">
          {text(
            "无法读取财务记录。请确认账户仍有财务权限后重试。",
            "Financial records are unavailable. Confirm your account still has finance access and retry.",
            "السجلات المالية غير متاحة. تأكد من استمرار صلاحية الوصول المالي ثم أعد المحاولة.",
          )}
        </div>
      )}
      <FinanceHistory />
      {data && (
        <>
          <p className="finance-window" dir="auto">
            {date(data.since)} — {date(data.until - 1)} UTC
          </p>
          {!data.wallet_and_api_quota_linked && (
            <p className="finance-note">
              {text(
                "历史支付钱包包含模拟或来源未核验的记录，不能与 API 调用余额相加作为收入。余额为当前快照，用量按所选周期统计。",
                "Legacy payment wallets include simulated or unverified funding and cannot be combined with API funds as revenue. Balances are current snapshots; usage follows the selected window.",
                "تشمل محافظ الدفع السابقة تمويلاً تجريبيًا أو غير متحقق منه ولا تُجمع مع أموال الواجهة كإيراد. الأرصدة لقطات حالية والاستخدام حسب الفترة المحددة.",
              )}
            </p>
          )}
          <div className="finance-grid">
            {[
              ...(data.api_available_nano === undefined
                ? []
                : [
                    {
                      key: "api-available",
                      title: text(
                        "API 调用可用余额",
                        "Available API funds",
                        "أموال الواجهة المتاحة",
                      ),
                      amount: data.api_available_nano,
                      note: text(
                        "当前可用于调用的余额，模拟充值不计入。",
                        "Current spendable API balances; simulated top-ups are excluded.",
                        "أرصدة الواجهة القابلة للاستخدام حاليًا؛ لا تشمل الشحن التجريبي.",
                      ),
                    },
                  ]),
              ...(data.api_recorded_reserved_nano === undefined
                ? []
                : [
                    {
                      key: "api-reserved",
                      title: text(
                        "已记录的在途预扣",
                        "Recorded API reservations",
                        "حجوزات الواجهة المسجلة",
                      ),
                      amount: data.api_recorded_reserved_nano,
                      note: text(
                        "统一账本中尚未结算或释放的预扣。",
                        "Reservations still held in the canonical ledger.",
                        "الحجوزات المعلقة في الدفتر الموحد.",
                      ),
                    },
                  ]),
              {
                key: "wallet",
                title: text(
                  "历史支付钱包余额",
                  "Legacy payment wallet balances",
                  "أرصدة محافظ الدفع السابقة",
                ),
                amount: data.wallet_balance_nano,
                note: text(
                  "所有钱包的已记录余额",
                  "Recorded balances across all wallets",
                  "الأرصدة المسجلة لجميع المحافظ",
                ),
              },
              {
                key: "recharge",
                title: text(
                  "已记录的已付充值",
                  "Recorded paid top-ups",
                  "عمليات الشحن المدفوعة المسجلة",
                ),
                amount: data.paid_recharge_nano,
                note: text(
                  `${data.paid_recharge_count} 笔 · 按入账时间`,
                  `${data.paid_recharge_count} orders · by paid time`,
                  `${data.paid_recharge_count} طلبًا · حسب وقت الدفع`,
                ),
              },
              {
                key: "collected",
                title: text(
                  "API 配额消费折算",
                  "API quota charged (USD equivalent)",
                  "رسوم حصة الواجهة (بالدولار)",
                ),
                amount: data.api_collected_nano,
                note: text(
                  "包含已收费的失败与取消请求",
                  "Includes charged failed and cancelled requests",
                  "تشمل الطلبات الفاشلة والملغاة التي حُوسبت",
                ),
              },
              {
                key: "unfunded",
                title: text(
                  "未收配额折算",
                  "Unfunded quota (USD equivalent)",
                  "حصة غير محصلة (بالدولار)",
                ),
                amount: data.api_unfunded_nano,
                note: text(
                  "已定价但未能收取的用量",
                  "Priced usage that could not be collected",
                  "استخدام مسعّر تعذر تحصيله",
                ),
              },
              {
                key: "credits",
                title: text(
                  "钱包流水入账",
                  "Wallet ledger credits",
                  "قيود المحفظة الدائنة",
                ),
                amount: data.ledger_credits_nano,
                note: text(
                  "所选周期内的正向流水",
                  "Positive ledger entries in this window",
                  "القيود الموجبة في الفترة",
                ),
              },
              {
                key: "debits",
                title: text(
                  "钱包流水出账",
                  "Wallet ledger debits",
                  "قيود المحفظة المدينة",
                ),
                amount: data.ledger_debits_nano,
                note: text(
                  "所选周期内的负向流水绝对值",
                  "Absolute value of negative ledger entries",
                  "القيمة المطلقة للقيود السالبة",
                ),
              },
            ].map((metric) => (
              <article
                className={`finance-metric ${formatFinanceAmount(metric.amount).length > 18 ? "finance-metric--wide" : ""}`}
                key={metric.key}
                data-metric={metric.key}
              >
                <h2>{metric.title}</h2>
                <strong dir="ltr" tabIndex={0}>
                  {formatFinanceAmount(metric.amount)}
                </strong>
                <p>{metric.note}</p>
                <details>
                  <summary>
                    {text(
                      "精确金额（纳美元）",
                      "Exact amount (nano-USD)",
                      "المبلغ الدقيق (نانو دولار)",
                    )}
                  </summary>
                  <code dir="ltr" tabIndex={0}>
                    {metric.amount}
                  </code>
                </details>
              </article>
            ))}
          </div>
          <div className="finance-outcomes">
            <h2>
              {text(
                "API 请求状态",
                "API request outcomes",
                "نتائج طلبات الواجهة",
              )}
            </h2>
            <dl>
              {[
                [
                  text("总请求", "Total requests", "إجمالي الطلبات"),
                  data.api_request_count,
                ],
                [text("成功", "Successful", "ناجحة"), data.api_success_count],
                [text("失败", "Failed", "فاشلة"), data.api_failed_count],
                [
                  text("已取消", "Cancelled", "ملغاة"),
                  data.api_cancelled_count,
                ],
                [
                  text("未知状态", "Unknown status", "حالة غير معروفة"),
                  Math.max(
                    0,
                    data.api_request_count -
                      data.api_success_count -
                      data.api_failed_count -
                      data.api_cancelled_count,
                  ),
                ],
              ].map(([label, count]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{count.toLocaleString()}</dd>
                </div>
              ))}
            </dl>
          </div>
          {data.paid_orders_without_timestamp > 0 && (
            <p className="finance-note">
              {text(
                `全量记录中有 ${data.paid_orders_without_timestamp} 笔已付订单缺少入账时间，未分配到周期充值统计。`,
                `${data.paid_orders_without_timestamp} recorded paid orders have no payment timestamp and are excluded from windowed top-up totals.`,
                `${data.paid_orders_without_timestamp} طلبًا مدفوعًا بلا وقت دفع مستبعد من إجمالي الشحن للفترة.`,
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}
