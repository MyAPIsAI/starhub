import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, BookOpen, ChevronRight, Download } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "../components/ui/button";
import {
  qualityLogURL,
  qualityRowState,
  type QualityReportData,
  type QualityRow,
  type QualityState,
} from "../lib/quality-report";
import { qualitySeconds } from "../lib/quality-unit";
import { successPercent } from "../lib/service-level";
import { useSettingsText } from "./settings-text";
import "./quality-unit-page.css";

const date = (timestamp: number) =>
  new Date(timestamp * 1000).toISOString().slice(0, 10);

export function QualityUnitPage({
  row,
  report,
  onGuide,
  onExport,
  exporting,
}: {
  row: QualityRow;
  report: QualityReportData;
  onGuide: () => void;
  onExport: () => void;
  exporting: boolean;
}) {
  const { text } = useSettingsText();
  const [metric, setMetric] = useState<"rate" | "short">("rate");
  const unknown = text("未知", "Unknown", "غير معروف");
  const labels: Record<QualityState, string> = {
    pass: text(
      "达到已发布目标",
      "Meets published targets",
      "يحقق الأهداف المنشورة",
    ),
    below: text("低于当前目标", "Below current target", "أقل من الهدف الحالي"),
    insufficient: text("样本不足", "Insufficient samples", "عينات غير كافية"),
    unconfigured: text(
      "无公开目标",
      "No published target",
      "لا يوجد هدف منشور",
    ),
  };
  const state = qualityRowState(row);
  const detail = row.detail;
  const buckets = detail?.buckets ?? row.buckets;
  const bucketInfo: Record<string, [string, string]> = {
    "0-2000": [text("短输入", "Short input", "إدخال قصير"), "≤ 2,000"],
    "2001-32000": [
      text("中输入", "Medium input", "إدخال متوسط"),
      "2,001 – 32,000",
    ],
    "32001+": [text("长输入", "Long input", "إدخال طويل"), "> 32,000"],
    "0-1024": [text("短输入", "Short input", "إدخال قصير"), "≤ 1,024"],
    "1025-8192": [
      text("中输入", "Medium input", "إدخال متوسط"),
      "1,025 – 8,192",
    ],
    "8193-32768": [
      text("长输入", "Long input", "إدخال طويل"),
      "8,193 – 32,768",
    ],
    "32769+": [
      text("超长输入", "Extended input", "إدخال طويل جدًا"),
      "> 32,768",
    ],
    unknown: [
      text("输入长度未知", "Unknown input length", "طول إدخال مجهول"),
      unknown,
    ],
  };
  const days = Array.from(
    {
      length: Math.ceil(report.until / 86400) - Math.floor(report.from / 86400),
    },
    (_, index) => {
      const key = date(Math.floor(report.from / 86400) * 86400 + index * 86400);
      const day = detail?.days.find((day) => day.date === key);
      return {
        date: key,
        rate: day?.requests ? (day.success / day.requests) * 100 : null,
        short: day?.short_p95_ms == null ? null : day.short_p95_ms / 1000,
        requests: day?.requests ?? 0,
      };
    },
  );
  const hasMetric = detail && days.some((day) => day[metric] !== null);
  const successTarget = row.target?.targets?.success_rate_ppm;
  const noTarget = text(
    "无公开目标",
    "No published target",
    "لا يوجد هدف منشور",
  );
  const rate = row.requests
    ? `${((row.success / row.requests) * 100).toFixed(2)}%`
    : "—";
  const metricLabel =
    metric === "rate"
      ? text("成功率", "Success rate", "معدل النجاح")
      : text(
          "短输入 P95（秒）",
          "Short-input P95 (s)",
          "P95 للإدخال القصير (ث)",
        );
  return (
    <div className="qr-unit-detail">
      <Link className="qr-back" to="/console/quality">
        <ArrowLeft size={14} />
        {text("服务质量", "Service quality", "جودة الخدمة")}
      </Link>
      <header className="qr-unit-header">
        <div className="qr-unit-identity">
          <span className="qr-model-avatar" aria-hidden="true">
            {(row.model || "?").slice(0, 1).toUpperCase()}
          </span>
          <div>
            <div className="qr-unit-title">
              <h1>{row.model || unknown}</h1>
              <span className={`qr-state is-${state}`}>{labels[state]}</span>
            </div>
            <div className="qr-unit-meta">
              <span className="qr-group">{row.group || unknown}</span>
              <span>
                {text(
                  "实际执行模型",
                  "Actual executed model",
                  "النموذج المنفذ فعليًا",
                )}
              </span>
              <code dir="ltr">{row.model || unknown}</code>
              <span dir="ltr">
                {date(report.from)} – {date(report.until - 1)} · UTC
              </span>
            </div>
          </div>
        </div>
        <div className="qr-actions">
          <Button size="small" onClick={onGuide}>
            <BookOpen size={14} />
            {text("指标说明", "Metric guide", "دليل المقاييس")}
          </Button>
          <Button size="small" disabled={exporting} onClick={onExport}>
            <Download size={14} />
            {text("导出本单元", "Export this unit", "تصدير هذه الوحدة")}
          </Button>
        </div>
      </header>
      <div className="qr-kpis qr-unit-kpis">
        {[
          [
            text("最终成功率", "Final success rate", "معدل النجاح النهائي"),
            rate,
            successTarget == null
              ? noTarget
              : `${text("目标 ≥", "Target ≥", "الهدف ≥")} ${successPercent(successTarget)}%`,
          ],
          [
            text("计入统计的请求", "Counted requests", "الطلبات المحتسبة"),
            row.requests,
            "",
          ],
          [
            text("成功请求", "Successful requests", "الطلبات الناجحة"),
            row.success,
            text(
              "实际成功记录",
              "Observed successful records",
              "سجلات النجاح المرصودة",
            ),
          ],
          [
            text(
              "重试后成功",
              "Successful after retries",
              "نجح بعد إعادة المحاولة",
            ),
            row.retry_success,
            text(
              "多次实际尝试后完成",
              "Completed after multiple attempts",
              "اكتمل بعد عدة محاولات",
            ),
          ],
        ].map(([label, value, note]) => (
          <article className="qr-kpi" key={label}>
            <div>{label}</div>
            <strong dir="ltr">{value}</strong>
            <small>{note || "\u00a0"}</small>
          </article>
        ))}
      </div>
      <section className="qr-panel qr-input-panel">
        <header>
          <h2>
            {text(
              "TTFT（首词延迟）· 按输入长度分桶",
              "TTFT · input-length buckets",
              "TTFT · فئات طول الإدخال",
            )}
          </h2>
          <p>
            {text(
              "成功流式请求 · 首次实际内容 · 当前未发布首词目标",
              "Successful streams · first actual content · no published first-content target",
              "التدفقات الناجحة · أول محتوى فعلي · لا يوجد هدف منشور لأول محتوى",
            )}
          </p>
        </header>
        {!detail && (
          <p className="qr-compatibility" role="status">
            {text(
              "服务暂未提供新版分桶与每日明细，以下沿用已有分桶。",
              "This server has not supplied the new buckets or daily details. Existing buckets are shown.",
              "لم يوفر الخادم الفئات الجديدة أو التفاصيل اليومية. تُعرض الفئات الحالية.",
            )}
          </p>
        )}
        <div className="qr-input-grid">
          {buckets
            .filter((bucket) => bucket.name !== "unknown" || bucket.samples > 0)
            .map((bucket) => {
              const [label, range] = bucketInfo[bucket.name] ?? [
                unknown,
                unknown,
              ];
              return (
                <article className="qr-input-card" key={bucket.name}>
                  <div className="qr-input-top">
                    <div>
                      <h3>{label}</h3>
                      <p>
                        <bdi dir="ltr">{range}</bdi>{" "}
                        {bucket.name !== "unknown" &&
                          text("词元", "tokens", "رمز")}
                      </p>
                    </div>
                    <span className="qr-display-only">
                      {text("仅展示", "Display only", "للعرض فقط")}
                    </span>
                  </div>
                  <span className="qr-input-percentile">
                    {text(
                      "P95（第 95 百分位）",
                      "P95 (95th percentile)",
                      "P95 (المئين 95)",
                    )}
                  </span>
                  <strong>
                    <bdi dir="ltr">{qualitySeconds(bucket.p95_ms)}</bdi>
                    {bucket.p95_ms !== null && ` ${text("秒", "s", "ث")}`}
                  </strong>
                  <p>{noTarget}</p>
                  <small>
                    {text("有效样本", "Valid samples", "العينات الصالحة")}:{" "}
                    {bucket.samples}
                  </small>
                </article>
              );
            })}
        </div>
      </section>
      <div className="qr-unit-analysis">
        <section className="qr-panel qr-daily-panel">
          <header>
            <div>
              <h2>{text("每日趋势", "Daily trend", "الاتجاه اليومي")}</h2>
              <p>
                {text(
                  "按 UTC 完成日期 · 无请求的日期留空",
                  "UTC completion date · days without requests remain empty",
                  "تاريخ الاكتمال UTC · تُترك الأيام دون طلبات فارغة",
                )}
              </p>
            </div>
            <div
              className="qr-periods"
              role="group"
              aria-label={text("趋势指标", "Trend metric", "مقياس الاتجاه")}
            >
              <button
                aria-pressed={metric === "rate"}
                onClick={() => setMetric("rate")}
              >
                {text("成功率", "Success rate", "معدل النجاح")}
              </button>
              <button
                aria-pressed={metric === "short"}
                onClick={() => setMetric("short")}
              >
                {text("短输入 P95", "Short-input P95", "P95 للإدخال القصير")}
              </button>
            </div>
          </header>
          {hasMetric ? (
            <div
              className="qr-daily-chart"
              role="img"
              aria-label={metricLabel}
              dir="ltr"
            >
              <ResponsiveContainer width="100%" height={260}>
                <LineChart
                  data={days}
                  margin={{ top: 16, right: 16, bottom: 8, left: 0 }}
                >
                  <CartesianGrid
                    stroke="var(--border)"
                    strokeDasharray="3 4"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(value) => value.slice(5).replace("-", "/")}
                    minTickGap={32}
                    tick={{ fill: "var(--muted)", fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    width={64}
                    domain={metric === "rate" ? [0, 100] : [0, "auto"]}
                    tickFormatter={(value) =>
                      metric === "rate" ? `${value}%` : `${value}s`
                    }
                    tick={{ fill: "var(--muted)", fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "var(--surface)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      color: "var(--text)",
                    }}
                    formatter={(value: number) => [
                      metric === "rate"
                        ? `${value.toFixed(2)}%`
                        : `${value.toFixed(2)} ${text("秒", "s", "ث")}`,
                      metricLabel,
                    ]}
                  />
                  <Line
                    dataKey={metric}
                    name={metricLabel}
                    stroke="var(--brand)"
                    strokeWidth={2}
                    dot={{ r: 2, fill: "var(--brand)" }}
                    activeDot={{ r: 4 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="qr-chart-empty" role="status">
              {detail
                ? text(
                    "此指标暂无有效样本",
                    "No valid samples for this metric",
                    "لا توجد عينات صالحة لهذا المقياس",
                  )
                : text(
                    "服务尚未提供每日趋势明细",
                    "Daily trend details have not been supplied by the server",
                    "لم يوفر الخادم تفاصيل الاتجاه اليومي",
                  )}
            </p>
          )}
          {detail && (
            <details className="qr-daily-values">
              <summary>
                {text("查看每日明细", "View daily values", "عرض القيم اليومية")}
              </summary>
              <div>
                <table>
                  <thead>
                    <tr>
                      <th>
                        {text("日期（UTC）", "Date (UTC)", "التاريخ (UTC)")}
                      </th>
                      <th>{text("请求数", "Requests", "الطلبات")}</th>
                      <th>{text("成功率", "Success rate", "معدل النجاح")}</th>
                      <th>
                        {text(
                          "短输入 P95（秒）",
                          "Short-input P95 (s)",
                          "P95 للإدخال القصير (ث)",
                        )}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {days.map((day) => (
                      <tr key={day.date}>
                        <td dir="ltr">{day.date}</td>
                        <td>{day.requests}</td>
                        <td>
                          {day.rate === null ? "—" : `${day.rate.toFixed(2)}%`}
                        </td>
                        <td>
                          {day.short === null
                            ? "—"
                            : qualitySeconds(day.short * 1000)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </section>
        <aside className="qr-unit-sidebar">
          <section className="qr-panel qr-conclusion">
            <header>
              <h2>{text("结论", "Conclusion", "الخلاصة")}</h2>
              <p>
                {text("统计截至", "Through", "حتى")}{" "}
                <bdi dir="ltr">
                  {date(
                    Math.min(report.until - 1, Math.floor(Date.now() / 1000)),
                  )}{" "}
                  · UTC
                </bdi>
              </p>
            </header>
            <div>
              <span>{text("状态", "Status", "الحالة")}</span>
              <span className={`qr-state is-${state}`}>{labels[state]}</span>
            </div>
            <Link className="qr-detail" to={qualityLogURL(report, row)}>
              {text(
                "查看相关调用",
                "View related calls",
                "عرض الاستدعاءات ذات الصلة",
              )}
              <ChevronRight size={14} />
            </Link>
          </section>
          <section className="qr-panel qr-error-panel">
            <header>
              <h2>
                {text("错误码分布", "Error distribution", "توزيع الأخطاء")}
              </h2>
              <p>
                {text(
                  "未成功的实际上游请求（含取消）",
                  "Unsuccessful observed requests (including cancellations)",
                  "الطلبات المرصودة غير الناجحة (بما فيها الإلغاء)",
                )}
              </p>
            </header>
            {!detail ? (
              <p className="qr-panel-note">
                {text(
                  "服务尚未提供错误分布",
                  "Error distribution has not been supplied",
                  "لم يوفر الخادم توزيع الأخطاء",
                )}
              </p>
            ) : !detail.errors.length ? (
              <p className="qr-panel-note">
                {text(
                  "此周期没有失败或取消请求",
                  "No failed or cancelled requests in this window",
                  "لا توجد طلبات فاشلة أو ملغاة في هذه الفترة",
                )}
              </p>
            ) : (
              <ul>
                {detail.errors.map((error) => (
                  <li key={error.code}>
                    <code dir="ltr">
                      {error.code === "cancelled"
                        ? text("已取消", "Cancelled", "ملغى")
                        : error.code === "unknown"
                          ? unknown
                          : error.code}
                    </code>
                    <strong>{error.count}</strong>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
      <details className="qr-panel qr-evidence">
        <summary>
          {text(
            "判定依据与统计范围",
            "Assessment evidence and scope",
            "أدلة التقييم والنطاق",
          )}
        </summary>
        <div>
          <p>
            {text(
              "成功率目标 / 结果 / 当前版本",
              "Success target / result / current revision",
              "هدف النجاح / النتيجة / المراجعة الحالية",
            )}
            :{" "}
            {successTarget == null
              ? noTarget
              : `${successPercent(successTarget)}%`}{" "}
            · {labels[row.success_state]} · v{row.target?.revision ?? "—"}
          </p>
          <p>
            {text(
              "总耗时 P95 / 目标 / 有效样本",
              "Response duration P95 / target / valid samples",
              "مدة الاستجابة P95 / الهدف / العينات الصالحة",
            )}
            : {row.duration_p95_ms ?? "—"} ms /{" "}
            {row.target?.targets?.p95_latency_ms ?? "—"} ms /{" "}
            {row.duration_samples} · {labels[row.duration_state]}
          </p>
          <p>
            {text(
              "取消 / 历史未知 / 未发送",
              "Cancelled / unknown history / unsent",
              "ملغى / سجل مجهول / غير مرسل",
            )}
            : {row.cancelled} / {row.historical} / {row.rejected}
          </p>
          <p>
            {text(
              "仅当前账号。开始包含，结束不包含；首词目标与总耗时目标独立，重试成功不等同于自动切换。",
              "Current account only. Start inclusive, end exclusive. First-content and response-duration targets are distinct; retry success does not establish switching.",
              "الحساب الحالي فقط. البداية مشمولة والنهاية غير مشمولة. هدف أول محتوى منفصل عن هدف المدة؛ لا يثبت نجاح الإعادة التحويل.",
            )}
          </p>
        </div>
      </details>
    </div>
  );
}
