import { useEffect, useRef, useState } from "react";
import { useOwnedTokenUsage } from "../lib/api/token-usage";
import { keyRecentUsage, recentUsageHeights } from "../lib/key-recent-usage";
import { formatMoney } from "../lib/money";

type Text = (zh: string, en: string, ar: string) => string;

export default function KeyRecentUsage({
  id,
  metric,
  text,
  onDetails,
}: {
  id: string;
  metric: "requests" | "spend";
  text: Text;
  onDetails: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { rootMargin: "100px" },
    );
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  const usage = useOwnedTokenUsage(Number(id), 1, 1, inView);
  // A failed refresh must not present a previous response as current spending.
  const summary = usage.isError
    ? undefined
    : usage.data && keyRecentUsage(usage.data);
  const heights =
    summary &&
    recentUsageHeights(
      summary.days.map((day) =>
        metric === "spend" ? day.nano : BigInt(day.requests),
      ),
    );
  const amount = (nano: string) =>
    formatMoney(
      nano,
      BigInt(nano) > 0n && BigInt(nano) < 100_000n ? "call" : "total",
    ).replace(/(\.\d{2}.*?)0+$/, "$1");
  return (
    <div
      ref={root}
      className="key-recent-usage"
      data-key-recent-state={
        summary ? "ready" : usage.isError ? "error" : "loading"
      }
    >
      {summary ? (
        <button
          type="button"
          className="key-recent-open"
          data-key-action="usage"
          onClick={onDetails}
          aria-label={`${text("近7天消费", "7-day spending", "إنفاق 7 أيام")}: ${amount(summary.totalNano)}. ${text("近7天调用次数", "7-day requests", "طلبات 7 أيام")}: ${summary.totalRequests}. ${text("查看用量", "View usage", "عرض الاستخدام")}`}
        >
          <span className="key-recent-bars" dir="ltr" aria-hidden="true">
            {summary.days.map((day, index) => (
              <span
                key={day.date}
                className={heights![index] === 0 ? "is-empty" : undefined}
                style={{ height: `${heights![index]}%` }}
                title={`${day.date}: ${metric === "spend" ? amount(day.nano.toString()) : day.requests}`}
              />
            ))}
          </span>
          <bdi dir="ltr">{amount(summary.totalNano)}</bdi>
        </button>
      ) : usage.isError ? (
        <button
          type="button"
          className="key-recent-retry"
          onClick={() => void usage.refetch()}
        >
          {text("加载失败，重试", "Failed · Retry", "تعذّر التحميل · إعادة")}
        </button>
      ) : (
        <span
          className="key-recent-placeholder"
          aria-label={text(
            "用量加载中",
            "Loading usage",
            "جارٍ تحميل الاستخدام",
          )}
        >
          —
        </span>
      )}
    </div>
  );
}
