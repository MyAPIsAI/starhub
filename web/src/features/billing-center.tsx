import MoneyLedger from "./money-ledger";
import { ConsoleTimeZone, useConsoleTime } from "../components/console-time";
import {
  BillingBalanceHistory,
  useBillingOverview,
} from "./billing-balance-history";
import { validateRechargeAmount } from "../lib/billing";
import {
  useSpendableWallet,
  useMoneyLedgerExport,
} from "../lib/api/money-wallet";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  Copy,
  CreditCard,
  FileText,
  Info,
  ReceiptText,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Drawer, Modal } from "../components/ui/overlay";
import { usePreferences } from "../lib/preferences";
import { useSessionQueryIdentity } from "../lib/system-access";
import { fundingSourceLabel } from "../lib/funding-source";
import { writtenLanguage } from "../lib/localize";
import type { LedgerEntry, RechargeOrder } from "../lib/product-preview";
import {
  useWallet,
  useLedger,
  useRechargeOrders,
  adaptRechargeOrder,
  adaptLedgerEntry,
} from "../lib/api/billing";
import { useRedeemCode } from "../lib/api/redemption";
import { ApiError } from "../lib/api/http";
import { formatMoney, formatConsoleMoney, quotaMoneyNano } from "../lib/money";
import {
  billingDate,
  filterLedger,
  filterRechargeOrders,
  serializeLedgerCsv,
  serializeRechargeCsv,
  validateBillingRange,
} from "../lib/billing-export";
import { copyText } from "./code-example";
import "../components/billing-center.css";
import "./billing-dashboard.css";

type CopyFn = (zh: string, en: string, ar: string, ko?: string) => string;
export function billingStatus(status: string, c: CopyFn) {
  const labels: Record<string, [string, string, string]> = {
    pending: ["待支付", "Awaiting payment", "بانتظار الدفع"],
    processing: ["支付确认中", "Confirming payment", "تأكيد الدفع"],
    paid: ["模拟已到账", "Simulated credit added", "تمت إضافة الرصيد المحاكى"],
    expired: ["已过期", "Expired", "منتهي"],
    failed: ["支付失败", "Payment failed", "فشل الدفع"],
    cancelled: ["已取消", "Cancelled", "ملغى"],
    disputed: ["争议处理中", "Disputed", "نزاع قيد المعالجة"],
  };
  return labels[status] ? c(...labels[status]) : status;
}
function entryType(type: string, c: CopyFn) {
  const words: Record<string, [string, string, string]> = {
    recharge: ["账户充值", "Top-up", "شحن الرصيد"],
    call_summary: ["调用消费", "Model usage", "استخدام النماذج"],
    adjustment: ["账户调整", "Adjustment", "تعديل"],
    refund: ["退款扣回", "Refund", "استرداد"],
  };
  return words[type] ? c(...words[type]) : type;
}
function Status({ order, c }: { order: RechargeOrder; c: CopyFn }) {
  return (
    <span className={`bc-status is-${order.status}`}>
      <i />
      {order.status === "paid" && order.late_payment
        ? c(
            "模拟已到账 · 延迟确认",
            "Simulated credit · confirmed late",
            "رصيد محاكى · تأكيد متأخر",
          )
        : billingStatus(order.status, c)}
    </span>
  );
}
function downloadCsv(csv: string, filename: string) {
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function BillingCenter(props: {
  onRecharge: (orderId?: string, amount?: string) => void;
}) {
  const identity = useSessionQueryIdentity();
  return <BillingCenterView key={JSON.stringify(identity)} {...props} />;
}

function BillingCenterView({
  onRecharge,
}: {
  onRecharge: (orderId?: string, amount?: string) => void;
}) {
  const identity = useSessionQueryIdentity();
  const language = usePreferences((s) => s.language);
  const time = useConsoleTime();
  const c: CopyFn = (zh, en, ar, ko) =>
    language === "zh"
      ? zh
      : language === "ar"
        ? ar
        : language === "ko"
          ? (ko ?? en)
          : en;
  const [walletInfo, setWalletInfo] = useState(false);
  const [params, setParams] = useSearchParams();
  const foreignLedger =
    params.has("owner") && Number(params.get("owner")) !== identity[1];
  const location = useLocation();
  const tab =
    params.has("trace") || params.get("tab") === "ledger"
      ? "ledger"
      : params.get("tab") === "orders"
        ? "orders"
        : "api";
  // The wallet is authoritative; ledger rows may include other users for admins.
  const ledgerQuery = useLedger();
  const ordersQuery = useRechargeOrders();
  const walletQuery = useSpendableWallet();
  const demoWallet = useWallet();
  const history = useBillingOverview(
    walletQuery.error ? undefined : walletQuery.data,
  );
  const overview = history.isError ? undefined : history.data;
  const exportLedger = useMoneyLedgerExport();
  const [amount, setAmount] = useState("100");
  const validatedAmount = validateRechargeAmount(amount);
  const demoBalance =
    !demoWallet.error &&
    demoWallet.data &&
    demoWallet.data.user_id === identity[1]
      ? demoWallet.data.balance_nano
      : undefined;
  const amountError = validatedAmount.ok
    ? ""
    : validatedAmount.error === "required"
      ? c("请输入金额。", "Enter an amount.", "أدخل مبلغًا.")
      : validatedAmount.error === "min"
        ? c("最低 $10。", "Minimum $10.", "الحد الأدنى 10 دولارات.")
        : validatedAmount.error === "max"
          ? c("最高 $10,000。", "Maximum $10,000.", "الحد الأقصى 10,000 دولار.")
          : c(
              "最多两位小数。",
              "Use up to two decimal places.",
              "منزلتان عشريتان كحد أقصى.",
            );

  const ledger = useMemo(
    () =>
      (ledgerQuery.error ? [] : (ledgerQuery.data ?? [])).map(
        adaptLedgerEntry,
      ) as unknown as LedgerEntry[],
    [ledgerQuery.data, ledgerQuery.error],
  );
  const orders = useMemo(
    () =>
      (ordersQuery.error ? [] : (ordersQuery.data ?? [])).map(
        adaptRechargeOrder,
      ) as unknown as RechargeOrder[],
    [ordersQuery.data, ordersQuery.error],
  );
  const balanceKnown = Boolean(walletQuery.data && !walletQuery.error);
  const balance = balanceKnown ? walletQuery.data!.balance_nano : "0";
  const ledgerKnown = Boolean(ledgerQuery.data && !ledgerQuery.error);
  const recordsKnown =
    tab === "orders"
      ? Boolean(ordersQuery.data && !ordersQuery.error)
      : ledgerKnown;
  const expireOrders = useCallback(() => {
    // Trigger a refetch so the backend lazily expires stale orders
    // and the list updates with the latest state.
    return Promise.all([
      ordersQuery.refetch(),
      ledgerQuery.refetch(),
      walletQuery.refetch(),
    ]);
  }, [ordersQuery.refetch, ledgerQuery.refetch, walletQuery.refetch]);
  const today = billingDate(new Date().toISOString(), time.zone);
  const month = today.slice(0, 7);
  const [selectedFrom, setFrom] = useState<string | null>(null);
  const [selectedTo, setTo] = useState<string | null>(null);
  const from = selectedFrom ?? `${month}-01`,
    to = selectedTo ?? today;
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [page, setPage] = useState(1);
  const [guide, setGuide] = useState<"help" | "transfer" | null>(null);
  const [entry, setEntry] = useState<LedgerEntry | null>(null);
  const [message, setMessage] = useState("");
  // Redemption code input state.
  const redeemMut = useRedeemCode();
  const [redeemCode, setRedeemCode] = useState("");
  const [redeemMsg, setRedeemMsg] = useState("");
  const [redeemState, setRedeemState] = useState<"success" | "error" | null>(
    null,
  );
  useEffect(() => {
    void expireOrders();
    const timer = setInterval(() => void expireOrders(), 15000);
    return () => clearInterval(timer);
  }, [expireOrders]);
  useEffect(() => {
    setPage(1);
    setMessage("");
  }, [from, to, query, kind, tab, language]);
  useEffect(() => {
    setKind("all");
    setQuery("");
  }, [tab]);
  useEffect(() => {
    const selected = orders.find(
      (order) => order.id === location.state?.billingOrder,
    );
    if (tab !== "orders" || !selected) return;
    const created = billingDate(selected.created_at, time.zone);
    setFrom(created);
    setTo(created);
    setKind("all");
    setQuery(selected.id);
    setPage(1);
  }, [location.key, time.zone]);
  useEffect(() => {
    const trace = params.get("trace");
    if (!trace) return;
    const matched = ledger.find((row) => row.trace_id === trace);
    if (matched) {
      setFrom(billingDate(matched.time, time.zone));
      setTo(billingDate(matched.time, time.zone));
      setQuery(trace);
      setEntry(matched);
      setKind("all");
    }
  }, [location.search, ledger, time.zone]);
  const validRange = validateBillingRange(from, to);
  const filteredOrders = useMemo(
    () =>
      validRange
        ? filterRechargeOrders(orders, {
            timeZone: time.zone,
            from,
            to,
            status: kind === "all" ? undefined : kind,
            query,
          })
        : [],
    [orders, from, to, kind, query, validRange, time.zone],
  );
  const filteredLedger = useMemo(
    () =>
      validRange
        ? filterLedger(ledger, {
            timeZone: time.zone,
            from,
            to,
            type: kind === "all" ? undefined : kind,
            query,
          })
        : [],
    [ledger, from, to, kind, query, validRange, time.zone],
  );
  const count =
    tab === "orders" ? filteredOrders.length : filteredLedger.length;
  const pages = Math.max(1, Math.ceil(count / 6));
  const currentPage = Math.min(page, pages);
  const start = (currentPage - 1) * 6;
  const pending = orders.filter((o) =>
    ["pending", "processing"].includes(o.status),
  );
  const isLow = balanceKnown && BigInt(balance) < 5_000_000_000n;
  const isEmpty = balanceKnown && BigInt(balance) <= 0n;
  const date = time.format;
  const changeTab = (next: string) => {
    setKind("all");
    setQuery("");
    const nextParams = new URLSearchParams(params);
    nextParams.set("tab", next);
    nextParams.delete("trace");
    setParams(nextParams, { replace: true });
  };
  const resetFilters = () => {
    setFrom(`${month}-01`);
    setTo(today);
    setQuery("");
    setKind("all");
  };
  const exportRecords = () => {
    if (!validRange || !count) return;
    downloadCsv(
      tab === "orders"
        ? serializeRechargeCsv(
            filteredOrders,
            writtenLanguage(language),
            time.zone,
          )
        : serializeLedgerCsv(
            filteredLedger,
            writtenLanguage(language),
            time.zone,
          ),
      `veyra-${tab}-${from}-${to}.csv`,
    );
    setMessage(
      c(
        `已导出当前筛选的 ${count} 条记录。`,
        `Exported ${count} matching records.`,
        `تم تصدير ${count} سجلًا مطابقًا.`,
      ),
    );
  };
  const description = (item: LedgerEntry) =>
    item.type === "recharge"
      ? c(
          "模拟充值入演示钱包",
          "Simulated top-up to demo wallet",
          "شحن محاكى للمحفظة التجريبية",
        )
      : item.type === "call_summary"
        ? item.trace_id
          ? c("模型调用扣费", "Model request charge", "رسوم طلب النموذج")
          : c("模型用量结算", "Model usage settlement", "تسوية استخدام النماذج")
        : item.description === "注销清零"
          ? c(
              "注销余额结清",
              "Account closure settlement",
              "تسوية رصيد الإغلاق",
            )
          : item.description === "Enterprise Onboarding Credit Incentive"
            ? c("演示初始额度", "Initial demo credit", "الرصيد التجريبي الأولي")
            : item.description === "Demo scenario balance adjustment"
              ? c(
                  "演示场景余额调整",
                  "Demo balance adjustment",
                  "تعديل الرصيد التجريبي",
                )
              : item.description;

  const walletStatistics = [
    [
      c(
        "本月结算消费",
        "Settled this month",
        "التسوية هذا الشهر",
        "이번 달 정산 사용액",
      ),
      overview?.spent,
      "",
    ],
    [
      c(
        "本月实际入账",
        "Credits this month",
        "إيداعات هذا الشهر",
        "이번 달 실제 입금액",
      ),
      overview?.credits,
      "",
    ],
    [
      c(
        "最近已知入账",
        "Latest known credit",
        "آخر إيداع معلوم",
        "최근 확인된 입금",
      ),
      overview?.latest?.amount,
      overview?.latest?.date ?? "",
    ],
  ] as const;
  const walletInfoLabel = c(
    "查看精确金额与余额说明",
    "View exact amounts and balance information",
    "عرض المبالغ الدقيقة ومعلومات الرصيد",
    "정확한 금액 및 잔액 안내 보기",
  );

  return (
    <div className="bc-page">
      <header className="bc-heading">
        <div>
          <h1>{c("余额与充值", "Balance & top-ups", "الرصيد والشحن")}</h1>
        </div>
        <div className="bc-heading-actions">
          <Button
            disabled={exportLedger.isPending || foreignLedger}
            onClick={() => exportLedger.mutate()}
            title={c(
              "独立导出最近 31 天的 UTC 账本，不使用页面筛选。",
              "Exports the last 31 days of the UTC ledger, independently of page filters.",
              "تصدير دفتر UTC لآخر 31 يومًا بشكل مستقل عن مرشحات الصفحة.",
            )}
          >
            <ArrowDownToLine size={14} />
            {c(
              "导出近 31 天 · UTC",
              "Export 31 days · UTC",
              "تصدير 31 يومًا · UTC",
            )}
          </Button>
          <Button className="bc-help-button" onClick={() => setGuide("help")}>
            <CircleHelp size={15} />
            {c("充值说明", "How top-ups work", "دليل الشحن")}
          </Button>
        </div>
      </header>
      {(walletQuery.error || ledgerQuery.error || ordersQuery.error) && (
        <p
          role="alert"
          data-wallet-error={Boolean(walletQuery.error)}
          data-ledger-error={Boolean(ledgerQuery.error)}
        >
          {c(
            "部分账务数据无法读取，请刷新重试；未确认的金额不显示为零。",
            "Some billing data is unavailable. Refresh to retry; unconfirmed amounts are not shown as zero.",
            "بعض بيانات الفوترة غير متاحة. حدّث لإعادة المحاولة؛ لا تُعرض المبالغ غير المؤكدة كصفر.",
          )}
        </p>
      )}
      <div className="bc-summary-grid">
        <section className="bc-wallet-card">
          <svg
            className="bc-wallet-mark"
            viewBox="0 0 32 32"
            aria-hidden="true"
            focusable="false"
          >
            <path
              d="M8 22V11l8 8 8-8v11"
              stroke="currentColor"
              strokeWidth="2.7"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <div className="bc-wallet-top">
            <span>
              {c(
                "API 可用余额",
                "Available API balance",
                "رصيد الواجهة المتاح",
                "API 사용 가능 잔액",
              )}
            </span>
            <span
              className={`bc-wallet-health ${!balanceKnown ? "is-unknown" : isEmpty ? "is-empty" : isLow ? "is-low" : "is-funded"}`}
            >
              <i />
              {!balanceKnown
                ? c(
                    "余额未知",
                    "Balance unknown",
                    "الرصيد غير معروف",
                    "잔액 확인 불가",
                  )
                : isEmpty
                  ? c(
                      "余额不足",
                      "Balance depleted",
                      "الرصيد غير كافٍ",
                      "잔액 부족",
                    )
                  : isLow
                    ? c("余额偏低", "Low balance", "الرصيد منخفض", "잔액 낮음")
                    : c("正常", "Normal", "طبيعي", "정상")}
            </span>
            <button
              type="button"
              className="bc-wallet-info"
              aria-label={walletInfoLabel}
              title={walletInfoLabel}
              onClick={() => setWalletInfo(true)}
            >
              <Info size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="bc-balance">
            <strong
              dir="ltr"
              tabIndex={balanceKnown ? 0 : undefined}
              className={
                balanceKnown && formatConsoleMoney(balance).length > 14
                  ? "is-wide"
                  : undefined
              }
            >
              {balanceKnown ? formatConsoleMoney(balance) : "—"}
            </strong>
          </div>
          <p className="bc-runway">
            {overview
              ? overview.days === null
                ? c(
                    "此前 7 个完整自然日没有结算消费，暂不估算可用天数。",
                    "No settled spending in the previous 7 full days; no runway estimate.",
                    "لا إنفاق مسوّى في الأيام السبعة الكاملة السابقة؛ لا تقدير للمدة.",
                  )
                : c(
                    `按此前 7 个完整自然日估算，约可用 ${overview.days} 天。`,
                    `About ${overview.days} days based on the previous 7 full days.`,
                    `نحو ${overview.days} يومًا حسب الأيام السبعة الكاملة السابقة.`,
                  )
              : c(
                  "用量历史尚未确认，暂不估算可用天数。",
                  "Usage history is unconfirmed; no runway estimate.",
                  "سجل الاستخدام غير مؤكد؛ لا تقدير للمدة.",
                )}
          </p>
          <div className="bc-wallet-statistics">
            {walletStatistics.map(([title, amount, note]) => (
              <div key={title}>
                <span>{title}</span>
                <strong
                  dir="ltr"
                  title={
                    amount === undefined
                      ? undefined
                      : formatMoney(amount, "detail")
                  }
                >
                  {amount === undefined ? "—" : formatConsoleMoney(amount)}
                </strong>
                <small>{note}</small>
              </div>
            ))}
          </div>
        </section>

        <section className="bc-topup-card">
          <header>
            <h2>{c("充值", "Top-up", "شحن الرصيد")}</h2>
            <span>
              {c(
                "模拟充值 $10–$10,000 · 美元",
                "Simulated top-up $10–$10,000 · USD",
                "شحن محاكى 10–10,000 دولار",
              )}
            </span>
          </header>
          <div
            className="bc-topup-presets"
            role="group"
            aria-label={c(
              "选择模拟充值金额",
              "Select a simulated top-up amount",
              "اختر مبلغ الشحن المحاكى",
            )}
          >
            {[50, 100, 500, 1000].map((value) => (
              <button
                key={value}
                aria-pressed={
                  validatedAmount.ok &&
                  validatedAmount.amount_usd === `${value}.00`
                }
                onClick={() => setAmount(String(value))}
              >
                <strong dir="ltr">${value.toLocaleString()}</strong>
              </button>
            ))}
          </div>
          <div className="bc-topup-inputs">
            <label htmlFor="billing-topup-amount">
              <span className="sr-only">
                {c(
                  "自定义模拟充值金额",
                  "Custom simulated top-up amount",
                  "مبلغ شحن محاكى مخصص",
                )}
              </span>
              <span aria-hidden="true">$</span>
              <input
                id="billing-topup-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-invalid={Boolean(amountError)}
                aria-describedby={
                  amountError ? "billing-topup-error" : undefined
                }
              />
            </label>
            <div className="bc-payment-method">
              <CreditCard size={16} />
              <span>
                {c(
                  "模拟银行卡支付，勿填真实卡号",
                  "Bank card · Demo checkout",
                  "بطاقة مصرفية · دفع تجريبي",
                )}
              </span>
            </div>
          </div>
          {amountError && (
            <p id="billing-topup-error" role="alert">
              {amountError}
            </p>
          )}
          <div className="bc-topup-footer">
            <p>
              {c(
                "模拟后演示钱包余额",
                "Demo wallet after simulation",
                "رصيد المحفظة التجريبية بعد المحاكاة",
              )}{" "}
              <strong dir="ltr">
                {validatedAmount.ok && demoBalance !== undefined
                  ? formatMoney(
                      (
                        BigInt(demoBalance) +
                        BigInt(validatedAmount.amount_nano)
                      ).toString(),
                    )
                  : "—"}
              </strong>
            </p>
            <Button
              variant="primary"
              disabled={!validatedAmount.ok}
              onClick={() => {
                if (validatedAmount.ok)
                  onRecharge(undefined, validatedAmount.amount_usd);
              }}
            >
              <span>
                {c(
                  "继续模拟支付",
                  "Continue simulated payment",
                  "متابعة الدفع المحاكى",
                )}{" "}
                {validatedAmount.ok && (
                  <bdi dir="ltr">
                    {formatMoney(validatedAmount.amount_nano)}
                  </bdi>
                )}
              </span>
              <ArrowRight size={14} />
            </Button>
          </div>
          <div className="bc-topup-options">
            <p className="bc-topup-note">
              <ShieldCheck size={14} />
              {c(
                "模拟充值不增加 API 余额。",
                "No real card details. Simulated top-ups do not increase API funds.",
                "دون بيانات بطاقات فعلية. الشحن المحاكى لا يزيد رصيد الواجهة.",
              )}
            </p>
            <details className="bc-redemption">
              <summary>
                {c(
                  "使用兑换码",
                  "Use a redemption code",
                  "استخدام رمز الاسترداد",
                )}
              </summary>

              <section className="bc-redeem-card">
                <div
                  style={{
                    display: "flex",
                    gap: "var(--space-2)",
                    alignItems: "flex-end",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <label
                      htmlFor="redeem-code-input"
                      style={{
                        display: "block",
                        fontSize: "var(--text-xs)",
                        fontWeight: 600,
                        marginBottom: 4,
                      }}
                    >
                      {c("兑换码", "Redemption code", "رمز الاسترداد")}
                    </label>
                    <input
                      id="redeem-code-input"
                      className="input"
                      value={redeemCode}
                      onChange={(e) => {
                        setRedeemCode(e.target.value);
                        setRedeemMsg("");
                        setRedeemState(null);
                      }}
                      placeholder="RD-xxxxxxxxxxxx"
                      style={{ width: "100%" }}
                    />
                  </div>
                  <Button
                    variant="secondary"
                    disabled={!redeemCode.trim() || redeemMut.isPending}
                    onClick={() => {
                      setRedeemMsg("");
                      setRedeemState(null);
                      redeemMut.mutate(redeemCode.trim(), {
                        onSuccess: (res) => {
                          setRedeemState("success");
                          setRedeemMsg(
                            c(
                              "兑换成功",
                              `Redeemed ${formatMoney(quotaMoneyNano(res.quota_nano, res.quota), "detail")}`,
                              "تم الاسترداد",
                            ),
                          );
                          setRedeemCode("");
                        },
                        onError: (err) => {
                          setRedeemState("error");
                          setRedeemMsg(
                            err instanceof ApiError
                              ? err.message
                              : c(
                                  "兑换失败",
                                  "Redemption failed",
                                  "فشل الاسترداد",
                                ),
                          );
                        },
                      });
                    }}
                  >
                    {c("兑换", "Redeem", "استرد")}
                  </Button>
                </div>
                {redeemMsg && (
                  <p
                    role={redeemState === "error" ? "alert" : "status"}
                    style={{
                      margin: "8px 0 0 0",
                      fontSize: "var(--text-sm)",
                      color:
                        redeemState === "error"
                          ? "var(--danger)"
                          : "var(--success)",
                    }}
                  >
                    {redeemMsg}
                  </p>
                )}
              </section>
            </details>
          </div>
        </section>
      </div>
      {balanceKnown && BigInt(walletQuery.data!.reserved_nano) > 0n && (
        <div className="bc-reservation-note">
          <Info size={16} />
          <p>
            {c(
              "有调用正在结算",
              "Requests awaiting settlement",
              "طلبات تنتظر التسوية",
            )}{" "}
            · {c("账面余额", "Total funds", "إجمالي الرصيد")}:{" "}
            {formatMoney(walletQuery.data!.total_nano, "detail")} ·{" "}
            {c("在途预扣", "Reserved", "محجوز")}:{" "}
            {formatMoney(walletQuery.data!.reserved_nano, "detail")} ·{" "}
            {c("可用余额", "Available", "متاح")}:{" "}
            {formatMoney(balance, "detail")}
          </p>
        </div>
      )}
      <BillingBalanceHistory query={history} text={c} />
      {!!pending.length && (
        <div className="bc-pending-banner">
          <Clock3 size={19} />
          <div>
            <strong>
              {c(
                `你有 ${pending.length} 笔充值尚未完成`,
                `${pending.length} top-up${pending.length > 1 ? "s" : ""} still in progress`,
                `لديك ${pending.length} عملية شحن غير مكتملة`,
              )}
            </strong>
            <span>
              {c(
                "关闭支付页不会代表支付成功，到账结果以订单状态为准。",
                "Closing the payment window does not confirm payment. Check the order status.",
                "إغلاق صفحة الدفع لا يؤكد نجاحه. تحقق من حالة الطلب.",
              )}
            </span>
          </div>
          <Button size="small" onClick={() => onRecharge(pending[0].id)}>
            {c("继续查看", "View order", "عرض الطلب")}
            <ArrowRight size={13} />
          </Button>
        </div>
      )}
      {exportLedger.isError && (
        <p role="alert">
          {c(
            "导出未确认，请重试。",
            "Export was not confirmed. Retry.",
            "لم يتم تأكيد التصدير. أعد المحاولة.",
          )}
        </p>
      )}
      <section className="bc-history-card">
        <div className="bc-history-heading">
          <nav aria-label={c("账务记录", "Billing records", "السجلات المالية")}>
            <button
              aria-pressed={tab === "api"}
              onClick={() => changeTab("api")}
            >
              <FileText size={16} />
              {c("账本流水", "API ledger", "دفتر الواجهة")}
            </button>
            <button
              aria-pressed={tab === "orders"}
              onClick={() => changeTab("orders")}
            >
              <ReceiptText size={16} />
              {c("模拟充值订单", "Simulated top-ups", "طلبات الشحن المحاكاة")}
              <span>{orders.length}</span>
            </button>
            <button
              aria-pressed={tab === "ledger"}
              onClick={() => changeTab("ledger")}
            >
              <FileText size={16} />
              {c("模拟资金记录", "Demo transactions", "الحركات التجريبية")}
            </button>
          </nav>
          <div className="bc-history-actions">
            <button
              className="bc-icon-button"
              disabled={
                walletQuery.isFetching ||
                ledgerQuery.isFetching ||
                ordersQuery.isFetching
              }
              onClick={async () => {
                const results = await expireOrders();
                setMessage(
                  results.every((result) => !result.isError)
                    ? c(
                        "已读取钱包、订单与流水。",
                        "Wallet, orders and transactions refreshed.",
                        "تم تحديث المحفظة والطلبات والحركات.",
                      )
                    : c(
                        "部分账务数据读取失败，请稍后重试。",
                        "Some billing data could not be refreshed. Retry later.",
                        "تعذر تحديث بعض بيانات الفوترة. حاول لاحقًا.",
                      ),
                );
              }}
              aria-label={c(
                "刷新账务数据",
                "Refresh billing data",
                "تحديث بيانات الفوترة",
              )}
            >
              <RefreshCw size={15} />
            </button>
            {tab !== "api" && (
              <Button
                size="small"
                disabled={!validRange || !count}
                onClick={exportRecords}
              >
                <ArrowDownToLine size={14} />
                {c("导出记录", "Export", "تصدير")}
              </Button>
            )}
          </div>
        </div>
        <div className="bc-demo-note">
          <Info size={14} />
          <span>
            {c(
              "模拟充值不会真实扣款，也不会增加 API 余额。",
              "Top-up orders use payment simulation. They do not charge real funds or add API funds.",
              "طلبات الشحن تجريبية. لا تخصم أموالًا حقيقية ولا تضيف رصيد الواجهة.",
            )}
          </span>
        </div>
        {tab === "api" ? (
          <MoneyLedger text={c} compact />
        ) : (
          <>
            <div className="bc-filters">
              <label className="bc-search">
                <span>{c("搜索", "Search", "بحث")}</span>
                <div>
                  <Search size={14} />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={
                      tab === "orders"
                        ? c(
                            "搜索订单编号",
                            "Search order ID",
                            "ابحث برقم الطلب",
                          )
                        : c(
                            "搜索流水或关联订单",
                            "Search transaction or order",
                            "ابحث عن حركة أو طلب",
                          )
                    }
                    aria-label={c(
                      "搜索账务记录",
                      "Search billing records",
                      "بحث في السجلات",
                    )}
                  />
                  {query && (
                    <button
                      onClick={() => setQuery("")}
                      aria-label={c("清空搜索", "Clear search", "مسح البحث")}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              </label>
              <label>
                <span>
                  {tab === "orders"
                    ? c("订单状态", "Order status", "حالة الطلب")
                    : c("流水类型", "Transaction type", "نوع الحركة")}
                </span>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                  aria-label={c(
                    "记录类型或状态",
                    "Record type or status",
                    "نوع السجل أو حالته",
                  )}
                >
                  <option value="all">{c("全部", "All", "الكل")}</option>
                  {(tab === "orders"
                    ? [
                        "pending",
                        "processing",
                        "paid",
                        "failed",
                        "cancelled",
                        "expired",
                        "disputed",
                      ]
                    : [
                        // Refunds currently use manual adjustments; retain the legacy type for compatibility only.
                        "recharge",
                        "call_summary",
                        "adjustment",
                      ]
                  ).map((value) => (
                    <option key={value} value={value}>
                      {tab === "orders"
                        ? billingStatus(value, c)
                        : entryType(value, c)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{c("开始日期", "From", "من")}</span>
                <input
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  aria-label={c("开始日期", "From date", "تاريخ البدء")}
                />
              </label>
              <label>
                <span>{c("结束日期", "To", "إلى")}</span>
                <input
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  aria-label={c("结束日期", "To date", "تاريخ الانتهاء")}
                />
              </label>
              <button className="bc-reset" onClick={resetFilters}>
                {c("重置", "Reset", "إعادة ضبط")}
              </button>
            </div>
            <div className="bc-filter-note">
              <span>
                <ConsoleTimeZone /> ·{" "}
                {c(
                  "单次查询最多 31 天",
                  "Up to 31 days per query",
                  "حتى 31 يومًا لكل استعلام",
                )}
              </span>
              <b>
                {recordsKnown
                  ? c(`${count} 条记录`, `${count} records`, `${count} سجلًا`)
                  : c(
                      "记录尚未确认",
                      "Records unconfirmed",
                      "السجلات غير مؤكدة",
                    )}
              </b>
            </div>
            {message && (
              <p className="bc-feedback" role="status">
                <Check size={14} />
                {message}
              </p>
            )}
            {!validRange ? (
              <div className="bc-empty" role="alert">
                <Clock3 size={30} />
                <h3>
                  {c(
                    "请调整日期范围",
                    "Adjust the date range",
                    "عدّل النطاق الزمني",
                  )}
                </h3>
                <p>
                  {c(
                    "结束日期不能早于开始日期，且含首尾最多 31 天。",
                    "The end date must follow the start date, with no more than 31 days inclusive.",
                    "يجب أن يلي تاريخ الانتهاء البداية وألا تتجاوز المدة 31 يومًا شاملة.",
                  )}
                </p>
                <Button onClick={resetFilters}>
                  {c(
                    "回到本月",
                    "Return to this month",
                    "العودة إلى هذا الشهر",
                  )}
                </Button>
              </div>
            ) : !count ? (
              <div className="bc-empty">
                <ReceiptText size={34} />
                <h3>
                  {recordsKnown
                    ? c(
                        "当前条件下暂无记录",
                        "No matching records",
                        "لا توجد سجلات مطابقة",
                      )
                    : c(
                        "账务记录尚未确认",
                        "Billing records are unconfirmed",
                        "سجلات الفوترة غير مؤكدة",
                      )}
                </h3>
                <p>
                  {recordsKnown
                    ? c(
                        "你可以调整筛选条件，或完成第一笔充值。",
                        "Try another filter or complete your first top-up.",
                        "جرّب تصفية أخرى أو أكمل أول عملية شحن.",
                      )
                    : c(
                        "数据正在读取或暂不可用，请刷新核对。",
                        "Data is loading or unavailable. Refresh to check.",
                        "البيانات قيد التحميل أو غير متاحة. حدّث للتحقق.",
                      )}
                </p>
                <div>
                  <Button onClick={resetFilters}>
                    {c("重置筛选", "Reset filters", "إعادة ضبط التصفية")}
                  </Button>
                  <Button variant="primary" onClick={() => onRecharge()}>
                    {c("去充值", "Add funds", "شحن الرصيد")}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div className="bc-table-scroll">
                  <table>
                    <thead>
                      <tr>
                        {(tab === "orders"
                          ? [
                              c(
                                "订单 / 创建时间",
                                "Order / Created",
                                "الطلب / الإنشاء",
                              ),
                              c("支付方式", "Payment method", "طريقة الدفع"),
                              c("充值金额", "Amount", "المبلغ"),
                              c("到账状态", "Status", "الحالة"),
                              c("到账时间", "Credited at", "وقت الإضافة"),
                              c("操作", "Action", "الإجراء"),
                            ]
                          : [
                              c(
                                "时间 / 流水编号",
                                "Time / Transaction",
                                "الوقت / الحركة",
                              ),
                              c("类型", "Type", "النوع"),
                              c(
                                "说明 / 关联订单",
                                "Description / Order",
                                "الوصف / الطلب",
                              ),
                              c("变动金额", "Amount", "المبلغ"),
                              c("变动后余额", "Balance after", "الرصيد بعد"),
                              c("操作", "Action", "الإجراء"),
                            ]
                        ).map((label) => (
                          <th key={label}>{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {tab === "orders"
                        ? filteredOrders
                            .slice(start, start + 6)
                            .map((order) => (
                              <tr key={order.id}>
                                <td>
                                  <button
                                    className="bc-record-id"
                                    onClick={() => onRecharge(order.id)}
                                  >
                                    {order.id}
                                    <ArrowUpRight size={11} />
                                  </button>
                                  <small>{date(order.created_at)}</small>
                                </td>
                                <td>
                                  <span className="bc-method">
                                    <CreditCard size={15} />
                                    {c("银行卡", "Card", "بطاقة")}
                                  </span>
                                  <small className="bc-funding-source">
                                    {fundingSourceLabel(
                                      order.funding_source,
                                      c,
                                    )}
                                  </small>
                                </td>
                                <td className="bc-amount">
                                  <bdi>{formatMoney(order.amount_nano)}</bdi>
                                </td>
                                <td>
                                  <Status order={order} c={c} />
                                </td>
                                <td>
                                  <span className="bc-date">
                                    {order.paid_at ? date(order.paid_at) : "—"}
                                  </span>
                                </td>
                                <td>
                                  <button
                                    className="bc-text-button"
                                    onClick={() => onRecharge(order.id)}
                                  >
                                    {["pending", "processing"].includes(
                                      order.status,
                                    )
                                      ? c("继续支付", "Continue", "متابعة")
                                      : c("订单详情", "Details", "التفاصيل")}
                                    <ChevronRight size={13} />
                                  </button>
                                </td>
                              </tr>
                            ))
                        : filteredLedger.slice(start, start + 6).map((item) => (
                            <tr key={item.id}>
                              <td>
                                <span className="bc-date">
                                  {date(item.time)}
                                </span>
                                <small className="bc-code">{item.id}</small>
                              </td>
                              <td>
                                <span
                                  className={`bc-entry-type is-${item.type}`}
                                >
                                  {entryType(item.type, c)}
                                </span>
                                <small className="bc-funding-source">
                                  {fundingSourceLabel(item.funding_source, c)}
                                </small>
                              </td>
                              <td>
                                <span>{description(item)}</span>
                                {item.order_id && (
                                  <button
                                    className="bc-associated"
                                    onClick={() => onRecharge(item.order_id)}
                                  >
                                    {item.order_id}
                                    <ArrowUpRight size={11} />
                                  </button>
                                )}
                              </td>
                              <td
                                className={`bc-amount ${BigInt(item.amount_nano) > 0n ? "is-positive" : ""}`}
                              >
                                <bdi>
                                  {BigInt(item.amount_nano) > 0n ? "+" : ""}
                                  {formatMoney(
                                    item.amount_nano,
                                    item.type === "call_summary"
                                      ? "call"
                                      : "balance",
                                  )}
                                </bdi>
                              </td>
                              <td>
                                <bdi>
                                  {formatMoney(item.balance_after_nano)}
                                </bdi>
                              </td>
                              <td>
                                <button
                                  className="bc-text-button"
                                  onClick={() => setEntry(item)}
                                >
                                  {c("查看明细", "Details", "التفاصيل")}
                                  <ChevronRight size={13} />
                                </button>
                              </td>
                            </tr>
                          ))}
                    </tbody>
                  </table>
                </div>
                <div className="bc-pagination">
                  <span>
                    {c(
                      `显示 ${start + 1}–${Math.min(start + 6, count)} 条，共 ${count} 条`,
                      `${start + 1}–${Math.min(start + 6, count)} of ${count}`,
                      `${start + 1}–${Math.min(start + 6, count)} من ${count}`,
                    )}
                  </span>
                  <div>
                    <button
                      aria-label={c(
                        "上一页",
                        "Previous page",
                        "الصفحة السابقة",
                      )}
                      disabled={currentPage === 1}
                      onClick={() => setPage(currentPage - 1)}
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <span>
                      {currentPage} / {pages}
                    </span>
                    <button
                      aria-label={c("下一页", "Next page", "الصفحة التالية")}
                      disabled={currentPage === pages}
                      onClick={() => setPage(currentPage + 1)}
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </section>
      <p className="bc-history-note">
        {c(
          "API 资金流水记录预扣、退回与结算，逐笔调用详情见",
          "API transactions record reservations, releases and settlements. For individual calls, see ",
          "تسجّل حركات الواجهة الحجوزات والتحرير والتسويات. لتفاصيل المكالمات، راجع ",
        )}
        <Link to={foreignLedger ? "/console/requests" : "/console/usage/logs"}>
          {c("调用明细", "call logs", "سجل المكالمات")}
        </Link>
        {c("。", ".", ".")}
      </p>
      <Modal
        open={walletInfo}
        onOpenChange={setWalletInfo}
        className="bc-wallet-info-dialog"
        title={c(
          "精确金额与余额说明",
          "Exact amounts and balance information",
          "المبالغ الدقيقة ومعلومات الرصيد",
          "정확한 금액 및 잔액 안내",
        )}
        description={c(
          "金额单位为 USD（美元），以下保留纳美元精度。",
          "Amounts are in USD, shown to nanodollar precision.",
          "المبالغ بالدولار الأمريكي (USD)، مع عرض الدقة حتى النانودولار.",
          "금액은 USD(미국 달러)이며 나노달러 정밀도로 표시됩니다.",
        )}
      >
        <p>
          {c(
            "此余额用于 API 调用，预扣金额单独保留；模拟充值不会增加调用余额。",
            "This balance pays for API calls; reservations are held separately. Simulated top-ups do not add API funds.",
            "يدفع هذا الرصيد لتكاليف الواجهة؛ تُحجز المبالغ المعلقة بشكل منفصل. الشحن التجريبي لا يضيف رصيد الواجهة.",
            "이 잔액은 API 호출에 사용되며 사전 예약 금액은 별도로 보관됩니다. 모의 충전은 API 잔액을 늘리지 않습니다.",
          )}
        </p>
        <dl className="bc-wallet-exact">
          <div>
            <dt>
              {c(
                "API 可用余额",
                "Available API balance",
                "رصيد الواجهة المتاح",
                "API 사용 가능 잔액",
              )}
            </dt>
            <dd dir="ltr">
              {balanceKnown ? formatMoney(balance, "detail") : "—"}
            </dd>
          </div>
          {walletStatistics.map(([title, amount]) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd dir="ltr">
                {amount === undefined ? "—" : formatMoney(amount, "detail")}
              </dd>
            </div>
          ))}
        </dl>
      </Modal>
      <Modal
        size="default"
        open={guide !== null}
        onOpenChange={(open) => {
          if (!open) setGuide(null);
        }}
        title={
          guide === "transfer"
            ? c("付款与退款", "Payments & refunds", "الدفع والاسترداد")
            : c("充值与到账说明", "Top-ups & crediting", "الشحن وإضافة الرصيد")
        }
        description={c(
          "按当前平台的美元预付费规则说明。",
          "Based on the platform’s USD prepaid policy.",
          "وفق سياسة الرصيد المسبق بالدولار للمنصة.",
        )}
      >
        <div className="bc-guide">
          <p>
            {c(
              "预付费，按实际用量结算。真实 API 余额与模拟支付分别记录。",
              "Prepaid, billed on actual usage. API funds and simulated payments are recorded separately.",
              "دفع مسبق حسب الاستخدام الفعلي. رصيد الواجهة والدفع المحاكى منفصلان.",
            )}
          </p>
          <div className="bc-guide-lead">
            <ShieldCheck size={22} />
            <p>
              {c(
                "API 余额由后端账本记录；模拟支付余额单独保存，不能用于 API 调用。",
                "API funds are recorded in the server ledger. Simulated payment balances are separate and cannot pay for API calls.",
                "تُسجّل أموال الواجهة في دفتر الخادم. أرصدة الدفع التجريبية منفصلة ولا تدفع تكاليف الواجهة.",
              )}
            </p>
          </div>
          {(guide === "transfer"
            ? [
                [
                  c("线下付款", "Offline payments", "الدفع خارج المنصة"),
                  c(
                    "先与商务或财务确认收款主体、账户信息及金额，再完成汇款。财务核验实际到账后记入平台余额。",
                    "Confirm the receiving entity, banking details and amount with the finance or sales team before transferring. The balance is credited after finance verifies receipt.",
                    "أكد جهة الاستلام والتفاصيل المصرفية والمبلغ مع المالية أو المبيعات أولًا. يُضاف الرصيد بعد التحقق من وصول الحوالة.",
                  ),
                ],
                [
                  c(
                    "保留核验资料",
                    "Keep verification records",
                    "احتفظ بمستندات التحقق",
                  ),
                  c(
                    "保留汇款凭证、付款主体、金额与日期。当前演示不会创建真实汇款申请，也不提供收款账户。",
                    "Keep the transfer receipt, payer, amount and date. This demo does not submit a real transfer request or provide banking details.",
                    "احتفظ بإيصال التحويل والدافع والمبلغ والتاريخ. هذا العرض لا يرسل طلب تحويل حقيقيًا ولا يوفر حسابات مصرفية.",
                  ),
                ],
                [
                  c(
                    "退款由人工处理",
                    "Refunds are handled manually",
                    "تُعالج المبالغ المستردة يدويًا",
                  ),
                  c(
                    "联系客户支持核对付款订单和未使用余额；可退金额由财务核验，赠送额度不可退款。处理完成后可在资金流水查看扣回记录。",
                    "Contact support to review the payment order and unused balance. Finance determines the refundable amount; promotional credits are non-refundable. The resulting debit appears in transactions.",
                    "تواصل مع الدعم لمراجعة الطلب والرصيد غير المستخدم. تحدد المالية المبلغ القابل للاسترداد؛ الرصيد الممنوح غير قابل للاسترداد. يظهر الخصم في الحركات.",
                  ),
                ],
              ]
            : [
                [
                  c("金额与费用", "Amounts & fees", "المبالغ والرسوم"),
                  c(
                    "单笔 $10–$10,000，最多两位小数。平台不收额外手续费，支付渠道手续费由平台承担。",
                    "$10–$10,000 per top-up, with up to two decimal places. The platform absorbs payment processing fees.",
                    "من 10 إلى 10,000 دولار للعملية بخانتين عشريتين كحد أقصى. تتحمل المنصة رسوم معالجة الدفع.",
                  ),
                ],
                [
                  c("何时到账", "When funds are credited", "متى يُضاف الرصيد"),
                  c(
                    "完成支付后，等待渠道确认。返回平台或关闭支付窗口都不会直接增加余额；可在充值记录查看进度。",
                    "After payment, wait for provider confirmation. Returning to the platform or closing the window does not itself credit your balance. Check top-up history for progress.",
                    "بعد الدفع انتظر تأكيد المزود. العودة إلى المنصة أو إغلاق النافذة لا يضيف الرصيد تلقائيًا. راجع السجل لمعرفة التقدم.",
                  ),
                ],
                [
                  c("订单有效期", "Order validity", "صلاحية الطلب"),
                  c(
                    "订单有效期为 30 分钟，超时未支付会过期。若支付确认晚到，核实成功后仍会入账，无需重复付款。",
                    "Orders are valid for 30 minutes. Unpaid orders expire. A successful payment confirmed late will still be credited; do not pay twice.",
                    "الطلب صالح لمدة 30 دقيقة ثم ينتهي إن لم يُدفع. يُضاف الدفع الناجح المتأخر تأكيده؛ لا تدفع مرتين.",
                  ),
                ],
                [
                  c("收据与账单", "Receipts & records", "الإيصالات والسجلات"),
                  c(
                    "收据由支付渠道发送；平台提供订单详情与资金流水。首发版本不提供在线税务发票。",
                    "Receipts are sent by the payment provider. The platform supplies order details and transactions. Online tax invoices are not available in the initial release.",
                    "يرسل مزود الدفع الإيصال. توفر المنصة تفاصيل الطلب والحركات. الفواتير الضريبية عبر الإنترنت غير متاحة في الإصدار الأول.",
                  ),
                ],
              ]
          ).map(([title, body], index) => (
            <section key={title}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <div>
                <h3>{title}</h3>
                <p>{body}</p>
              </div>
            </section>
          ))}
          {guide === "help" && (
            <Button variant="ghost" onClick={() => setGuide("transfer")}>
              {c(
                "线下付款与退款说明",
                "Offline payments & refunds",
                "الدفع خارج المنصة والاسترداد",
              )}
              <ArrowRight size={14} />
            </Button>
          )}
        </div>
      </Modal>
      <Drawer
        open={entry !== null}
        onOpenChange={(open) => {
          if (!open) setEntry(null);
        }}
        title={c("资金流水明细", "Transaction details", "تفاصيل الحركة")}
        description={entry ? entryType(entry.type, c) : ""}
      >
        {entry && (
          <div className="bc-entry-detail">
            <div
              className={`bc-entry-value ${BigInt(entry.amount_nano) > 0n ? "is-positive" : ""}`}
            >
              <small>
                {c("变动金额", "Transaction amount", "مبلغ الحركة")}
              </small>
              <strong dir="ltr" tabIndex={0}>
                {BigInt(entry.amount_nano) > 0n ? "+" : ""}
                {formatMoney(entry.amount_nano, "detail")}
              </strong>
              <span>
                {c(
                  "USD（美元） · 完整记账精度",
                  "USD · Full accounting precision",
                  "USD (دولار) · الدقة المحاسبية الكاملة",
                )}
              </span>
            </div>
            <dl>
              {[
                [c("流水编号", "Transaction ID", "رقم الحركة"), entry.id],
                [c("发生时间", "Time", "الوقت"), date(entry.time)],
                [
                  c("变动后余额", "Balance after", "الرصيد بعد"),
                  formatMoney(entry.balance_after_nano, "detail"),
                ],
                [c("说明", "Description", "الوصف"), description(entry)],
                [
                  c("资金来源", "Funding source", "مصدر الأموال"),
                  fundingSourceLabel(entry.funding_source, c),
                ],
                [
                  c("API 配额兑换", "API quota conversion", "تحويل رصيد API"),
                  c("当前不可兑换", "Currently unavailable", "غير متاح حاليًا"),
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {entry.trace_id && (
              <Button asChild>
                <Link
                  to={`/console/requests?trace=${encodeURIComponent(entry.trace_id)}`}
                >
                  {c(
                    "查看关联调用",
                    "View related request",
                    "عرض الطلب المرتبط",
                  )}
                  <ArrowRight size={14} />
                </Link>
              </Button>
            )}
            {entry.order_id && (
              <Button
                onClick={() => {
                  const id = entry.order_id;
                  setEntry(null);
                  onRecharge(id);
                }}
              >
                <ReceiptText size={15} />
                {c(
                  "查看关联充值订单",
                  "View related top-up",
                  "عرض طلب الشحن المرتبط",
                )}
                <ArrowRight size={14} />
              </Button>
            )}
            <Button
              onClick={() =>
                copyText(
                  entry.id,
                  c("编号已复制", "ID copied", "تم نسخ الرقم"),
                  c("复制失败", "Copy failed", "فشل النسخ"),
                )
              }
            >
              <Copy size={14} />
              {c("复制流水编号", "Copy transaction ID", "نسخ رقم الحركة")}
            </Button>
            <p>
              {c(
                "此明细用于账户核对，不是支付收据或税务发票。",
                "This record is for reconciliation, not a payment receipt or tax invoice.",
                "هذا السجل للمطابقة وليس إيصال دفع أو فاتورة ضريبية.",
              )}
            </p>
          </div>
        )}
      </Drawer>
    </div>
  );
}
