import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { apiGet } from "../lib/api/http";
import { useSessionQueryIdentity } from "../lib/system-access";
import { formatMoney } from "../lib/money";
import { Button } from "../components/ui/button";
import "./usage-report.css";

type Report = {
  active_accounts: number;
  new_accounts: number;
  consuming_accounts: number;
  verified_paying_accounts: number | null;
  collected_nano: string;
  rankings: { user_id: number; username: string; amount_nano: string }[];
};

export function BusinessReport() {
  const { i18n } = useTranslation();
  const text = (zh: string, en: string, ar: string) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const identity = useSessionQueryIdentity();
  const [until, setUntil] = useState(() =>
    new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  );
  const [from, setFrom] = useState(() =>
    new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10),
  );
  const start = Date.parse(from + "T00:00:00Z") / 1000,
    end = Date.parse(until + "T00:00:00Z") / 1000;
  const valid =
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    end > start &&
    end - start <= 31 * 86400;
  const query = useQuery({
    queryKey: ["business-report", identity, start, end],
    enabled: identity[1] !== null && valid,
    retry: false,
    queryFn: ({ signal }) =>
      apiGet<Report>(`/api/business-report?from=${start}&until=${end}`, signal),
  });
  const data = query.isError || !valid ? undefined : query.data;
  return (
    <section className="usage-report business-report">
      <h2>{text("账号经营统计", "Account activity", "نشاط الحسابات")}</h2>
      <p>
        {text(
          "按 UTC 完成时间统计请求；活跃为有记录请求的账号，消费为实际扣费大于零的账号。新增按注册时间。排名为本窗口消费前 20 名。",
          "Requests use UTC completion time. Active accounts have recorded requests; consuming accounts have positive charges. New accounts use registration time. Ranking shows the top 20 consumers in this window.",
          "تعتمد الطلبات على وقت الاكتمال UTC. النشط لديه طلب مسجل والمستهلك لديه رسوم موجبة. الحسابات الجديدة حسب وقت التسجيل. الترتيب لأعلى 20 مستهلكًا في النطاق.",
        )}
      </p>
      <div className="usage-report-filters">
        <label>
          {text("开始日期（UTC）", "Start date (UTC)", "تاريخ البداية (UTC)")}
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          {text(
            "结束日期（不含，UTC）",
            "End date (exclusive, UTC)",
            "تاريخ النهاية (غير مشمول، UTC)",
          )}
          <input
            type="date"
            value={until}
            onChange={(e) => setUntil(e.target.value)}
          />
        </label>
        <Button
          disabled={!valid || query.isFetching}
          onClick={() => void query.refetch()}
        >
          {text("刷新", "Refresh", "تحديث")}
        </Button>
      </div>
      {!valid && (
        <p role="alert">
          {text(
            "请选择不超过 31 天的有效范围。",
            "Choose a valid range of at most 31 days.",
            "اختر نطاقًا صالحًا لا يتجاوز 31 يومًا.",
          )}
        </p>
      )}
      {query.isLoading && (
        <p role="status">{text("正在读取…", "Loading…", "جارٍ التحميل…")}</p>
      )}
      {query.isError && (
        <p role="alert">
          {text(
            "经营统计暂不可用。",
            "Account activity is unavailable.",
            "إحصاءات النشاط غير متاحة.",
          )}
        </p>
      )}
      <div className="usage-report-summary">
        <span>
          {text("活跃账号", "Active accounts", "الحسابات النشطة")}:{" "}
          <strong>{data?.active_accounts ?? "—"}</strong>
        </span>
        <span>
          {text("新增账号", "New accounts", "الحسابات الجديدة")}:{" "}
          <strong>{data?.new_accounts ?? "—"}</strong>
        </span>
        <span>
          {text("消费账号", "Consuming accounts", "الحسابات المستهلكة")}:{" "}
          <strong>{data?.consuming_accounts ?? "—"}</strong>
        </span>
        <span>
          {text(
            "真实付费账号",
            "Verified paying accounts",
            "الحسابات الدافعة الموثقة",
          )}
          : <strong>{data?.verified_paying_accounts ?? "—"}</strong>
        </span>
        <span>
          {text("实际扣费", "Collected charges", "الرسوم المحصلة")}:{" "}
          <strong>
            {data ? formatMoney(data.collected_nano, "detail") : "—"}
          </strong>
        </span>
      </div>
      <p>
        {text(
          "当前支付流程为模拟流程，无法确认真实付费账号人数。",
          "The current payment workflow is simulated; verified paying account counts are unavailable.",
          "مسار الدفع الحالي محاكاة؛ عدد الحسابات الدافعة الموثقة غير متاح.",
        )}
      </p>
      {data && (
        <div
          className="usage-report-table"
          tabIndex={0}
          role="region"
          aria-label={text(
            "消费排名",
            "Consumption ranking",
            "ترتيب الاستهلاك",
          )}
        >
          <table>
            <thead>
              <tr>
                <th>{text("账号", "Account", "الحساب")}</th>
                <th>USD</th>
              </tr>
            </thead>
            <tbody>
              {data.rankings.map((row) => (
                <tr key={row.user_id}>
                  <td>
                    {row.username || "—"} (#{row.user_id})
                  </td>
                  <td>{formatMoney(row.amount_nano, "detail")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.rankings.length && (
            <p>
              {text(
                "该窗口没有实际扣费。",
                "No collected charges in this window.",
                "لا توجد رسوم محصلة في هذا النطاق.",
              )}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
