import { useSessionQueryIdentity, isAdmin } from "../lib/system-access";
import { useState } from "react";
import { PublicStatusObservations } from "../features/public-status-observations";
import { Activity, AlertCircle, CheckCircle2, Search } from "lucide-react";
import { VendorMark } from "../components/vendor-mark";
import { publicStatusPeriodRate } from "../lib/public-status";
import { PublicHeader } from "../components/product-shell";
import { Button } from "../components/ui/button";
import { IncidentList } from "../features/incident-list";
import { useSettingsText } from "../features/settings-text";
import { localizedVendorName } from "../lib/vendor-labels";
import { usePublicIncidents } from "../lib/api/incident";
import {
  usePublicStatus,
  type PublicServiceState,
  type PublicStatusModel,
  type PublicStatusMetric,
} from "../lib/api/status";
import "./status.css";

const rate = (value: number | null) =>
  value === null ? "—" : (value * 100).toFixed(2) + "%";
const sampleState = (metric: PublicStatusMetric): PublicServiceState =>
  metric.total_requests === 0
    ? "unknown"
    : metric.success_count === 0
      ? "unavailable"
      : metric.failed_count > 0
        ? "degraded"
        : "operational";

export default function StatusPage() {
  const { text, lang } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const viewer = JSON.stringify(identity);
  const [selection, setSelection] = useState({
    viewer,
    group: "",
    internal: false,
  });
  const scoped = selection.viewer === viewer;
  const internal = scoped && selection.internal && isAdmin(identity[3]);
  const group = scoped ? selection.group : "";
  const query = usePublicStatus(group, internal);
  const notices = usePublicIncidents();
  const view = query.isError ? undefined : query.data;
  const [available, setAvailable] = useState<{
    viewer: string;
    internal: boolean;
    groups: NonNullable<typeof view>["scope"];
  }>();
  if (view?.scope && available?.groups !== view.scope)
    setAvailable({ viewer, internal, groups: view.scope });
  const groupOptions =
    view?.scope?.groups ??
    (group && available?.viewer === viewer && available.internal === internal
      ? available.groups?.groups
      : undefined);
  const [period, setPeriod] = useState<30 | 90>(30);
  const [search, setSearch] = useState("");
  const [sampleFilter, setSampleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const allModels = view?.models ?? [];
  const matchingModels = allModels.filter(
    (model) =>
      `${model.id} ${model.vendor} ${model.vendor_display}`
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()) &&
      (sampleFilter === "all" ||
        (sampleFilter === "sampled"
          ? model.recent.total_requests > 0
          : model.recent.total_requests === 0)) &&
      (statusFilter === "all" ||
        (statusFilter === "unknown"
          ? model.state === "unknown"
          : model.state === "degraded" || model.state === "unavailable")),
  );
  const counts = { operational: 0, degraded: 0, unknown: 0, unavailable: 0 };
  for (const model of allModels) counts[model.state]++;
  const filtered = search || sampleFilter !== "all" || statusFilter !== "all";
  const incidentImpact =
    !!view &&
    !view.scope &&
    !notices.isError &&
    notices.data?.some(
      (notice) =>
        notice.status !== "resolved" &&
        ["warning", "critical", "maintenance"].includes(notice.severity),
    );
  let state: PublicServiceState = view?.state ?? "unknown";
  if (incidentImpact && state !== "unavailable") state = "degraded";
  const unconfirmed =
    query.isPending ||
    query.isError ||
    (!view?.scope && (notices.isPending || notices.isError));
  if (unconfirmed && state === "operational") state = "unknown";
  const labels: Record<PublicServiceState, string> = {
    operational: text(
      "近期请求正常",
      "Recent requests successful",
      "الطلبات الأخيرة ناجحة",
    ),
    degraded: text(
      "部分服务受影响",
      "Some services affected",
      "بعض الخدمات متأثرة",
    ),
    unavailable: text(
      "当前资源不可用",
      "Resources currently unavailable",
      "الموارد غير متاحة حاليًا",
    ),
    unknown:
      counts.operational > 0
        ? text(
            "已观测请求正常，部分模型暂无近期样本",
            "Observed requests successful; some models lack recent samples",
            "الطلبات المرصودة ناجحة؛ بعض النماذج بلا عينات حديثة",
          )
        : text(
            "暂无近期请求数据",
            "No recent request data",
            "لا توجد بيانات طلبات حديثة",
          ),
  };
  const groups = new Map<string, PublicStatusModel[]>();
  for (const model of matchingModels) {
    const vendor =
      model.vendor === "unknown"
        ? text("其他", "Other", "أخرى")
        : localizedVendorName(model.vendor, model.vendor_display, lang);
    groups.set(vendor, [...(groups.get(vendor) ?? []), model]);
  }
  const updated = view
    ? new Intl.DateTimeFormat(lang, {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone: "UTC",
      }).format(new Date(view.generated_at * 1000)) + " UTC"
    : null;
  const dailyLabel = text(
    "每日请求数据",
    "Daily request data",
    "بيانات الطلبات اليومية",
  );
  const noSamples = text("暂无样本", "No samples", "لا توجد عينات");
  return (
    <div
      className="brand-home public-refined status-refined status-aligned"
      style={{ minHeight: "100vh" }}
    >
      <PublicHeader />
      <main className="status-content public-status-content">
        <header className="public-status-page-heading">
          <div>
            <div className="public-status-eyebrow">
              <Activity size={15} />
              {text("服务运行概览", "Service overview", "نظرة عامة على الخدمة")}
            </div>
            <h1>{text("服务状态", "Service status", "حالة الخدمة")}</h1>
            <p>
              {view?.scope
                ? text(
                    "查看所选分组的近期表现与每日历史。",
                    "Review recent requests and daily history for the selected group.",
                    "راجع الطلبات الأخيرة والسجل اليومي للمجموعة المحددة.",
                  )
                : text(
                    "查看公开模型的近期表现与每日历史，快速定位请求异常。",
                    "Review recent requests and daily history for public models.",
                    "راجع الطلبات الأخيرة والسجل اليومي للنماذج العامة.",
                  )}
            </p>
          </div>
          <div className="public-status-snapshot">
            <span>
              {text("真实请求数据", "Recorded requests", "الطلبات المسجلة")}
            </span>
            {updated && (
              <time
                dateTime={new Date(view!.generated_at * 1000).toISOString()}
                dir="ltr"
              >
                {updated}
              </time>
            )}
          </div>
        </header>
        <div className="public-status-scope">
          <div>
            <span>{text("统计范围", "Scope", "النطاق")}</span>
            <strong>
              {internal
                ? text("内部视图", "Internal view", "عرض داخلي")
                : identity[1] == null
                  ? text("公开分组", "Public groups", "المجموعات العامة")
                  : text("可见分组", "Accessible groups", "المجموعات المتاحة")}
            </strong>
          </div>
          <div className="public-status-group-controls">
            {!!groupOptions?.length && (
              <label>
                {text("服务分组", "Service group", "مجموعة الخدمة")}{" "}
                <select
                  className="select-trigger"
                  value={
                    group ||
                    view?.scope?.group ||
                    available?.groups?.group ||
                    ""
                  }
                  onChange={(event) =>
                    setSelection({
                      viewer,
                      internal,
                      group: event.target.value,
                    })
                  }
                >
                  {groupOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {identity[1] != null && isAdmin(identity[3]) && (
              <label>
                <input
                  type="checkbox"
                  checked={internal}
                  onChange={(event) =>
                    setSelection({
                      viewer,
                      group: "",
                      internal: event.target.checked,
                    })
                  }
                />
                {text(
                  "查看内部范围",
                  "Show internal scope",
                  "إظهار النطاق الداخلي",
                )}
              </label>
            )}
            {query.isError && group && (
              <Button
                size="small"
                onClick={() => setSelection({ viewer, internal, group: "" })}
              >
                {text("重置分组", "Reset group", "إعادة ضبط المجموعة")}
              </Button>
            )}
          </div>
          <p>
            {text(
              "按请求实际执行分组统计匿名终态。取消单列，低样本时隐藏指标。",
              "Anonymous outcomes use the group recorded at execution. Cancellations are counted separately and sparse metrics are withheld.",
              "تستخدم النتائج المجهّلة مجموعة التنفيذ المسجلة. تُحسب الإلغاءات منفصلة وتُحجب مؤشرات العينات القليلة.",
            )}
          </p>
        </div>
        <section
          className="public-status-banner"
          data-status-state={state}
          aria-busy={query.isFetching}
        >
          <div className="public-status-summary-copy">
            {state === "operational" ? (
              <CheckCircle2 size={22} />
            ) : (
              <AlertCircle size={22} />
            )}
            <div>
              <h2>
                {query.isPending
                  ? text(
                      "正在读取服务状态…",
                      "Loading service status…",
                      "جارٍ تحميل حالة الخدمة…",
                    )
                  : unconfirmed && state === "unknown"
                    ? text(
                        "服务状态待确认",
                        "Service status unconfirmed",
                        "حالة الخدمة غير مؤكدة",
                      )
                    : view?.models.length === 0 && !incidentImpact
                      ? view.scope
                        ? text(
                            "该范围暂无模型",
                            "No models in this scope",
                            "لا توجد نماذج في هذا النطاق",
                          )
                        : text(
                            "暂无公开模型",
                            "No public models",
                            "لا توجد نماذج عامة",
                          )
                      : labels[state]}
              </h2>
              <p>
                {text(
                  "近十五分钟状态 · 二十四小时表现 · 每分钟更新",
                  "24h requests and current resources · Updated every minute",
                  "حالة 15 دقيقة · سجل 24 ساعة · تحديث كل دقيقة",
                )}
              </p>
            </div>
          </div>
          <dl className="public-status-counts">
            {(
              [
                ["operational", text("正常", "Normal", "طبيعي")],
                ["degraded", text("异常", "Affected", "متأثر")],
                ["unknown", text("暂无样本", "No samples", "لا عينات")],
                ["unavailable", text("资源不可用", "Unavailable", "غير متاح")],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd data-status-count={key}>{view ? counts[key] : "—"}</dd>
              </div>
            ))}
          </dl>
        </section>
        <div className="public-status-rules">
          <p>
            <AlertCircle size={14} />
            {view?.scope
              ? text(
                  "统计纳入所选服务分组的已记录请求。",
                  "Statistics cover recorded requests in the selected service group.",
                  "تشمل الإحصاءات الطلبات المسجلة في مجموعة الخدمة المحددة.",
                )
              : text(
                  "统计范围：公开模型在已开放资源上的已记录请求。",
                  "Scope: recorded requests on resources available to public models.",
                  "النطاق: الطلبات المسجلة على موارد النماذج العامة.",
                )}
          </p>
          <details>
            <summary>
              {text("统计规则", "Measurement rules", "قواعد القياس")}
            </summary>
            <p>
              {text(
                "根据实际请求与当前公开资源统计，每分钟更新。请求成功率不代表连续在线率。",
                "Based on recorded requests and current public resources, refreshed every minute. Request success rate is not continuous uptime.",
                "استنادًا إلى الطلبات المسجلة والموارد العامة الحالية، مع تحديث كل دقيقة. معدل نجاح الطلبات لا يمثل التوفر المستمر.",
              )}
            </p>
            <p>
              {text(
                "当前状态使用近十五分钟的模型响应及当前资源；窗口内任一响应失败标为异常，无样本不判正常。入口限流与内部结算故障不作为模型响应失败；缺少响应完成证据的历史结算故障不纳入。二十四小时表现和 UTC 每日历史独立保留。",
                "Current status uses 15-minute model responses and current resources. Any response failure affects that window; no samples never means healthy. Admission limits and settlement errors are separate. Historical settlement errors without completion evidence are excluded. The 24h performance and UTC daily history remain separate.",
                "تعتمد الحالة الحالية على استجابات 15 دقيقة والموارد الحالية؛ أي فشل يؤثر في النافذة وغياب العينات لا يعني السلامة. تُفصل قيود القبول وأخطاء التسوية، وتُستبعد أخطاء التسوية التاريخية دون دليل اكتمال. يبقى أداء 24 ساعة والسجل اليومي UTC مستقلين.",
              )}
            </p>
          </details>
        </div>

        <section
          className="public-status-notices"
          aria-labelledby="public-status-notices"
        >
          <h2 id="public-status-notices">
            {text("最新事件", "Latest notices", "أحدث الإشعارات")}{" "}
            {!notices.isError && notices.data && (
              <span>{notices.data.length}</span>
            )}
          </h2>
          <IncidentList
            incidents={notices.data}
            loading={notices.isPending}
            error={notices.isError}
            refreshing={notices.isFetching}
            onRetry={() => void notices.refetch()}
            publicView
          />
        </section>

        <section
          aria-label={text(
            "模型服务状态",
            "Model service status",
            "حالة خدمة النماذج",
          )}
          data-status-models
        >
          <div className="public-status-list-heading">
            <div>
              <h2>
                {text(
                  "每日请求成功率",
                  "Daily request success rate",
                  "معدل نجاح الطلبات اليومي",
                )}
              </h2>
              <p>
                {text(
                  "近期排障与长期表现，一处查看。",
                  "Recent issues and longer-term performance in one view.",
                  "المشكلات الأخيرة والأداء طويل المدى في مكان واحد.",
                )}
              </p>
            </div>
            <div
              className="public-status-toggle"
              role="group"
              aria-label={text("历史周期", "History period", "فترة السجل")}
            >
              {([30, 90] as const).map((days) => (
                <button
                  type="button"
                  data-status-period={days}
                  key={days}
                  aria-pressed={period === days}
                  onClick={() => setPeriod(days)}
                >
                  {text(`近 ${days} 天`, `${days} days`, `${days} يومًا`)}
                </button>
              ))}
            </div>
          </div>
          <div
            className="public-status-samples"
            role="group"
            aria-label={text("样本范围", "Sample scope", "نطاق العينات")}
          >
            <span>{text("模型范围", "Model scope", "نطاق النماذج")}</span>
            {[
              ["all", text("全部", "All", "الكل"), allModels.length],
              [
                "sampled",
                text("有样本", "With samples", "بعينات"),
                allModels.filter((model) => model.recent.total_requests > 0)
                  .length,
              ],
              [
                "empty",
                noSamples,
                allModels.filter((model) => model.recent.total_requests === 0)
                  .length,
              ],
            ].map(([key, label, count]) => (
              <button
                type="button"
                data-status-sample={key}
                key={key}
                aria-pressed={sampleFilter === key}
                onClick={() => setSampleFilter(String(key))}
              >
                {label} <span>{view ? count : "—"}</span>
              </button>
            ))}
          </div>
          <div className="public-status-filter-row">
            <label className="public-status-search">
              <Search size={15} />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label={text(
                  "搜索状态模型",
                  "Search status models",
                  "البحث عن النماذج",
                )}
                placeholder={text(
                  "搜索模型名称或标识",
                  "Search model name or ID",
                  "ابحث عن اسم النموذج أو معرفه",
                )}
              />
            </label>
            <div
              className="public-status-toggle"
              role="group"
              aria-label={text("状态筛选", "Status filter", "تصفية الحالة")}
            >
              {[
                ["all", text("全部模型", "All models", "كل النماذج")],
                ["affected", text("只看异常", "Affected only", "المتأثرة فقط")],
                ["unknown", text("待确认", "Unconfirmed", "غير مؤكدة")],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  data-status-filter={key}
                  aria-pressed={statusFilter === key}
                  onClick={() => setStatusFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="public-status-result-count" role="status">
              {view
                ? text(
                    `${matchingModels.length} 个模型`,
                    `${matchingModels.length} models`,
                    `${matchingModels.length} نموذجًا`,
                  )
                : "—"}
            </span>
          </div>
          {query.isPending ? (
            <p role="status">
              {text(
                "正在读取模型指标…",
                "Loading model metrics…",
                "جارٍ تحميل مقاييس النماذج…",
              )}
            </p>
          ) : query.isError ? (
            <div className="public-status-feedback" role="alert">
              <p>
                {text(
                  "服务指标加载失败，当前状态无法确认，请重试。",
                  "Service metrics could not be loaded. Current status is unconfirmed. Please retry.",
                  "تعذر تحميل مقاييس الخدمة. الحالة الحالية غير مؤكدة. أعد المحاولة.",
                )}
              </p>
              <Button
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                {text("重试", "Retry", "إعادة المحاولة")}
              </Button>
            </div>
          ) : !matchingModels.length ? (
            <div className="public-status-feedback">
              <p role="status">
                {filtered
                  ? text(
                      "没有符合筛选条件的模型。",
                      "No models match these filters.",
                      "لا نماذج تطابق التصفية.",
                    )
                  : view?.scope
                    ? text(
                        "该范围暂无可展示的模型。",
                        "There are no models to display in this scope.",
                        "لا توجد نماذج لعرضها في هذا النطاق.",
                      )
                    : text(
                        "暂无已配置的公开模型。",
                        "No public models are configured.",
                        "لم يتم إعداد نماذج عامة.",
                      )}
              </p>
              {filtered && (
                <Button
                  size="small"
                  onClick={() => {
                    setSearch("");
                    setSampleFilter("all");
                    setStatusFilter("all");
                  }}
                >
                  {text("清除筛选", "Clear filters", "مسح التصفية")}
                </Button>
              )}
            </div>
          ) : (
            [...groups].map(([vendor, models]) => (
              <section className="public-status-vendor" key={vendor}>
                <h2>
                  <VendorMark vendor={vendor} />
                  {vendor} <span>({models.length})</span>
                </h2>
                {models.map((model) => (
                  <article
                    className="public-status-card"
                    key={model.id}
                    data-status-model={model.id}
                  >
                    <div className="public-status-model-heading">
                      <h3 dir="auto">{model.id}</h3>
                      <span
                        className="public-status-badge"
                        data-state={model.state}
                      >
                        {model.state === "unknown"
                          ? noSamples
                          : labels[model.state]}
                      </span>
                      <dl className="public-status-stats">
                        <div>
                          <dt>
                            {text(
                              "近 24 小时请求成功率",
                              "24h request success rate",
                              "معدل نجاح الطلبات خلال 24 ساعة",
                            )}
                          </dt>
                          <dd data-metric="recent-rate">
                            {rate(model.recent.success_rate)}
                          </dd>
                        </div>
                        <div>
                          <dt>
                            {text(
                              "近 24 小时平均响应耗时",
                              "24h average response time",
                              "متوسط وقت الاستجابة خلال 24 ساعة",
                            )}
                          </dt>
                          <dd data-metric="duration">
                            {model.recent.avg_duration_ms === null
                              ? "—"
                              : model.recent.avg_duration_ms + " ms"}
                          </dd>
                        </div>
                      </dl>
                    </div>
                    <div
                      className="public-status-bars"
                      style={{
                        gridTemplateColumns: `repeat(${Math.max(1, Math.min(period, model.days.length))}, minmax(0, 1fr))`,
                      }}
                      aria-hidden="true"
                    >
                      {model.days.slice(-period).map((day) => (
                        <span
                          key={day.date}
                          data-day-state={sampleState(day)}
                          title={
                            day.date +
                            " UTC: " +
                            (day.total_requests
                              ? rate(day.success_rate)
                              : noSamples)
                          }
                        />
                      ))}
                    </div>
                    <div className="public-status-dates">
                      <time
                        dateTime={
                          model.days.at(-period)?.date ?? model.days[0]?.date
                        }
                      >
                        {model.days.at(-period)?.date ?? model.days[0]?.date}
                      </time>
                      <span>
                        {text(
                          "期间请求成功率",
                          "Period success rate",
                          "نجاح الفترة",
                        )}{" "}
                        <b data-metric="history-rate">
                          {rate(
                            publicStatusPeriodRate(model.days.slice(-period)),
                          )}
                        </b>{" "}
                        · UTC
                      </span>
                      <time dateTime={model.days.at(-1)?.date}>
                        {model.days.at(-1)?.date}
                      </time>
                    </div>
                    <PublicStatusObservations
                      model={model}
                      scopeName={
                        view?.scope?.groups.find(
                          (row) => row.id === view.scope?.group,
                        )?.name
                      }
                    />
                    <details className="public-status-daily">
                      <summary>
                        {text(
                          "查看每日数据",
                          "View daily data",
                          "عرض البيانات اليومية",
                        )}
                      </summary>
                      <div
                        className="public-status-history"
                        tabIndex={0}
                        role="region"
                        aria-label={dailyLabel}
                      >
                        <table>
                          <thead>
                            <tr>
                              <th>
                                {text(
                                  "日期（UTC）",
                                  "Date (UTC)",
                                  "التاريخ (UTC)",
                                )}
                              </th>
                              <th>{text("请求数", "Requests", "الطلبات")}</th>
                              <th>
                                {text("成功率", "Success rate", "معدل النجاح")}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {model.days.slice(-period).map((day) => (
                              <tr key={day.date}>
                                <td>
                                  <time dateTime={day.date} dir="ltr">
                                    {day.date}
                                  </time>
                                </td>
                                <td>{day.total_requests}</td>
                                <td>
                                  {day.total_requests
                                    ? rate(day.success_rate)
                                    : noSamples}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  </article>
                ))}
              </section>
            ))
          )}
        </section>
      </main>
    </div>
  );
}
