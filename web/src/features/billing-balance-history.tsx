import { useId, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Gift } from "lucide-react";
import { usePreferences } from "../lib/preferences";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiGet } from "../lib/api/http";
import { assertTokenSession } from "../lib/api/tokens";
import { type SpendableWallet } from "../lib/api/money-wallet";
import { useSessionQueryIdentity } from "../lib/system-access";
import {
  validateBillingOverview,
  type BillingOverview,
} from "../lib/billing-overview";
import { formatMoney } from "../lib/money";
import { Button } from "../components/ui/button";

export function useBillingOverview(wallet?: SpendableWallet) {
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: [
      "billing-overview",
      identity,
      wallet?.revision,
      Math.floor(Date.now() / 86400000),
    ],
    enabled: identity[1] !== null,
    retry: false,
    staleTime: 60000,
    queryFn: async ({ signal }) => {
      assertTokenSession(identity);
      const result = validateBillingOverview(
        await apiGet<BillingOverview>("/api/wallet/v2/overview", signal),
        identity[1]!,
      );
      assertTokenSession(identity);
      return result;
    },
  });
}

function balanceTicks(series: BillingOverview["series"]) {
  // The API validates nonnegative balances. Keep sub-cent values in nano-USD
  // until the final conversion to chart coordinates.
  let max = 0n;
  for (const point of series) {
    if (point.exact !== null) {
      const amount = BigInt(point.exact);
      if (amount > max) max = amount;
    }
  }
  if (!max) max = 1_000_000_000n;
  const unit = 10n ** BigInt(max.toString().length - 1);
  const upper = [unit, 2n * unit, 5n * unit, 10n * unit].find((n) => n >= max)!;
  const step = (upper + 3n) / 4n;
  return Array.from({ length: 5 }, (_, i) => Number(BigInt(i) * step) / 1e9);
}

const currencyAxis = (notation: "compact" | "scientific") =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation,
    maximumSignificantDigits: 2,
  });
const compactAxis = currencyAxis("compact");
const smallAxis = currencyAxis("scientific");

export function BillingBalanceHistory({
  query,
  text,
}: {
  query: ReturnType<typeof useBillingOverview>;
  text: (zh: string, en: string, ar: string) => string;
}) {
  const data = query.isError ? null : query.data;
  const rtl = usePreferences((s) => s.language === "ar");
  const [narrow, setNarrow] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const series = data?.series ?? [];
  const ticks = balanceTicks(series);
  const every = Math.ceil(series.length / (narrow ? 4 : 10));
  const dates = series
    .filter((_, i) => i % every === 0)
    .map((point) => point.date);
  const unknown = query.isLoading
    ? text("加载中…", "Loading…", "جارٍ التحميل…")
    : query.isError
      ? text(
          "暂时无法读取资金历史，请重试",
          "Funding history is unavailable. Please retry.",
          "سجل الأموال غير متاح. يرجى المحاولة مجددًا.",
        )
      : text("历史尚未确认", "History unconfirmed", "السجل غير مؤكد");
  const value = (amount?: string) =>
    amount === undefined ? "—" : formatMoney(amount, "total");
  return (
    <div className="bc-history-overview">
      <section className="bc-trend-card">
        <div className="bc-trend-heading">
          <h2>{text("余额走势", "Balance history", "سجل الرصيد")}</h2>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={() => setExpanded(!expanded)}
          >
            {text("查看每日余额", "View daily balances", "عرض الأرصدة اليومية")}
          </button>
        </div>
        <p>
          {text(
            "近 30 天日终余额 · UTC，含今日至今",
            "Daily available API balance over 30 days · UTC; today so far",
            "رصيد الواجهة المتاح يوميًا خلال 30 يومًا · UTC؛ اليوم حتى الآن",
          )}
        </p>
        <div
          className="bc-balance-chart"
          role="img"
          aria-label={text("余额走势", "Balance history", "سجل الرصيد")}
        >
          <ResponsiveContainer
            width="100%"
            height={224}
            onResize={(width) => setNarrow(width < 450)}
          >
            <AreaChart
              data={series}
              margin={{ top: 12, right: 14, bottom: 0, left: 14 }}
            >
              <CartesianGrid
                vertical={false}
                stroke="var(--border)"
                strokeDasharray="2 3"
              />
              <XAxis
                dataKey="date"
                tickFormatter={(v) => v.slice(5).replace("-", "/")}
                ticks={dates}
                reversed={rtl}
                interval={0}
                height={28}
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                width={52}
                orientation={rtl ? "right" : "left"}
                domain={[0, ticks[4]]}
                ticks={ticks}
                tickFormatter={(v) =>
                  (v > 0 && v < 0.001 ? smallAxis : compactAxis).format(v)
                }
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                content={({ active, payload }) =>
                  active &&
                  payload?.[0]?.payload.exact !== null &&
                  payload?.[0] ? (
                    <div className="bc-chart-tooltip">
                      {payload[0].payload.date} UTC
                      <strong>
                        {formatMoney(payload[0].payload.exact, "detail")}
                      </strong>
                    </div>
                  ) : null
                }
              />
              <Area
                type="linear"
                dataKey="value"
                stroke="var(--brand)"
                fill="var(--brand-soft)"
                strokeWidth={2}
                connectNulls={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
          {!data && <div className="bc-chart-empty">{unknown}</div>}
        </div>
        <div id={detailsId} className="bc-chart-data" hidden={!expanded}>
          {data?.series.map((point) => (
            <p key={point.date}>
              {point.date} UTC ·{" "}
              {point.exact === null
                ? text("未知", "Unknown", "غير معروف")
                : formatMoney(point.exact, "detail")}
            </p>
          ))}
        </div>
      </section>
      <section className="bc-month-funds">
        <h2>{text("本月资金", "Funds this month", "أموال هذا الشهر")}</h2>
        <p>{data?.month ?? "—"} · UTC</p>
        <dl>
          {[
            [
              text("实际入账", "Actual credits", "الإيداعات الفعلية"),
              value(data?.credits),
              data
                ? text(
                    `${data.creditCount} 笔`,
                    `${data.creditCount} entries`,
                    `${data.creditCount} قيود`,
                  )
                : unknown,
            ],
            [
              text("调用结算", "Usage settlement", "تسوية الاستخدام"),
              value(data?.spent),
              text(
                "按实际结算入账时间",
                "By settlement posting time",
                "حسب وقت قيد التسوية",
              ),
            ],
            [
              text("调整扣减", "Funding debits", "خصومات التمويل"),
              value(data?.debits),
              text(
                "不含预扣与释放",
                "Excludes holds and releases",
                "باستثناء الحجز والتحرير",
              ),
            ],
          ].map(([title, amount, note], index) => (
            <div key={title}>
              <span
                className="bc-fund-icon"
                data-tone={index}
                aria-hidden="true"
              >
                {index === 0 ? (
                  <ArrowDownLeft size={16} />
                ) : index === 1 ? (
                  <ArrowUpRight size={16} />
                ) : (
                  <Gift size={16} />
                )}
              </span>
              <dt>
                {title}
                <small>{note}</small>
              </dt>
              <dd dir="ltr">{amount}</dd>
            </div>
          ))}
        </dl>
        <p>
          {text(
            "仅统计 API 账本，模拟充值另列。",
            "Actual API ledger funds only; simulated top-ups are listed separately.",
            "أموال دفتر الواجهة الفعلية فقط؛ تُعرض طلبات الشحن المحاكاة منفصلة.",
          )}
        </p>
        {!data && !query.isPending && (
          <Button size="small" onClick={() => void query.refetch()}>
            {text("重试读取", "Retry history", "إعادة تحميل السجل")}
          </Button>
        )}
      </section>
    </div>
  );
}
