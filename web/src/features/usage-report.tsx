import { Modal } from "../components/ui/overlay";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ChevronDown, Download, SlidersHorizontal } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiGet } from "../lib/api/http";
import { useSessionQueryIdentity } from "../lib/system-access";
import { formatMoney } from "../lib/money";
import {
  readOverviewQuality,
  overviewQualitySummary,
  type OverviewQuality,
} from "../lib/console-overview";
import {
  readUsageReport,
  usageDetails,
  usageDimensions,
  usageFilterKeys,
  usageShare,
  usageTimeline,
  validUsageWindow,
  type UsageDimension,
  type UsageMetric,
  type UsageReportData,
} from "../lib/usage-report";
import { Button } from "../components/ui/button";
import { PageTabs } from "../components/page-tabs";
import type { PreviewKey } from "../lib/product-preview";
import "./usage-report.css";

export default function UsageReport({ keys = [] }: { keys?: PreviewKey[] }) {
  const { i18n } = useTranslation();
  const text = (zh: string, en: string, ar: string) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const identity = useSessionQueryIdentity();
  const [params, setParams] = useSearchParams();
  const [today] = useState(() => Math.floor(Date.now() / 86400000) * 86400);
  const from = Number(params.get("from") ?? today - 6 * 86400);
  const until = Number(params.get("until") ?? today + 86400);
  const dimension = (params.get("dimension") || "token") as UsageDimension;
  const [unit, setUnit] = useState<UsageMetric>("amount_nano");
  const [granularity, setGranularity] = useState<"day" | "hour">("day");
  const valid =
    validUsageWindow(from, until) && usageDimensions.includes(dimension);
  const search = new URLSearchParams({
    from: String(from),
    until: String(until),
  });
  for (const key of usageFilterKeys)
    if (params.has(key)) search.set(key, params.get(key)!);
  const gran = until - from > 7 * 86400 ? "day" : granularity;
  const dimensions = [
    ...new Set<UsageDimension>([
      dimension,
      gran,
      "token",
      "model",
      "vendor",
      "group",
    ]),
  ];
  const reports = useQueries({
    queries: dimensions.map((dim) => {
      const query = new URLSearchParams(search);
      query.set("dimension", dim);
      return {
        queryKey: ["usage-report", identity, query.toString()],
        enabled: identity[1] !== null && valid,
        retry: false,
        staleTime: 30000,
        queryFn: async ({ signal }: { signal: AbortSignal }) =>
          readUsageReport(
            await apiGet<UsageReportData>(
              `/api/user/usage-report?${query}`,
              signal,
            ),
            from,
            until,
            dim,
          ),
      };
    }),
  });
  const report = (dim: UsageDimension) => reports[dimensions.indexOf(dim)];
  const available = (dim: UsageDimension) =>
    valid && !report(dim).isError ? report(dim).data : undefined;
  const data = available(dimension);
  const qualityQuery = useQuery({
    queryKey: ["usage-quality", identity, search.toString()],
    enabled: identity[1] !== null && valid,
    retry: false,
    staleTime: 30000,
    queryFn: async ({ signal }) =>
      readOverviewQuality(
        await apiGet<OverviewQuality>(
          `/api/user/quality-report?${search}`,
          signal,
        ),
        from,
        until,
      ),
  });
  const quality =
    valid && !qualityQuery.isError && qualityQuery.data
      ? overviewQualitySummary(qualityQuery.data.rows)
      : null;
  const update = (changes: Record<string, string | null>) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("from", String(from));
      next.set("until", String(until));
      next.delete("page");
      for (const [key, value] of Object.entries(changes))
        value === null ||
        (value === "" && !["actual_model", "exact_group"].includes(key))
          ? next.delete(key)
          : next.set(key, value);
      return next;
    });
  const change = (key: string, value: string) =>
    update({
      [key]: value,
      ...(key === "model"
        ? { actual_model: null }
        : key === "group"
          ? { exact_group: null }
          : {}),
    });
  const reset = () =>
    update(Object.fromEntries(usageFilterKeys.map((key) => [key, null])));
  const date = (stamp: number) =>
    Number.isFinite(stamp) && stamp >= 0 && stamp < 253402300800
      ? new Date(stamp * 1000).toISOString().slice(0, 10)
      : "";
  const presets = [
    ["today", text("今天", "Today", "اليوم"), today],
    ["7d", text("近 7 天", "Last 7 days", "آخر 7 أيام"), today - 6 * 86400],
    [
      "30d",
      text("近 30 天", "Last 30 days", "آخر 30 يومًا"),
      today - 29 * 86400,
    ],
    [
      "month",
      text("本月", "This month", "هذا الشهر"),
      Date.UTC(
        new Date(today * 1000).getUTCFullYear(),
        new Date(today * 1000).getUTCMonth(),
        1,
      ) / 1000,
    ],
  ] as const;
  const selectedPreset =
    presets.find(
      ([, , start]) => start === from && until === today + 86400,
    )?.[0] ?? "custom";
  const [customOpen, setCustomOpen] = useState(false);
  const unknown = text("未知", "Unknown", "غير معروف");
  const loading = text("加载中…", "Loading…", "جارٍ التحميل…");
  const unavailable = text("读取失败", "Unavailable", "غير متاح");
  const noData = text("暂无数据", "No data", "لا توجد بيانات");
  const number = (value: string | number | bigint) =>
    BigInt(value).toLocaleString(i18n.language);
  const tokens = (input: string, output: string) =>
    number(BigInt(input) + BigInt(output));
  const label = (dim: UsageDimension): string =>
    ({
      token: text("Key（密钥）", "Key", "المفتاح"),
      model: text("模型", "Model", "النموذج"),
      vendor: text("厂商", "Vendor", "المزوّد"),
      group: text("分组", "Group", "المجموعة"),
      call_type: text("调用类型", "Call type", "نوع الاستدعاء"),
      request_mode: text("流式模式", "Request mode", "نمط الطلب"),
      day: text("日期", "Day", "اليوم"),
      hour: text("小时", "Hour", "ساعة"),
    })[dim];
  const name = (dim: UsageDimension, value: string) =>
    !value
      ? unknown
      : dim === "token"
        ? (keys.find((key) => key.id === value)?.name ??
          `${label("token")} #${value}`)
        : value;
  const filterSelect = (
    key: string,
    dim: UsageDimension,
    title: string,
    values?: string[],
  ) => {
    const exactKey =
      key === "model" ? "actual_model" : key === "group" ? "exact_group" : key;
    const current = params.get(exactKey) ?? params.get(key) ?? "";
    const options = [
      ...new Set([
        ...(values ?? available(dim)?.rows.map((row) => row.value) ?? []),
        ...(key === "token_id" ? keys.map((key) => key.id) : []),
        current,
      ]),
    ].filter(Boolean);
    return (
      <label className="usage-filter-select">
        <span className="sr-only">{label(dim)}</span>
        <select
          data-usage-filter={key}
          aria-label={label(dim)}
          value={current}
          onChange={(e) => change(key, e.target.value)}
        >
          <option value="">{title}</option>
          {options.map((value) => (
            <option key={value} value={value}>
              {name(dim, value)}
            </option>
          ))}
        </select>
      </label>
    );
  };
  const metricLabel = (metric: UsageMetric) =>
    ({
      amount_nano: text("费用", "Cost", "التكلفة"),
      requests: text("调用", "Requests", "الطلبات"),
      tokens: text("词元用量", "Tokens", "الرموز"),
      input_tokens: text("输入词元", "Input tokens", "رموز الإدخال"),
      output_tokens: text("输出词元", "Output tokens", "رموز الإخراج"),
    })[metric];
  const metricValue = (exact: string) =>
    unit === "amount_nano" ? formatMoney(exact, "detail") : number(exact);
  const chartData = available(gran)
    ? usageTimeline(available(gran)!.rows, from, until, gran, unit)
    : [];
  const csvSearch = new URLSearchParams(search);
  csvSearch.set("dimension", dimension);
  const [exportOpen, setExportOpen] = useState(false);
  const csvHref = `/api/user/usage-report?${csvSearch}&format=csv`;
  const details = usageDetails(search)!;
  const state = (dim: UsageDimension) =>
    !valid
      ? "—"
      : report(dim).isError
        ? unavailable
        : report(dim).isPending
          ? loading
          : noData;
  const summaryValue = (value: ReactNode) => (data ? value : state(dimension));
  const rankings = (dim: "token" | "model") => {
    const rows = [...(available(dim)?.rows ?? [])].sort((a, b) =>
      BigInt(a.amount_nano) > BigInt(b.amount_nano)
        ? -1
        : BigInt(a.amount_nano) < BigInt(b.amount_nano)
          ? 1
          : a.value.localeCompare(b.value),
    );
    const largest = rows.reduce(
      (max, row) =>
        BigInt(row.amount_nano) > max ? BigInt(row.amount_nano) : max,
      0n,
    );
    return (
      <section className="usage-card usage-ranking">
        <h2>
          {dim === "token"
            ? text("按 Key（密钥）的费用", "Cost by key", "التكلفة حسب المفتاح")
            : text("按模型的费用", "Cost by model", "التكلفة حسب النموذج")}
        </h2>
        <p>
          {dim === "token"
            ? text(
                "点击可只看这把 Key（密钥）",
                "Select a key to filter",
                "اختر مفتاحًا للتصفية",
              )
            : text(
                "按实际执行的模型",
                "By the executed model",
                "حسب النموذج المنفذ",
              )}
        </p>
        <div className="usage-ranking-list">
          {rows.length ? (
            rows.slice(0, 8).map((row) => (
              <button
                key={row.value}
                disabled={!row.value}
                onClick={() =>
                  dim === "token"
                    ? change("token_id", row.value)
                    : update({ actual_model: row.value, model: null })
                }
              >
                <span className="usage-ranking-label">
                  {name(dim, row.value)}
                </span>
                <strong title={formatMoney(row.amount_nano, "detail")}>
                  {formatMoney(row.amount_nano, "total")}
                </strong>
                <span className="usage-bar" aria-hidden="true">
                  <i
                    style={{
                      width: `${usageShare(row.amount_nano, largest)}%`,
                    }}
                  />
                </span>
              </button>
            ))
          ) : (
            <div className="usage-empty">{state(dim)}</div>
          )}
        </div>
      </section>
    );
  };
  return (
    <section className="usage-report usage-dashboard">
      <header className="usage-heading">
        <div>
          <h1>{text("用量", "Usage", "الاستخدام")}</h1>
        </div>
        <div className="usage-report-actions">
          <Button onClick={() => setExportOpen(true)}>
            <Download size={14} />
            {text("导出报表", "Export report", "تصدير التقرير")}
          </Button>
          <Modal
            open={exportOpen}
            onOpenChange={setExportOpen}
            title={text("导出 CSV", "Export CSV", "تصدير CSV")}
            description={text(
              "当前账号的用量汇总、请求明细或独立导出记录。",
              "Export usage totals, request details, or a separate account report.",
              "صدّر إجمالي الاستخدام أو تفاصيل الطلبات أو تقريرًا مستقلاً للحساب.",
            )}
            footer={
              <Button onClick={() => setExportOpen(false)}>
                {text("关闭", "Close", "إغلاق")}
              </Button>
            }
          >
            {data && (
              <>
                <h3>
                  {text("当前筛选", "Current filters", "المرشحات الحالية")}
                </h3>
                <p dir="ltr">
                  <bdi>
                    {new Date(from * 1000).toISOString()} →{" "}
                    {new Date(until * 1000).toISOString()}
                  </bdi>
                </p>
                <p>
                  {text(
                    "范围的结束时间不包含在内。汇总包含调用数、用量和费用；明细按请求导出。",
                    "The end time is exclusive. Totals include requests, usage and charges; details contain one row per request.",
                    "وقت النهاية غير مشمول. تشمل الإجماليات الطلبات والاستخدام والرسوم، والتفاصيل صف لكل طلب.",
                  )}
                </p>
                <div className="usage-report-actions">
                  <Button asChild>
                    <a href={csvHref} download>
                      {text(
                        "下载用量汇总",
                        "Download usage totals",
                        "تنزيل إجمالي الاستخدام",
                      )}
                    </a>
                  </Button>
                  <Button asChild>
                    <a
                      href={`/api/user/usage-report?${search}&format=requests_csv`}
                      download
                    >
                      {text(
                        "下载请求明细",
                        "Download request details",
                        "تنزيل تفاصيل الطلبات",
                      )}
                    </a>
                  </Button>
                </div>
              </>
            )}
            <h3>{text("独立导出记录", "Export records", "سجلات التصدير")}</h3>
            <p>
              {text(
                "从导出记录生成请求、账本或用量文件，按独立 UTC 滚动窗口。",
                "Generate request, ledger or usage files for a separate rolling UTC window.",
                "أنشئ ملف الطلبات أو السجل أو الاستخدام لنافذة UTC مستقلة.",
              )}
            </p>
            <Button asChild>
              <Link to="/console/usage/exports">
                {text(
                  "打开导出记录",
                  "Open export records",
                  "فتح سجلات التصدير",
                )}
              </Link>
            </Button>
          </Modal>
        </div>
      </header>
      <PageTabs
        label={text("用量与记录", "Usage and records", "الاستخدام والسجلات")}
        items={[
          {
            id: "usage",
            label: text("报表", "Reports", "التقارير"),
            path: "/console/usage",
          },
          {
            id: "requests",
            label: text("调用明细", "Request logs", "سجلات الطلبات"),
            path: "/console/usage/logs",
          },
          {
            id: "exports",
            label: text("导出记录", "Exports", "التصدير"),
            path: "/console/usage/exports",
          },
        ].map((item) => ({
          ...item,
          to: { pathname: item.path, search: `?${search}` },
          active: item.id === "usage",
        }))}
      />
      <div className="usage-toolbar">
        <div
          className="usage-segmented"
          role="group"
          aria-label={text("统计周期", "Time range", "الفترة الزمنية")}
        >
          {presets.map(([key, title, start]) => (
            <button
              key={key}
              aria-pressed={selectedPreset === key && !customOpen}
              onClick={() => {
                update({ from: String(start), until: String(today + 86400) });
                setCustomOpen(false);
              }}
            >
              {title}
            </button>
          ))}
          <button
            aria-pressed={selectedPreset === "custom" || customOpen}
            aria-expanded={customOpen || selectedPreset === "custom"}
            aria-controls="usage-custom-dates"
            onClick={() => setCustomOpen(!customOpen)}
          >
            {text("自定义", "Custom", "مخصص")}
          </button>
        </div>
        <span className="usage-toolbar-divider" />
        {filterSelect(
          "token_id",
          "token",
          text("全部 Key（密钥）", "All keys", "كل المفاتيح"),
        )}
        {filterSelect(
          "model",
          "model",
          text("全部模型", "All models", "كل النماذج"),
        )}
        {filterSelect(
          "group",
          "group",
          text("全部分组", "All groups", "كل المجموعات"),
        )}
        {filterSelect(
          "call_type",
          "call_type",
          text("全部类型", "All types", "كل الأنواع"),
          [
            "chat",
            "responses",
            "gemini",
            "image",
            "embeddings",
            "rerank",
            "tts",
            "stt",
            "task",
            "passthrough",
          ],
        )}
        {usageFilterKeys.some((key) => params.has(key)) && (
          <Button size="small" variant="ghost" onClick={reset}>
            {text("清除筛选", "Clear filters", "مسح المرشحات")}
          </Button>
        )}
        <details className="usage-more-filters">
          <summary>
            <SlidersHorizontal size={14} />
            {text("更多", "More", "المزيد")}
            <ChevronDown size={12} />
          </summary>
          <div>
            {filterSelect(
              "vendor",
              "vendor",
              text("全部厂商", "All vendors", "كل المزوّدين"),
            )}
            {filterSelect(
              "request_mode",
              "request_mode",
              text("全部模式", "All modes", "كل الأنماط"),
              ["stream", "nonstream"],
            )}
            <label>
              {text("结果", "Outcome", "النتيجة")}
              <select
                data-usage-filter="status"
                value={params.get("status") ?? ""}
                onChange={(e) => change("status", e.target.value)}
              >
                <option value="">{text("全部", "All", "الكل")}</option>
                {["success", "failed", "cancelled"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="usage-chart-unit">
              <span className="sr-only">
                {text(
                  "其他图表单位",
                  "Other chart units",
                  "وحدات الرسم الأخرى",
                )}
              </span>
              <select
                data-usage-unit
                value={unit}
                onChange={(e) => setUnit(e.target.value as UsageMetric)}
              >
                {(
                  [
                    "amount_nano",
                    "requests",
                    "tokens",
                    "input_tokens",
                    "output_tokens",
                  ] as const
                ).map((metric) => (
                  <option key={metric} value={metric}>
                    {metricLabel(metric)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {text("搜索", "Search", "بحث")}
              <input
                data-usage-filter="query"
                value={params.get("query") ?? ""}
                onChange={(e) => change("query", e.target.value)}
              />
            </label>
          </div>
        </details>
      </div>
      {["actual_model", "exact_group"].some((key) => params.has(key)) && (
        <div className="usage-exact-filters">
          {(["actual_model", "exact_group"] as const)
            .filter((key) => params.has(key))
            .map((key) => (
              <Button
                key={key}
                size="small"
                variant="ghost"
                onClick={() => update({ [key]: null })}
              >
                {key === "actual_model"
                  ? text("实际模型", "Executed model", "النموذج المنفذ")
                  : text("历史分组", "Historical group", "المجموعة التاريخية")}
                : {params.get(key) || unknown} · {text("清除", "Clear", "مسح")}
              </Button>
            ))}
        </div>
      )}
      {(customOpen || selectedPreset === "custom") && (
        <div
          id="usage-custom-dates"
          className="usage-report-filters usage-date-filters"
        >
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
          <p>
            {text(
              "开始包含、结束不包含；最长 31 天。",
              "Start inclusive, end exclusive; up to 31 days.",
              "البداية مشمولة والنهاية غير مشمولة؛ حتى 31 يومًا.",
            )}
          </p>
        </div>
      )}
      {!valid && (
        <p role="alert">
          {text(
            "请选择有效的日期范围（最长 31 天）与统计维度。",
            "Choose a valid range of up to 31 days and a supported dimension.",
            "اختر نطاقًا صالحًا حتى 31 يومًا وبُعدًا مدعومًا.",
          )}
        </p>
      )}
      {valid && reports.some((query) => query.isError) && (
        <p role="alert">
          {text(
            "部分报表读取失败，请重试或缩小范围。",
            "Some reports are unavailable. Retry or narrow the range.",
            "بعض التقارير غير متاحة. أعد المحاولة أو ضيّق النطاق.",
          )}{" "}
          <Button
            size="small"
            onClick={() => reports.forEach((query) => void query.refetch())}
          >
            {text("重试", "Retry", "إعادة المحاولة")}
          </Button>
        </p>
      )}
      <div className="usage-card usage-report-summary">
        <div>
          <span>{text("费用", "Cost", "التكلفة")}</span>
          <strong
            title={
              data ? formatMoney(data.total.amount_nano, "detail") : undefined
            }
          >
            {summaryValue(data && formatMoney(data.total.amount_nano, "total"))}
          </strong>
          <small>
            {data && BigInt(data.total.unfunded_nano) > 0n
              ? `${text("未收取", "Unfunded", "غير محصل")}: ${formatMoney(data.total.unfunded_nano, "detail")}`
              : text(
                  "实际扣费（USD）",
                  "Actual charges (USD)",
                  "الرسوم الفعلية (USD)",
                )}
          </small>
        </div>
        <div>
          <span>{text("调用次数", "Requests", "الطلبات")}</span>
          <strong>{summaryValue(data && number(data.total.requests))}</strong>
          <small>
            {text(
              "所选范围的全部调用",
              "All requests in this range",
              "كل الطلبات في النطاق",
            )}
          </small>
        </div>
        <div>
          <span>
            {text("平台服务成功率", "Service success rate", "معدل نجاح الخدمة")}
          </span>
          <strong>
            {!valid
              ? "—"
              : qualityQuery.isError
                ? unavailable
                : qualityQuery.isPending
                  ? loading
                  : quality?.rate == null
                    ? text(
                        "暂无有效样本",
                        "No eligible samples",
                        "لا توجد عينات مؤهلة",
                      )
                    : `${quality.rate.toFixed(2)}%`}
          </strong>
          <small>
            {text(
              "实际尝试上游的已观测请求；取消计入未成功",
              "Observed upstream attempts; cancellations count as unsuccessful",
              "محاولات المصدر المرصودة؛ الإلغاء غير ناجح",
            )}
          </small>
        </div>
        <div>
          <span>
            {text("用量（词元）", "Usage (tokens)", "الاستخدام (الرموز)")}
          </span>
          <strong>
            {summaryValue(
              data &&
                (data.total.requests
                  ? tokens(data.total.input_tokens, data.total.output_tokens)
                  : "—"),
            )}
          </strong>
          <small>
            {data?.total.requests
              ? `${text("输入 / 输出", "Input / output", "إدخال / إخراج")}: ${number(data.total.input_tokens)} / ${number(data.total.output_tokens)}`
              : text(
                  "暂无已记录词元用量",
                  "No recorded token usage",
                  "لا يوجد استخدام رموز مسجل",
                )}
          </small>
        </div>
      </div>
      <section className="usage-card usage-chart">
        <header>
          <div>
            <h2>{metricLabel(unit)}</h2>
            <p>
              {valid
                ? `${date(from)} – ${date(until - 1)} · UTC · ${gran === "day" ? text("按天", "Daily", "يومي") : text("按小时", "Hourly", "كل ساعة")}`
                : "—"}
            </p>
          </div>
          <div className="usage-chart-controls">
            {until - from <= 7 * 86400 && (
              <div
                className="usage-segmented"
                role="group"
                aria-label={text("趋势粒度", "Trend interval", "فاصل الاتجاه")}
              >
                {(["hour", "day"] as const).map((value) => (
                  <button
                    key={value}
                    aria-pressed={gran === value}
                    onClick={() => setGranularity(value)}
                  >
                    {value === "day"
                      ? text("按天", "Daily", "يومي")
                      : text("按小时", "Hourly", "كل ساعة")}
                  </button>
                ))}
              </div>
            )}
            <div
              className="usage-segmented"
              role="group"
              aria-label={text("图表单位", "Chart unit", "وحدة الرسم")}
            >
              {(["amount_nano", "requests", "tokens"] as const).map(
                (metric) => (
                  <button
                    key={metric}
                    aria-pressed={unit === metric}
                    onClick={() => setUnit(metric)}
                  >
                    {metricLabel(metric)}
                  </button>
                ),
              )}
            </div>
          </div>
        </header>
        <div
          className="usage-chart-plot"
          role="img"
          aria-label={`${metricLabel(unit)} · ${valid ? `${date(from)} – ${date(until - 1)} UTC` : "—"}`}
        >
          <ResponsiveContainer width="100%" height={260}>
            <BarChart
              data={chartData}
              margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
            >
              <CartesianGrid
                vertical={false}
                stroke="var(--border)"
                strokeDasharray="2 3"
              />
              <XAxis
                dataKey="date"
                tickFormatter={(value) =>
                  gran === "day"
                    ? value.slice(5)
                    : value.slice(5).replace("T", " ")
                }
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                minTickGap={40}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                width={64}
                tickFormatter={(value) =>
                  unit === "amount_nano"
                    ? `$${Number(value) > 0 && Number(value) < 0.0001 ? Number(value).toExponential(1) : Number(value).toLocaleString(i18n.language, { maximumFractionDigits: 4 })}`
                    : Number(value).toLocaleString(i18n.language, {
                        notation: "compact",
                      })
                }
              />
              <Tooltip
                content={({ active, payload }) =>
                  active && payload?.[0] ? (
                    <div className="usage-chart-tooltip">
                      <span>{payload[0].payload.date} UTC</span>
                      <strong>{metricValue(payload[0].payload.exact)}</strong>
                    </div>
                  ) : null
                }
              />
              <Bar
                dataKey="value"
                fill="var(--brand)"
                maxBarSize={36}
                radius={[3, 3, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
          {!available(gran)?.rows.length && (
            <div className="usage-chart-empty">
              {available(gran)
                ? text(
                    "所选范围内暂无数据",
                    "No data in this range",
                    "لا توجد بيانات في النطاق",
                  )
                : state(gran)}
            </div>
          )}
        </div>
        <details className="usage-chart-data">
          <summary>
            {text("查看图表数据", "View chart data", "عرض بيانات الرسم")}
          </summary>
          {chartData.map((point) => (
            <p key={point.date}>
              {point.date} UTC · {metricValue(point.exact)}
            </p>
          ))}
        </details>
      </section>
      <div className="usage-rankings">
        {rankings("token")}
        {rankings("model")}
      </div>
      <section className="usage-card usage-breakdown">
        <header>
          <div>
            <h2>{text("明细汇总", "Usage breakdown", "تفاصيل الاستخدام")}</h2>
            <p>
              {text(
                "完整成功占比 = 成功请求 / 全部调用；历史分组或厂商缺失时保持未知。",
                "Completion rate = successful / all requests. Missing historical groups or vendors remain unknown.",
                "معدل الاكتمال = الطلبات الناجحة / جميع الطلبات. تبقى البيانات التاريخية المفقودة مجهولة.",
              )}
            </p>
          </div>
          <div className="usage-dimension-controls">
            <div
              className="usage-segmented"
              role="group"
              aria-label={text(
                "常用统计维度",
                "Common dimensions",
                "الأبعاد الشائعة",
              )}
            >
              {(
                ["token", "model", "vendor", "group", "call_type"] as const
              ).map((dim) => (
                <button
                  key={dim}
                  aria-pressed={dimension === dim}
                  onClick={() => change("dimension", dim)}
                >
                  {text("按", "By ", "حسب ")}
                  {label(dim)}
                </button>
              ))}
            </div>
            <label>
              <span className="sr-only">
                {text("统计维度", "Dimension", "البعد")}
              </span>
              <select
                data-usage-dimension
                value={dimension}
                onChange={(e) => change("dimension", e.target.value)}
              >
                {usageDimensions.map((dim) => (
                  <option key={dim} value={dim}>
                    {text("按", "By ", "حسب ")}
                    {label(dim)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </header>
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
                  label(dimension) || text("维度", "Dimension", "البعد"),
                  text("调用次数", "Requests", "الطلبات"),
                  text("完整成功占比", "Completion rate", "معدل الاكتمال"),
                  text(
                    "输入 / 输出词元",
                    "Input / output tokens",
                    "رموز الإدخال / الإخراج",
                  ),
                  text("费用", "Cost", "التكلفة"),
                  text("占比", "Share", "النسبة"),
                ].map((title, i) => (
                  <th key={i} scope="col">
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data?.rows.map((row) => {
                const href = usageDetails(search, dimension, row.value);
                const share = usageShare(
                  row.amount_nano,
                  data.total.amount_nano,
                );
                return (
                  <tr key={row.value}>
                    <td>
                      {href ? (
                        <Link to={href}>{name(dimension, row.value)}</Link>
                      ) : (
                        name(dimension, row.value)
                      )}
                    </td>
                    <td>{number(row.requests)}</td>
                    <td>
                      {row.requests
                        ? `${((row.success / row.requests) * 100).toFixed(2)}%`
                        : "—"}
                      <small>
                        {text(
                          "失败 / 取消",
                          "Failed / cancelled",
                          "فشل / إلغاء",
                        )}
                        : {row.failed} / {row.cancelled}
                      </small>
                    </td>
                    <td>
                      {number(row.input_tokens)} / {number(row.output_tokens)}
                    </td>
                    <td title={formatMoney(row.amount_nano, "detail")}>
                      {formatMoney(row.amount_nano, "detail")}
                      {BigInt(row.unfunded_nano) > 0n && (
                        <small>
                          {text("未收取", "Unfunded", "غير محصل")}:{" "}
                          {formatMoney(row.unfunded_nano, "detail")}
                        </small>
                      )}
                    </td>
                    <td>
                      <div className="usage-share">
                        <span className="usage-bar" aria-hidden="true">
                          <i style={{ width: `${Math.min(share, 100)}%` }} />
                        </span>
                        {share.toFixed(1)}%
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!data?.rows.length && (
          <div className="usage-empty usage-breakdown-empty">
            <strong>
              {data
                ? text(
                    "所选范围内没有调用",
                    "No requests in this range",
                    "لا توجد طلبات في النطاق",
                  )
                : state(dimension)}
            </strong>
            <p>
              {text(
                "调整时间范围或筛选条件。",
                "Adjust the time range or filters.",
                "عدّل النطاق أو المرشحات.",
              )}
            </p>
            {data && (
              <Button
                size="small"
                onClick={() => {
                  update({
                    from: String(today - 29 * 86400),
                    until: String(today + 86400),
                    ...Object.fromEntries(
                      usageFilterKeys.map((key) => [key, null]),
                    ),
                  });
                }}
              >
                {text("重置筛选", "Reset filters", "إعادة ضبط المرشحات")}
              </Button>
            )}
          </div>
        )}
      </section>
      {valid && (
        <footer className="usage-footnotes">
          <p>
            {text(
              "查看密钥、模型和分组的消耗。统计时区 UTC；仅当前账号的真实调用记录。",
              "Explore usage by key, model and group. UTC; real requests for the current account only.",
              "استخدام المفاتيح والنماذج والمجموعات. بتوقيت UTC؛ طلبات الحساب الحالي الفعلية فقط.",
            )}
          </p>
          <p className="usage-exact-window">
            UTC · {new Date(from * 1000).toISOString()} →{" "}
            {new Date(until * 1000).toISOString()} (
            {text("结束不包含", "end exclusive", "النهاية غير مشمولة")})
          </p>
          <div className="usage-report-actions">
            <Button asChild>
              <Link to={details}>
                {text(
                  "查看相同筛选明细",
                  "View matching requests",
                  "عرض الطلبات المطابقة",
                )}
              </Link>
            </Button>
            {data && (
              <>
                <Button asChild>
                  <a href={csvHref} download>
                    {text(
                      "导出当前汇总",
                      "Export this report",
                      "تصدير التقرير",
                    )}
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
              </>
            )}
          </div>
        </footer>
      )}
    </section>
  );
}
