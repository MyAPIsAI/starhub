import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Download,
  Layers3,
  RefreshCw,
  RotateCw,
  TriangleAlert,
} from "lucide-react";
import { apiGet } from "../lib/api/http";
import { useSessionQueryIdentity } from "../lib/system-access";
import { successPercent } from "../lib/service-level";
import {
  qualityBucketNames,
  qualityCsv,
  qualityLogURL,
  qualityRowState,
  qualityStates,
  readQualityReport,
  summarizeQualityRows,
  type QualityRow,
  type QualityState,
} from "../lib/quality-report";
import { Button } from "../components/ui/button";
import { Modal } from "../components/ui/overlay";
import { useSettingsText } from "./settings-text";
import "./quality-report.css";

const utcDay = () => Math.floor(Date.now() / 86400000) * 86400;
const date = (timestamp: number) =>
  new Date(timestamp * 1000).toISOString().slice(0, 10);
const rate = (row: QualityRow) =>
  row.requests ? `${((row.success / row.requests) * 100).toFixed(2)}%` : "—";
export function QualityReport() {
  const identity = useSessionQueryIdentity();
  return <QualityReportView key={JSON.stringify(identity)} />;
}
function QualityReportView() {
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const [today, setToday] = useState(utcDay),
    [period, setPeriod] = useState("30d");
  const [customFrom, setCustomFrom] = useState(() => date(today - 6 * 86400)),
    [customUntil, setCustomUntil] = useState(() => date(today + 86400));
  const [group, setGroup] = useState(""),
    [status, setStatus] = useState(""),
    [guide, setGuide] = useState(false),
    [selectedKey, setSelectedKey] = useState<string | null>(null),
    [exportError, setExportError] = useState(false);
  const from =
    period === "custom"
      ? Date.parse(customFrom + "T00:00:00Z") / 1000
      : period === "month"
        ? Date.parse(date(today).slice(0, 7) + "-01T00:00:00Z") / 1000
        : today - (period === "7d" ? 6 : 29) * 86400;
  const until =
    period === "custom"
      ? Date.parse(customUntil + "T00:00:00Z") / 1000
      : today + 86400;
  const valid =
    Number.isSafeInteger(from) &&
    Number.isSafeInteger(until) &&
    from >= 0 &&
    until > from &&
    until - from <= 31 * 86400 &&
    until <= 8_640_000_000_000;
  const query = useQuery({
    queryKey: ["quality-report", identity, from, until],
    enabled: identity[1] !== null && valid,
    retry: false,
    queryFn: async ({ signal }) =>
      readQualityReport(
        await apiGet<unknown>(
          `/api/user/quality-report?from=${from}&until=${until}`,
          signal,
        ),
        from,
        until,
      ),
  });
  const data = query.error || !valid ? undefined : query.data;
  useEffect(() => {
    if (query.error) setSelectedKey(null);
  }, [query.error]);
  const rows =
    data?.rows.filter(
      (row) =>
        (!group || JSON.stringify(row.group) === group) &&
        (!status || qualityRowState(row) === status),
    ) ?? [];
  const summary = summarizeQualityRows(rows);
  const selected = data?.rows.find(
    (row) => JSON.stringify([row.group, row.model]) === selectedKey,
  );
  const unknown = text("未知", "Unknown", "غير معروف");
  const states: Record<QualityState, string> = {
    pass: text(
      "达到已发布目标",
      "Meets published targets",
      "يحقق الأهداف المنشورة",
    ),
    below: text("低于当前目标", "Below current target", "أقل من الهدف الحالي"),
    insufficient: text("样本不足", "Insufficient samples", "عينات غير كافية"),
    unconfigured: text("目标未发布", "Target unpublished", "الهدف غير منشور"),
  };
  const badge = (state: QualityState) => (
    <span className={`qr-state is-${state}`}>{states[state]}</span>
  );
  const bucketLabel = (name: string) =>
    name === "unknown"
      ? unknown
      : name === "0-1024"
        ? "≤1,024"
        : name === "1025-8192"
          ? "1,025–8,192"
          : name === "8193-32768"
            ? "8,193–32,768"
            : ">32,768";
  const buckets = (row: QualityRow) => (
    <div className="qr-buckets">
      {qualityBucketNames.map((name) => {
        const bucket = row.buckets.find((bucket) => bucket.name === name)!;
        return (
          <span
            key={name}
            title={`${bucketLabel(name)} · ${text("有效样本", "Valid samples", "العينات الصالحة")}: ${bucket.samples}`}
          >
            <small dir="ltr">{bucketLabel(name)}</small>
            <bdi>{bucket.p95_ms === null ? "—" : `${bucket.p95_ms} ms`}</bdi>
          </span>
        );
      })}
    </div>
  );
  const detail = (row: QualityRow) => (
    <Button
      variant="ghost"
      size="small"
      className="qr-detail"
      onClick={() => setSelectedKey(JSON.stringify([row.group, row.model]))}
      aria-label={`${row.model || unknown} · ${row.group || unknown} · ${text("详情", "Details", "التفاصيل")}`}
    >
      {text("详情", "Details", "التفاصيل")}
      <ArrowRight size={14} />
    </Button>
  );
  const exportRows = () => {
    if (!data || !rows.length || query.isFetching) return;
    try {
      const url = URL.createObjectURL(
        new Blob([qualityCsv(data, rows)], { type: "text/csv;charset=utf-8" }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `quality-${date(from)}-${date(until)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportError(false);
    } catch {
      setExportError(true);
    }
  };
  if (identity[1] === null) return null;
  return (
    <section className="quality-report quality-dashboard">
      <header className="qr-heading">
        <div>
          <h1>{text("服务质量", "Service quality", "جودة الخدمة")}</h1>
          <p>
            {text(
              "当前账号在各服务分组与实际模型上的表现，对照当前已发布目标。",
              "Your account’s performance by service group and actual model, compared with current published targets.",
              "أداء حسابك حسب مجموعة الخدمة والنموذج الفعلي مقارنة بالأهداف المنشورة الحالية.",
            )}
          </p>
        </div>
        <div className="qr-actions">
          <div
            className="qr-periods"
            role="group"
            aria-label={text("质量统计周期", "Quality period", "فترة الجودة")}
          >
            {[
              ["30d", text("近 30 天", "Last 30 days", "آخر 30 يومًا")],
              ["7d", text("近 7 天", "Last 7 days", "آخر 7 أيام")],
              ["month", text("本月", "This month", "هذا الشهر")],
              ["custom", text("自定义", "Custom", "مخصص")],
            ].map(([value, label]) => (
              <button
                key={value}
                aria-pressed={period === value}
                onClick={() => {
                  setPeriod(value);
                  setSelectedKey(null);
                  setExportError(false);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <Button size="small" onClick={() => setGuide(true)}>
            <BookOpen size={14} />
            {text("指标说明", "Metric guide", "دليل المقاييس")}
          </Button>
          <Button
            size="small"
            onClick={exportRows}
            disabled={!data || !rows.length || query.isFetching}
          >
            <Download size={14} />
            {text(
              "导出筛选结果",
              "Export filtered results",
              "تصدير النتائج المصفاة",
            )}
          </Button>
          <Button
            size="small"
            variant="ghost"
            aria-label={text(
              "刷新质量报表",
              "Refresh quality report",
              "تحديث تقرير الجودة",
            )}
            disabled={!valid || query.isFetching}
            onClick={() => {
              const now = utcDay();
              if (now !== today && period !== "custom") setToday(now);
              else void query.refetch();
            }}
          >
            <RefreshCw size={14} />
          </Button>
        </div>
      </header>
      <p className="qr-window" dir="ltr">
        {valid
          ? `${date(from)} — ${date(until)} · UTC · ${text("结束不含", "End exclusive", "النهاية غير مشمولة")}`
          : "—"}
      </p>
      {period === "custom" && (
        <div className="qr-dates">
          <label>
            {text("开始日期（UTC）", "Start date (UTC)", "تاريخ البداية (UTC)")}
            <input
              type="date"
              value={customFrom}
              onChange={(event) => {
                setCustomFrom(event.target.value);
                setSelectedKey(null);
              }}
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
              value={customUntil}
              onChange={(event) => {
                setCustomUntil(event.target.value);
                setSelectedKey(null);
              }}
            />
          </label>
        </div>
      )}
      {!valid && (
        <p role="alert">
          {text(
            "请选择不超过 31 天的有效 UTC 窗口。",
            "Choose a valid UTC window of at most 31 days.",
            "اختر نطاق UTC صالحًا لا يتجاوز 31 يومًا.",
          )}
        </p>
      )}
      {query.error && valid && (
        <p role="alert">
          {text(
            "质量统计不可用，请刷新或缩小日期范围。",
            "Quality statistics unavailable. Refresh or narrow the date range.",
            "إحصاءات الجودة غير متاحة. حدّث أو ضيّق نطاق التاريخ.",
          )}
        </p>
      )}
      {valid && query.isPending && (
        <p role="status">
          {text(
            "正在读取质量统计…",
            "Loading quality statistics…",
            "جارٍ تحميل إحصاءات الجودة…",
          )}
        </p>
      )}
      {exportError && (
        <p role="alert">
          {text(
            "导出失败，请重试。",
            "Export failed. Retry.",
            "فشل التصدير. أعد المحاولة.",
          )}
        </p>
      )}
      <div className="qr-kpis">
        {[
          {
            Icon: Activity,
            label: text(
              "当前筛选成功率",
              "Filtered success rate",
              "معدل نجاح النتائج",
            ),
            value: data
              ? summary.rate === null
                ? "—"
                : `${(summary.rate * 100).toFixed(2)}%`
              : "—",
            sub: text(
              `${summary.requests} 次实际上游请求`,
              `${summary.requests} observed upstream requests`,
              `${summary.requests} طلب مرصود للخادم المنبع`,
            ),
          },
          {
            Icon: RotateCw,
            label: text(
              "重试后成功",
              "Successful after retries",
              "نجح بعد إعادة المحاولة",
            ),
            value: data ? String(summary.retries) : "—",
            sub: text(
              "多次实际尝试后完成",
              "Completed after multiple attempts",
              "اكتمل بعد عدة محاولات",
            ),
          },
          {
            Icon: CheckCircle2,
            label: text(
              "达标单元",
              "Units meeting targets",
              "وحدات تحقق الأهداف",
            ),
            value: data
              ? `${summary.pass} / ${summary.pass + summary.below}`
              : "—",
            sub: text(
              `${summary.unassessed} 个单元未判定`,
              `${summary.unassessed} unassessed units`,
              `${summary.unassessed} وحدة غير مقيّمة`,
            ),
          },
          {
            Icon: TriangleAlert,
            label: text("需要关注", "Needs attention", "تحتاج متابعة"),
            value: data ? String(summary.below) : "—",
            sub: text(
              "已发布目标未达到",
              "Below published targets",
              "أقل من الأهداف المنشورة",
            ),
          },
        ].map(({ Icon, label, value, sub }) => (
          <article key={label} className="qr-kpi">
            <div>
              <span>
                <Icon size={16} />
              </span>
              {label}
            </div>
            <strong dir="ltr">{value}</strong>
            <small>{data ? sub : "—"}</small>
          </article>
        ))}
      </div>
      <div className="qr-unit-heading">
        <div>
          <h2>{text("统计单元", "Statistical units", "وحدات الإحصاء")}</h2>
          <p>
            {text(
              "服务分组 × 实际模型 · UTC 完成时间",
              "Service group × actual model · UTC completion time",
              "مجموعة الخدمة × النموذج الفعلي · وقت الاكتمال UTC",
            )}
          </p>
        </div>
        <div className="qr-filters">
          <select
            aria-label={text(
              "质量分组筛选",
              "Quality group filter",
              "تصفية مجموعة الجودة",
            )}
            value={group}
            onChange={(event) => {
              setGroup(event.target.value);
              setSelectedKey(null);
            }}
          >
            <option value="">
              {text("全部分组", "All groups", "كل المجموعات")}
            </option>
            {[
              ...new Set([
                ...(data?.rows.map((row) => row.group) ?? []),
                ...(group ? [JSON.parse(group) as string] : []),
              ]),
            ].map((value) => (
              <option value={JSON.stringify(value)} key={value}>
                {value || unknown}
              </option>
            ))}
          </select>
          <select
            aria-label={text(
              "质量状态筛选",
              "Quality status filter",
              "تصفية حالة الجودة",
            )}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setSelectedKey(null);
            }}
          >
            <option value="">
              {text("全部状态", "All statuses", "كل الحالات")}
            </option>
            {qualityStates.map((value) => (
              <option key={value} value={value}>
                {states[value]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="qr-table-card">
        <div
          className="qr-table-scroll"
          tabIndex={0}
          role="region"
          aria-label={text(
            "质量统计单元表格",
            "Quality unit table",
            "جدول وحدات الجودة",
          )}
        >
          <table>
            <thead>
              <tr>
                {[
                  text(
                    "服务分组 × 模型",
                    "Service group × model",
                    "مجموعة الخدمة × النموذج",
                  ),
                  text("请求量", "Requests", "الطلبات"),
                  text("成功率", "Success rate", "معدل النجاح"),
                  text(
                    "首词 P95 · 按输入长度",
                    "First-content P95 · input length",
                    "أول محتوى P95 · طول الإدخال",
                  ),
                  text("重试成功", "Retry successes", "نجاحات الإعادة"),
                  text("状态", "Status", "الحالة"),
                  text("详情", "Details", "التفاصيل"),
                ].map((label) => (
                  <th scope="col" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={JSON.stringify([row.group, row.model])}>
                  <td>
                    <div className="qr-identity">
                      <Layers3 size={22} />
                      <div>
                        <strong>{row.model || unknown}</strong>
                        <small>{row.group || unknown}</small>
                      </div>
                    </div>
                  </td>
                  <td>{row.requests}</td>
                  <td>
                    <strong dir="ltr">{rate(row)}</strong>
                    <small>
                      {text("目标 ≥", "Target ≥", "الهدف ≥")}{" "}
                      {row.target?.targets?.success_rate_ppm == null
                        ? "—"
                        : `${successPercent(row.target.targets.success_rate_ppm)}%`}
                    </small>
                  </td>
                  <td>{buckets(row)}</td>
                  <td>{row.retry_success}</td>
                  <td>{badge(qualityRowState(row))}</td>
                  <td>{detail(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="qr-mobile-units">
          {rows.map((row) => (
            <article key={JSON.stringify([row.group, row.model])}>
              <header>
                <div className="qr-identity">
                  <Layers3 size={22} />
                  <div>
                    <strong>{row.model || unknown}</strong>
                    <small>{row.group || unknown}</small>
                  </div>
                </div>
                {badge(qualityRowState(row))}
              </header>
              <div className="qr-mobile-values">
                <span>
                  {text("成功率", "Success rate", "معدل النجاح")}{" "}
                  <strong dir="ltr">{rate(row)}</strong>
                </span>
                <span>
                  {row.requests} {text("次请求", "requests", "طلب")}
                </span>
                <span>
                  {text("重试成功", "Retry successes", "نجاحات الإعادة")}{" "}
                  {row.retry_success}
                </span>
              </div>
              {buckets(row)}
              <footer>{detail(row)}</footer>
            </article>
          ))}
        </div>
        {data && !rows.length && (
          <div className="qr-empty" role="status">
            <strong>
              {text(
                "没有匹配的质量单元",
                "No matching quality units",
                "لا توجد وحدات جودة مطابقة",
              )}
            </strong>
            <p>
              {text(
                "尝试调整周期或清空分组、状态筛选。",
                "Try another period or clear the group and status filters.",
                "جرّب فترة أخرى أو امسح تصفية المجموعة والحالة.",
              )}
            </p>
            {(group || status) && (
              <Button
                size="small"
                onClick={() => {
                  setGroup("");
                  setStatus("");
                }}
              >
                {text("清空筛选", "Clear filters", "مسح عوامل التصفية")}
              </Button>
            )}
          </div>
        )}
      </div>
      <p className="qr-footnote">
        {text(
          "仅当前账号；首词按真实输入分桶，未知输入单列。判定采用当前发布目标，至少 20 个有效样本；没有已发布的首词目标。",
          "Current account only. First content uses observed input buckets, with unknown input separate. Comparisons use current published targets and at least 20 valid samples; no first-content target is published.",
          "للحساب الحالي فقط. يُصنف أول محتوى حسب الإدخال المرصود مع فصل المجهول. تُستخدم الأهداف المنشورة الحالية و20 عينة صالحة على الأقل؛ لا يوجد هدف منشور لأول محتوى.",
        )}
      </p>
      <Modal
        open={guide}
        onOpenChange={setGuide}
        title={text(
          "质量指标说明",
          "Quality metric guide",
          "دليل مقاييس الجودة",
        )}
        description={text(
          "本区使用当前账号的真实请求记录，与下方原有合同账期模块分别展示。",
          "This section uses your account’s actual request records, separately from the existing contract-period module below.",
          "يستخدم هذا القسم سجلات حسابك الفعلية بشكل منفصل عن وحدة فترة العقد الحالية أدناه.",
        )}
      >
        <div className="qr-guide">
          <p>
            {text(
              "按 UTC 完成时间，开始包含、结束不包含；最多 31 天、100000 条，超过时缩小窗口。",
              "UTC completion time; start inclusive, end exclusive. Limit: 31 days and 100000 records. Narrow larger windows.",
              "وقت الاكتمال UTC؛ البداية مشمولة والنهاية غير مشمولة. الحد 31 يومًا و100000 سجل.",
            )}
          </p>
          <p>
            {text(
              "成功率按有观测证据且实际尝试上游的请求加权，取消计入未成功；历史未知和未发送请求不计入成功率。",
              "Success rate weights observed requests with upstream attempts. Cancellations are unsuccessful; unknown history and unsent requests are excluded.",
              "يُوزن معدل النجاح بالطلبات المرصودة ذات المحاولات الفعلية. الإلغاء غير ناجح؛ يُستثنى السجل المجهول والطلبات غير المرسلة.",
            )}
          </p>
          <p>
            {text(
              "重试成功不证明自动切换至不同资源。达标单元须所有适用的已发布目标都样本足够且通过；未发布或样本不足不算达标。",
              "Retry successes do not prove automatic switching. A unit passes only when all applicable published targets have sufficient samples and pass.",
              "لا تثبت نجاحات الإعادة التحويل التلقائي. تجتاز الوحدة التقييم عندما تجتاز جميع الأهداف المنشورة القابلة للتطبيق بعينات كافية.",
            )}
          </p>
          <p>
            {text(
              "首词仅统计成功流式请求从进入到首次实际内容的时间。总耗时属于另一指标；已发布延迟目标针对总耗时，不用于首词。输入缺失单列未知。",
              "First content uses successful streams from entry to actual content. Response duration is separate; published latency targets apply to duration, not first content. Missing input is separate.",
              "يقيس أول محتوى التدفقات الناجحة منذ الدخول حتى المحتوى الفعلي. مدة الاستجابة مقياس منفصل؛ تنطبق أهداف التأخير عليها لا على أول محتوى. يُفصل الإدخال المفقود.",
            )}
          </p>
        </div>
      </Modal>
      <Modal
        open={Boolean(selected && valid && data)}
        onOpenChange={(open) => {
          if (!open) setSelectedKey(null);
        }}
        title={text(
          "质量单元详情",
          "Quality unit details",
          "تفاصيل وحدة الجودة",
        )}
        description={
          selected
            ? `${selected.group || unknown} · ${selected.model || unknown}`
            : ""
        }
        size="wide"
      >
        {selected && data && (
          <div className="qr-unit-detail">
            <div className="qr-detail-summary">
              <strong dir="ltr">
                {rate(selected)} ({selected.success}/{selected.requests})
              </strong>
              {badge(qualityRowState(selected))}
            </div>
            <p>
              {text(
                "重试成功 / 取消 / 历史未知 / 未发送",
                "Retry successes / cancelled / unknown history / unsent",
                "نجاحات الإعادة / ملغى / سجل مجهول / غير مرسل",
              )}
              : {selected.retry_success} / {selected.cancelled} /{" "}
              {selected.historical} / {selected.rejected}
            </p>
            <p>
              {text(
                "成功率目标 / 结果 / 当前版本",
                "Success target / result / current revision",
                "هدف النجاح / النتيجة / المراجعة الحالية",
              )}
              :{" "}
              {selected.target?.targets?.success_rate_ppm == null
                ? "—"
                : `${successPercent(selected.target.targets.success_rate_ppm)}%`}{" "}
              · {states[selected.success_state]} · v
              {selected.target?.revision ?? "—"}
            </p>
            <p>
              {text(
                "总耗时 P95 / 目标 / 有效样本",
                "Response duration P95 / target / valid samples",
                "مدة الاستجابة P95 / الهدف / العينات الصالحة",
              )}
              : {selected.duration_p95_ms ?? "—"} ms /{" "}
              {selected.target?.targets?.p95_latency_ms ?? "—"} ms /{" "}
              {selected.duration_samples} · {states[selected.duration_state]}
            </p>
            <h3>
              {text("首词延迟分桶", "First-content buckets", "فئات أول محتوى")}
            </h3>
            {buckets(selected)}
            <p>
              {text(
                "分桶有效样本",
                "Valid samples by bucket",
                "العينات الصالحة حسب الفئة",
              )}
              :{" "}
              {selected.buckets
                .map(
                  (bucket) => `${bucketLabel(bucket.name)}: ${bucket.samples}`,
                )
                .join(" · ")}
            </p>
            <Button asChild>
              <Link to={qualityLogURL(data, selected)}>
                {text(
                  "查看该组模型的全部匹配记录",
                  "View all matching group/model records",
                  "عرض كل السجلات المطابقة للمجموعة والنموذج",
                )}
              </Link>
            </Button>
          </div>
        )}
      </Modal>
    </section>
  );
}
