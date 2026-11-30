import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { apiGet } from "../lib/api/http";
import { useSessionQueryIdentity } from "../lib/system-access";
import { formatMoney } from "../lib/money";
import { Button } from "../components/ui/button";
import "./usage-report.css";

type Row = {
  value: string;
  requests: number;
  success: number;
  failed: number;
  cancelled: number;
  input_tokens: string;
  output_tokens: string;
  amount_nano: string;
  unfunded_nano: string;
};
type Report = {
  from: number;
  until: number;
  timezone: string;
  time_basis: string;
  dimension: string;
  rows: Row[];
  total: Row;
};
function readReport(data: Report): Report {
  if (
    !data ||
    !Array.isArray(data.rows) ||
    data.timezone !== "UTC" ||
    data.time_basis !== "created_at" ||
    ![data.total, ...data.rows].every(
      (row) =>
        row &&
        [row.amount_nano, row.unfunded_nano].every(
          (value) => typeof value === "string" && /^-?\d{1,64}$/.test(value),
        ) &&
        [row.input_tokens, row.output_tokens].every(
          (value) => typeof value === "string" && /^\d{1,64}$/.test(value),
        ) &&
        [row.requests, row.success, row.failed, row.cancelled].every(
          (value) => Number.isSafeInteger(value) && value >= 0,
        ),
    )
  )
    throw Error("Invalid usage report");
  return data;
}

export default function UsageReport() {
  const { i18n } = useTranslation();
  const text = (zh: string, en: string, ar: string) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const identity = useSessionQueryIdentity();
  const [params, setParams] = useSearchParams();
  const [today] = useState(() => Math.floor(Date.now() / 86400000) * 86400);
  const from = Number(params.get("from") ?? today - 6 * 86400),
    until = Number(params.get("until") ?? today + 86400);
  const dimension = params.get("dimension") || "day";
  const [unit, setUnit] = useState("requests");
  const valid =
    Number.isSafeInteger(from) &&
    Number.isSafeInteger(until) &&
    from >= 0 &&
    until > from &&
    until - from <= 31 * 86400 &&
    until <= 253402300799;
  const search = new URLSearchParams({
    from: String(from),
    until: String(until),
    dimension,
  });
  const filters = [
    ["model", text("模型", "Model", "النموذج")],
    ["token_id", text("密钥标识", "Key ID", "معرّف المفتاح")],
    ["group", text("分组", "Group", "المجموعة")],
    ["vendor", text("厂商", "Vendor", "المزوّد")],
    ["call_type", text("调用类型", "Call type", "نوع الاستدعاء")],
    ["request_mode", text("流式模式", "Request mode", "نمط الطلب")],
  ];
  for (const key of [
    "model",
    "token_id",
    "group",
    "vendor",
    "call_type",
    "request_mode",
    "status",
    "query",
  ])
    if (params.get(key)) search.set(key, params.get(key)!);
  const query = useQuery({
    queryKey: ["usage-report", identity, search.toString()],
    enabled: identity[1] !== null && valid,
    retry: false,
    queryFn: async ({ signal }) =>
      readReport(
        await apiGet<Report>(`/api/user/usage-report?${search}`, signal),
      ),
  });
  const data = query.isError ? undefined : query.data;
  const change = (key: string, value: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("from", String(from));
      next.set("until", String(until));
      next.delete("page");
      value ? next.set(key, value) : next.delete(key);
      return next;
    });
  const dimensions = [
    ["hour", text("小时", "Hour", "ساعة")],
    ["day", text("日期", "Day", "اليوم")],
    ...filters.filter(([key]) => key !== "token_id"),
    ["token", text("密钥", "Key", "المفتاح")],
  ];
  const unitLabel =
    unit === "requests"
      ? text("请求数", "Requests", "الطلبات")
      : unit === "amount_nano"
        ? "USD"
        : text("词元", "Tokens", "الرموز");
  const value = (row: Row) =>
    unit === "amount_nano"
      ? Number(row.amount_nano) / 1e9
      : unit === "input_tokens"
        ? Number(row.input_tokens)
        : unit === "output_tokens"
          ? Number(row.output_tokens)
          : row.requests;
  const largest = Math.max(1, ...(data?.rows ?? []).map(value));
  const details = new URLSearchParams(search);
  details.set("scope", "mine");
  details.set("range", "all");
  const date = (timestamp: number) =>
    Number.isFinite(timestamp) && timestamp >= 0 && timestamp < 253402300800
      ? new Date(timestamp * 1000).toISOString().slice(0, 10)
      : "";
  return (
    <section className="usage-report">
      <h1>{text("用量报表", "Usage reports", "تقارير الاستخدام")}</h1>
      <p>
        {text(
          "按 UTC 完成时间统计，开始包含、结束不包含，最长 31 天。统计所有匹配记录；历史分组或厂商缺失时显示未知。金额为实际扣费，未收取金额单列。",
          "Uses completion time in UTC, start inclusive and end exclusive, up to 31 days. Includes all matching records. Missing historical dimensions remain unknown. Charges and unfunded amounts are separate.",
          "حسب وقت الاكتمال بتوقيت UTC، البداية مشمولة والنهاية غير مشمولة، حتى 31 يومًا. يشمل جميع السجلات المطابقة وتظل الأبعاد التاريخية المفقودة غير معروفة. الرسوم والمبالغ غير المحصلة منفصلة.",
        )}
      </p>
      <div className="usage-report-filters">
        <label>
          {text("开始日期（UTC）", "Start date (UTC)", "تاريخ البداية (UTC)")}
          <input
            type="date"
            value={date(from)}
            onChange={(e) =>
              change(
                "from",
                String(Date.parse(e.target.value + "T00:00:00Z") / 1000),
              )
            }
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
            value={date(until)}
            onChange={(e) =>
              change(
                "until",
                String(Date.parse(e.target.value + "T00:00:00Z") / 1000),
              )
            }
          />
        </label>
        <label>
          {text("统计维度", "Dimension", "البعد")}
          <select
            data-usage-dimension
            value={dimension}
            onChange={(e) => change("dimension", e.target.value)}
          >
            {dimensions.map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {text("图表单位", "Chart unit", "وحدة الرسم")}
          <select
            data-usage-unit
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          >
            {[
              ["requests", text("请求数", "Requests", "الطلبات")],
              [
                "input_tokens",
                text("输入词元", "Input tokens", "رموز الإدخال"),
              ],
              [
                "output_tokens",
                text("输出词元", "Output tokens", "رموز الإخراج"),
              ],
              ["amount_nano", "USD"],
            ].map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {filters.map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              data-usage-filter={key}
              value={params.get(key) ?? ""}
              onChange={(e) => change(key, e.target.value)}
              placeholder={text("全部", "All", "الكل")}
            />
          </label>
        ))}
      </div>
      {valid && (
        <p className="usage-exact-window">
          UTC · {new Date(from * 1000).toISOString()} →{" "}
          {new Date(until * 1000).toISOString()} (
          {text("结束不包含", "end exclusive", "النهاية غير مشمولة")})
        </p>
      )}
      {!valid && (
        <p role="alert">
          {text(
            "请选择有效的日期范围，最长 31 天。",
            "Choose a valid range of at most 31 days.",
            "اختر نطاقًا صالحًا لا يتجاوز 31 يومًا.",
          )}
        </p>
      )}
      {query.isLoading && valid && (
        <p role="status">{text("正在读取…", "Loading…", "جارٍ التحميل…")}</p>
      )}
      {query.isError && (
        <p role="alert">
          {text(
            "报表读取失败，请检查筛选或重试。",
            "Report unavailable. Check filters or retry.",
            "التقرير غير متاح. تحقق من المرشحات أو أعد المحاولة.",
          )}{" "}
          <Button onClick={() => void query.refetch()}>
            {text("重试", "Retry", "إعادة المحاولة")}
          </Button>
        </p>
      )}
      {valid && data && (
        <>
          <div className="usage-report-summary">
            <strong>
              {data.total.requests} {text("次请求", "requests", "طلب")}
            </strong>
            <strong>{formatMoney(data.total.amount_nano, "detail")}</strong>
            <span>
              {text("未收取", "Unfunded", "غير محصل")}:{" "}
              {formatMoney(data.total.unfunded_nano, "detail")}
            </span>
          </div>
          <div className="usage-report-actions">
            <Button asChild>
              <Link to={`/console/usage/logs?${details}`}>
                {text(
                  "查看相同筛选明细",
                  "View matching requests",
                  "عرض الطلبات المطابقة",
                )}
              </Link>
            </Button>
            <Button asChild>
              <a href={`/api/user/usage-report?${search}&format=csv`} download>
                {text("导出当前汇总", "Export this report", "تصدير التقرير")}
              </a>
            </Button>
            <Button asChild>
              <a
                href={`/api/user/usage-report?${search}&format=requests_csv`}
                download
              >
                {text(
                  "导出匹配明细",
                  "Export matching requests",
                  "تصدير الطلبات المطابقة",
                )}
              </a>
            </Button>
          </div>
          <div
            className="usage-report-table"
            tabIndex={0}
            role="region"
            aria-label={text("用量明细", "Usage breakdown", "تفاصيل الاستخدام")}
          >
            <table>
              <thead>
                <tr>
                  {[
                    text("维度值", "Value", "القيمة"),
                    unitLabel,
                    text("请求数", "Requests", "الطلبات"),
                    text(
                      "输入 / 输出词元",
                      "Input / output tokens",
                      "رموز الإدخال / الإخراج",
                    ),
                    "USD",
                    text("失败 / 取消", "Failed / cancelled", "فشل / إلغاء"),
                  ].map((label, index) => (
                    <th key={index}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.value}>
                    <td>{row.value || text("未知", "Unknown", "غير معروف")}</td>
                    <td>
                      <progress
                        max={100}
                        value={Math.max(0, (value(row) / largest) * 100)}
                        aria-label={row.value || "Unknown"}
                      />
                      <span>
                        {unit === "amount_nano"
                          ? formatMoney(row.amount_nano, "detail")
                          : unit === "input_tokens"
                            ? row.input_tokens
                            : unit === "output_tokens"
                              ? row.output_tokens
                              : row.requests}
                      </span>
                    </td>
                    <td>{row.requests}</td>
                    <td>
                      {row.input_tokens} / {row.output_tokens}
                    </td>
                    <td>{formatMoney(row.amount_nano, "detail")}</td>
                    <td>
                      {row.failed} / {row.cancelled}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.rows.length && (
            <p>
              {text(
                "该范围没有调用记录。",
                "No requests in this range.",
                "لا توجد طلبات في هذا النطاق.",
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}
