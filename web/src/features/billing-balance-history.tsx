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

export function BillingBalanceHistory({
  query,
  text,
}: {
  query: ReturnType<typeof useBillingOverview>;
  text: (zh: string, en: string, ar: string) => string;
}) {
  const data = query.isError ? null : query.data;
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
        <h2>{text("余额走势", "Balance history", "سجل الرصيد")}</h2>
        <p>
          {text(
            "近 30 天每日日终 API 可用余额 · UTC；今日截至当前",
            "Daily available API balance over 30 days · UTC; today so far",
            "رصيد الواجهة المتاح يوميًا خلال 30 يومًا · UTC؛ اليوم حتى الآن",
          )}
        </p>
        <div
          className="bc-balance-chart"
          role="img"
          aria-label={text("余额走势", "Balance history", "سجل الرصيد")}
        >
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart
              data={data?.series ?? []}
              margin={{ top: 12, right: 12, bottom: 0, left: 0 }}
            >
              <CartesianGrid
                vertical={false}
                stroke="var(--border)"
                strokeDasharray="2 3"
              />
              <XAxis
                dataKey="date"
                tickFormatter={(v) => v.slice(5)}
                minTickGap={40}
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                width={60}
                tickFormatter={(v) =>
                  `$${Number(v).toLocaleString(undefined, { notation: "compact" })}`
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
                type="stepAfter"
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
        <details className="bc-chart-data">
          <summary>
            {text("查看每日余额", "View daily balances", "عرض الأرصدة اليومية")}
          </summary>
          {data?.series.map((point) => (
            <p key={point.date}>
              {point.date} UTC ·{" "}
              {point.exact === null
                ? text("未知", "Unknown", "غير معروف")
                : formatMoney(point.exact, "detail")}
            </p>
          ))}
        </details>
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
          ].map(([title, amount, note]) => (
            <div key={title}>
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
            "仅 API 账本实际资金；模拟充值订单单独展示。",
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
