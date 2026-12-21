import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, RefreshCw, Search } from "lucide-react";
import { Button } from "../components/ui/button";
import { useConsoleTime } from "../components/console-time";
import { formatConsoleMoney, formatMoney } from "../lib/money";
import { requestTimeBounds } from "../lib/request-history";
import { apiGet } from "../lib/api/http";
import { requestLogQuery } from "../lib/request-log-query";
import {
  requestColumns,
  requestDraft,
  requestPercent,
  requestShortTime,
  requestSpeed,
  requestCache,
} from "../lib/system-request-history";
import type { RequestHistoryProps } from "./request-history";
import { useSettingsText } from "./settings-text";
import "./system-request-history.css";
const validNano = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 64 &&
  /^(0|-?[1-9]\d*)$/.test(value);
const money = (value: unknown) =>
  validNano(value) ? formatConsoleMoney(value) : "—";
const exactMoney = (value: unknown) =>
  validNano(value) ? formatMoney(value, "detail") : "—";
const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? String(value)
    : "—";
const filterKeys = [
  "query",
  "status",
  "failure_stage",
  "start",
  "end",
  "from",
  "until",
  "actual_model",
  "exact_group",
  "model",
  "token_id",
  "group",
  "vendor",
  "call_type",
  "request_mode",
  "admission",
  "http_status",
];
export function SystemRequestHistory({
  requests,
  server,
  onSelect,
}: RequestHistoryProps) {
  const { text } = useSettingsText(),
    time = useConsoleTime();
  const [params, setParams] = useSearchParams();
  const initial = requestDraft(params, time.zone),
    signature = JSON.stringify(initial);
  const [draft, setDraft] = useState(initial),
    [dateError, setDateError] = useState(""),
    [details, setDetails] = useState(false),
    [showCost, setShowCost] = useState(false),
    [exporting, setExporting] = useState(false),
    [exportError, setExportError] = useState("");
  const exportAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    setDraft(JSON.parse(signature));
    setDateError("");
  }, [signature]);
  useEffect(() => () => exportAbort.current?.abort(), []);
  const query = requestLogQuery(params, time.zone);
  const unavailable =
    !!server?.loading || !!server?.error || !!query.bounds.error;
  const rows = unavailable ? [] : requests;
  const total = unavailable ? undefined : server?.total;
  const summary = unavailable ? undefined : server?.summary;
  const pages = Math.max(1, Math.ceil((server?.total ?? 0) / 20)),
    page = server?.page ?? 1;
  const apply = () => {
    const datesChanged =
      draft.start !== initial.start || draft.end !== initial.end;
    if (datesChanged && (draft.start || draft.end)) {
      const validation = requestTimeBounds(
        { range: "custom", start: draft.start, end: draft.end },
        Date.now(),
        time.zone,
      );
      if (validation.error) {
        setDateError(
          text(
            "请选择完整且有效的日期范围，结束日期不能早于开始日期。",
            "Choose a complete valid date range; the end must not precede the start.",
            "اختر فترة صحيحة وكاملة؛ لا تسبق النهاية البداية.",
          ),
        );
        return;
      }
    }
    setDateError("");
    setExportError("");
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("page");
      for (const [key, value] of Object.entries({
        query: draft.query.trim(),
        status: draft.status === "all" ? "" : draft.status,
        failure_stage: draft.stage,
      })) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      if (datesChanged) {
        next.delete("from");
        next.delete("until");
        next.delete("start");
        next.delete("end");
        next.set("range", draft.start || draft.end ? "custom" : "all");
        if (draft.start) next.set("start", draft.start);
        if (draft.end) next.set("end", draft.end);
      }
      return next;
    });
  };
  const clear = () => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      filterKeys.forEach((key) => next.delete(key));
      next.delete("page");
      next.set("range", "all");
      return next;
    });
    setDateError("");
    setExportError("");
  };
  const exportCSV = async () => {
    if (exporting || unavailable || !server) return;
    const abort = new AbortController();
    exportAbort.current = abort;
    setExporting(true);
    setExportError("");
    try {
      const search = new URLSearchParams(query.search);
      search.delete("p");
      search.delete("page_size");
      search.set("format", "requests_csv");
      const blob = await apiGet<Blob>(`/api/log?${search}`, abort.signal, {
        responseType: "csv",
      });
      if (abort.signal.aborted) return;
      const url = URL.createObjectURL(blob),
        link = document.createElement("a");
      link.href = url;
      link.download = "matching-requests.csv";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      if (!abort.signal.aborted)
        setExportError(
          text(
            "导出失败，请确认服务已更新、记录未超过导出上限后重试。",
            "Export failed. Check service support and the row limit, then retry.",
            "فشل التصدير. تحقق من دعم الخدمة وحد السجلات ثم أعد المحاولة.",
          ),
        );
    } finally {
      setExporting(false);
    }
  };
  const successRate = requestPercent(summary?.success_count, total);
  const amount = summary?.charged_nano;
  const summaryItems = [
    [text("请求总数", "Requests", "الطلبات"), count(total)],
    [text("正常结束率", "Normal completion", "الإنهاء الطبيعي"), successRate],
    [text("结算完成率", "Settlement completion", "اكتمال التسوية"), "—"],
    [
      text("客户实扣合计", "Customer charges", "إجمالي رسوم العميل"),
      money(amount),
    ],
  ];
  const unknownMetric = text(
    "当前接口未采集此独立状态，不能从日志成功或实扣金额推断。",
    "This independent state is not recorded and cannot be inferred from success or charges.",
    "لم تُسجل هذه الحالة المستقلة ولا تُستنتج من النجاح أو الرسوم.",
  );
  const headings = [
    text("时间", "Time", "الوقت"),
    text("请求编号", "Request ID", "معرف الطلب"),
    text("最终渠道", "Final channel", "القناة النهائية"),
    text("用户", "User", "المستخدم"),
    text("密钥 / 分组", "Key / group", "المفتاح / المجموعة"),
    text("模型", "Model", "النموذج"),
    text("模式", "Mode", "النمط"),
    text(
      "token · 输入 / 输出",
      "Tokens · input / output",
      "الرموز · إدخال / إخراج",
    ),
    text("结果 / 尝试", "Result / attempts", "النتيجة / المحاولات"),
    "TTFT",
    text("总耗时", "Duration", "المدة"),
    text("费用", "Cost", "التكلفة"),
    ...(showCost ? [text("上游成本", "Upstream cost", "تكلفة المزوّد")] : []),
  ];
  const widths = [...requestColumns, ...(showCost ? [8] : [])],
    sumWidths = widths.reduce((sum, value) => sum + value, 0);
  return (
    <section
      className="system-request-history system-aligned system-requests"
      data-system-page="requests"
    >
      <header className="srh-heading">
        <h1>
          {text("请求与尝试", "Requests and attempts", "الطلبات والمحاولات")}
        </h1>
        <div className="srh-heading-actions">
          <label className="srh-cost-toggle">
            <input
              type="checkbox"
              role="switch"
              aria-checked={showCost}
              checked={showCost}
              onChange={(e) => setShowCost(e.target.checked)}
            />
            <span aria-hidden="true" />
            {text("显示上游成本", "Show upstream costs", "إظهار تكلفة المزوّد")}
          </label>
          <Button
            size="icon"
            variant="secondary"
            className="srh-refresh"
            aria-label={text(
              "刷新请求记录",
              "Refresh requests",
              "تحديث الطلبات",
            )}
            disabled={server?.loading || !!query.bounds.error}
            onClick={() => void server?.refetch()}
          >
            <RefreshCw size={15} aria-hidden="true" />
          </Button>
          <Button
            size="small"
            variant="secondary"
            disabled={exporting || unavailable || !server}
            onClick={() => void exportCSV()}
          >
            {exporting
              ? text("导出中…", "Exporting…", "جارٍ التصدير…")
              : text("导出请求记录", "Export requests", "تصدير الطلبات")}
          </Button>
        </div>
      </header>
      <form
        className="srh-filter-card"
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <label className="srh-filter-search">
          {text("搜索请求", "Search requests", "بحث الطلبات")}
          <span className="srh-search-controls">
            <span className="srh-search-frame">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                maxLength={256}
                aria-label={text("搜索请求", "Search requests", "بحث الطلبات")}
                placeholder={text(
                  "搜索请求编号、追踪号、账号、模型、渠道、资源或密钥",
                  "Search ID, trace, account, model, channel, resource or key",
                  "ابحث بالطلب أو التتبع أو الحساب أو النموذج أو القناة أو المورد أو المفتاح",
                )}
                value={draft.query}
                onChange={(e) => setDraft({ ...draft, query: e.target.value })}
              />
            </span>
            <Button variant="primary" size="small" type="submit">
              {text("搜索", "Search", "بحث")}
            </Button>
          </span>
        </label>
        <label>
          {text("结果状态", "Result status", "نتيجة الطلب")}
          <select
            aria-label={text("结果状态", "Result status", "نتيجة الطلب")}
            value={draft.status}
            onChange={(e) =>
              setDraft({
                ...draft,
                status: e.target.value as typeof draft.status,
              })
            }
          >
            {[
              ["all", text("全部", "All", "الكل")],
              ["success", text("成功", "Success", "ناجحة")],
              ["failed", text("失败", "Failed", "فاشلة")],
              ["cancelled", text("已取消", "Cancelled", "ملغاة")],
            ].map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {text("终止原因", "Termination reason", "سبب الإنهاء")}
          <select
            aria-label={text("终止原因", "Termination reason", "سبب الإنهاء")}
            value={draft.stage}
            onChange={(e) => setDraft({ ...draft, stage: e.target.value })}
          >
            <option value="">{text("全部", "All", "الكل")}</option>
            {[
              ...new Set([
                "admission",
                "routing",
                "upstream",
                "response",
                "billing",
                ...(draft.stage ? [draft.stage] : []),
              ]),
            ].map((value) => (
              <option key={value} value={value}>
                {{
                  admission: text("准入", "Admission", "القبول"),
                  routing: text("路由", "Routing", "التوجيه"),
                  upstream: text("上游", "Upstream", "المزوّد"),
                  response: text("响应", "Response", "الاستجابة"),
                  billing: text("计费", "Billing", "الفوترة"),
                }[value] || value}
              </option>
            ))}
          </select>
        </label>
        <label>
          {text("开始日期", "Start date", "تاريخ البداية")}
          <input
            type="date"
            aria-label={text("开始日期", "Start date", "تاريخ البداية")}
            value={draft.start}
            aria-invalid={!!dateError}
            onChange={(e) => setDraft({ ...draft, start: e.target.value })}
          />
        </label>
        <label>
          {text("结束日期", "End date", "تاريخ النهاية")}
          <input
            type="date"
            aria-label={text("结束日期", "End date", "تاريخ النهاية")}
            value={draft.end}
            aria-invalid={!!dateError}
            onChange={(e) => setDraft({ ...draft, end: e.target.value })}
          />
        </label>
        <Button size="small" variant="secondary" type="submit">
          {text("应用", "Apply", "تطبيق")}
        </Button>
        <Button size="small" variant="secondary" onClick={clear}>
          {text("清空筛选", "Clear filters", "مسح المرشحات")}
        </Button>
      </form>
      {(dateError || query.bounds.error) && (
        <p role="alert" className="srh-error">
          {dateError ||
            text(
              "当前日期边界无效，请重新应用日期或清空筛选。",
              "The active date bounds are invalid. Apply valid dates or clear filters.",
              "حدود التاريخ غير صالحة. طبق تواريخ صحيحة أو امسح المرشحات.",
            )}
        </p>
      )}
      {!!server?.error && !query.bounds.error && (
        <p role="alert" className="srh-error">
          {text(
            "读取请求失败，旧数据已隐藏。请刷新重试。",
            "Requests could not be read. Cached data is hidden; refresh to retry.",
            "تعذرت قراءة الطلبات. أُخفيت البيانات السابقة؛ حدّث للمحاولة.",
          )}
        </p>
      )}
      {exportError && (
        <p role="alert" className="srh-error">
          {exportError}
        </p>
      )}
      <div className="srh-summary-strip">
        {summaryItems.map(([label, value]) => (
          <span key={label}>
            <span>{label}</span>
            <strong
              title={
                label === summaryItems[3][0] ? exactMoney(amount) : undefined
              }
            >
              {value}
            </strong>
          </span>
        ))}
        <button
          type="button"
          className="srh-summary-toggle"
          aria-expanded={details}
          aria-controls="srh-statistics"
          onClick={() => setDetails(!details)}
        >
          {text("统计详情", "Statistics details", "تفاصيل الإحصاءات")}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </div>
      {details && (
        <div id="srh-statistics" className="srh-statistics">
          <div className="srh-stat-cards">
            {[
              [text("请求总数", "Requests", "الطلبات"), count(total)],
              [
                text(
                  "已完成（成功）",
                  "Completed (successful)",
                  "المكتملة (ناجحة)",
                ),
                count(summary?.success_count),
              ],
              [text("失败", "Failed", "فاشلة"), count(summary?.failed_count)],
              [
                text("已取消", "Cancelled", "ملغاة"),
                count(summary?.cancelled_count),
              ],
              [text("处理中", "Processing", "قيد المعالجة"), "—"],
              [
                text("客户实扣合计", "Customer charges", "إجمالي رسوم العميل"),
                money(amount),
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong
                  title={
                    label === summaryItems[3][0]
                      ? exactMoney(amount)
                      : value === "—"
                        ? unknownMetric
                        : undefined
                  }
                >
                  {value}
                </strong>
              </div>
            ))}
          </div>
          <section className="srh-outcomes">
            <h2>
              {text(
                "统一终态口径",
                "Consistent terminal states",
                "تعريف موحد للحالات النهائية",
              )}
            </h2>
            <p>
              {text(
                "按当前全部匹配日志统计，成功、失败和取消与列表共用状态；未采集的独立状态不作推断。",
                "All matching logs share the list's success, failure and cancellation states. Unrecorded independent states are not inferred.",
                "تشترك كل السجلات المطابقة في حالات القائمة: النجاح والفشل والإلغاء. لا تُستنتج الحالات المستقلة غير المسجلة.",
              )}
            </p>
            <div className="srh-outcome-ratios">
              {[
                text("执行完成率", "Execution completion", "اكتمال التنفيذ"),
                text("正常结束率", "Normal completion", "الإنهاء الطبيعي"),
                text("客户收到内容比例", "Content received", "استلام المحتوى"),
                text("结算完成率", "Settlement completion", "اكتمال التسوية"),
              ].map((label, index) => (
                <div key={label}>
                  <span>{label}</span>
                  <strong>{index === 1 ? successRate : "—"}</strong>
                  {index === 1 && summary && (
                    <small>
                      <bdi>
                        {summary.success_count} / {total ?? "—"}
                      </bdi>
                    </small>
                  )}
                  <p title={index === 1 ? undefined : unknownMetric}>
                    {index === 1
                      ? text(
                          "日志成功数 / 全部匹配日志",
                          "Successful logs / all matching logs",
                          "السجلات الناجحة / كل السجلات المطابقة",
                        )
                      : text(
                          "未采集此独立状态，比例未确认。",
                          "Independent state unrecorded; rate unknown.",
                          "لم تُسجل هذه الحالة؛ النسبة غير معروفة.",
                        )}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
      {showCost && (
        <p className="srh-cost-note" role="status">
          {text(
            "当前记录未采集上游采购成本，成本列保持未知；客户实扣金额单独展示。",
            "Upstream procurement costs are not recorded. That column remains unknown; customer charges are separate.",
            "لم تُسجل تكاليف شراء المزوّد. يبقى العمود غير معروف وتُعرض رسوم العميل منفصلة.",
          )}
        </p>
      )}
      <div
        className="srh-table-frame"
        role="region"
        tabIndex={0}
        aria-label={text(
          "请求表，可横向滚动",
          "Requests table, horizontally scrollable",
          "جدول الطلبات قابل للتمرير أفقيًا",
        )}
      >
        <table
          className="srh-table"
          style={{ minWidth: showCost ? 1580 : 1360 }}
        >
          <colgroup>
            {widths.map((width, index) => (
              <col
                key={index}
                style={{ width: `${(width / sumWidths) * 100}%` }}
              />
            ))}
          </colgroup>
          <thead>
            <tr>
              {headings.map((label, index) => (
                <th
                  key={label}
                  scope="col"
                  title={
                    index === 9
                      ? text(
                          "TTFT：入口开始至上游首内容的耗时，不代表客户端已收到内容。",
                          "TTFT: time from entry to upstream first content; it does not confirm client receipt.",
                          "الوقت من الدخول إلى أول محتوى من المزوّد؛ لا يؤكد استلام العميل.",
                        )
                      : undefined
                  }
                  className={index >= 9 ? "srh-number" : ""}
                >
                  {label}
                  {index === 11 && (
                    <small className="srh-fee-total" title={exactMoney(amount)}>
                      {money(amount)}
                    </small>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const speed = requestSpeed(row),
                cache = requestCache(row),
                ratio = row.billing_details?.available
                  ? row.billing_details.multipliers?.group
                  : undefined;
              const label =
                row.outcome === "cancelled"
                  ? text("已取消", "Cancelled", "ملغاة")
                  : row.status === "success"
                    ? text("成功", "Success", "ناجحة")
                    : text("失败", "Failed", "فاشلة");
              const callType =
                {
                  chat: text("对话", "Chat", "محادثة"),
                  text: text("对话", "Chat", "محادثة"),
                  image: text("图像", "Image", "صورة"),
                  video: text("视频", "Video", "فيديو"),
                  embedding: text("嵌入", "Embedding", "تضمين"),
                }[row.call_type ?? ""] ||
                row.call_type ||
                "—";
              return (
                <tr
                  key={row.trace_id}
                  data-request-reference={row.trace_id}
                  onClick={() => onSelect(row)}
                >
                  <td>
                    <button
                      type="button"
                      className="srh-time"
                      title={time.format(row.time)}
                      aria-label={`${text("查看请求详情", "View request details", "عرض تفاصيل الطلب")} ${row.request_id || row.trace_id}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(row);
                      }}
                    >
                      <bdi>{requestShortTime(row.time, time.zone)}</bdi>
                    </button>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="request-trace-button srh-reference"
                      title={`${row.request_id || ""} · ${row.trace_id}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(row);
                      }}
                    >
                      <bdi>{row.request_id || row.trace_id}</bdi>
                    </button>
                  </td>
                  <td
                    title={
                      row.channel_name
                        ? text(
                            "当前渠道名称，非历史快照",
                            "Current channel name, not a historical snapshot",
                            "اسم القناة الحالي وليس لقطة تاريخية",
                          )
                        : undefined
                    }
                  >
                    <span>{row.channel_name || row.channel_id || "—"}</span>
                    {row.channel_name && (
                      <small>
                        <bdi>{row.channel_id}</bdi>
                      </small>
                    )}
                  </td>
                  <td
                    title={
                      row.owner_name
                        ? text(
                            "当前账号名称，非历史快照",
                            "Current account name, not a historical snapshot",
                            "اسم الحساب الحالي وليس لقطة تاريخية",
                          )
                        : undefined
                    }
                  >
                    <span>
                      {row.owner_name ||
                        (row.owner_reference
                          ? `#${row.owner_reference}`
                          : row.owner_id
                            ? `#${row.owner_id}`
                            : "—")}
                    </span>
                    {row.owner_name && (
                      <small>
                        <bdi>{row.owner_reference || row.owner_id || "—"}</bdi>
                      </small>
                    )}
                  </td>
                  <td>
                    <span>
                      {row.key_name || (row.key_id ? `#${row.key_id}` : "—")}
                    </span>
                    <small>
                      <bdi>{row.tier || "—"}</bdi>
                      {ratio && (
                        <bdi className="srh-ratio" title={ratio}>
                          {" "}
                          ×{/^\d+$/.test(ratio) ? `${ratio}.0` : ratio}
                        </bdi>
                      )}
                    </small>
                  </td>
                  <td>
                    <strong
                      className="srh-model"
                      title={`${row.requested_model || row.model} → ${row.actual_model || "—"}`}
                    >
                      {row.requested_model || row.model || "—"}
                    </strong>
                    <small
                      className="srh-model"
                      title={row.actual_model || undefined}
                    >
                      {row.actual_model &&
                      row.actual_model !== (row.requested_model || row.model)
                        ? `→ ${row.actual_model}`
                        : callType}
                    </small>
                  </td>
                  <td>
                    <span>
                      {["stream", "streaming"].includes(row.request_mode ?? "")
                        ? text("流式", "Streaming", "متدفق")
                        : row.request_mode === "nonstream"
                          ? text("非流式", "Non-streaming", "غير متدفق")
                          : row.request_mode || "—"}
                    </span>
                    {speed && (
                      <small
                        title={text(
                          "按（输出词元数 − 1）/ 首内容后的响应秒数估算",
                          "Estimated as (output tokens − 1) / response seconds after first content",
                          "تقدير: (رموز الإخراج − 1) / ثواني الاستجابة بعد أول محتوى",
                        )}
                      >
                        <bdi>{speed}</bdi>
                        <br />
                        token/s
                      </small>
                    )}
                  </td>
                  <td>
                    <bdi>
                      {Number.isSafeInteger(row.input_tokens)
                        ? row.input_tokens.toLocaleString("en-US")
                        : "—"}{" "}
                      /{" "}
                      {Number.isSafeInteger(row.output_tokens)
                        ? row.output_tokens.toLocaleString("en-US")
                        : "—"}
                    </bdi>
                    <small>
                      {text("缓存", "Cache", "ذاكرة")}
                      {cache ? (
                        <bdi>
                          {" "}
                          ↓{cache.read} ↑{cache.write}
                        </bdi>
                      ) : (
                        " —"
                      )}
                    </small>
                  </td>
                  <td>
                    <span
                      className={`result-pill ${row.status !== "success" ? "is-failed" : ""}`}
                    >
                      {label}
                    </span>
                    <small>
                      {count(row.upstream_attempts)}{" "}
                      {text("次尝试", "attempts", "محاولات")}
                    </small>
                  </td>
                  <td className="srh-number">
                    {Number.isFinite(row.ttft_ms) && row.ttft_ms >= 0 ? (
                      <bdi>{(row.ttft_ms / 1000).toFixed(3)} s</bdi>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="srh-number">
                    {row.duration_measured !== false &&
                    Number.isFinite(row.duration_ms) ? (
                      <bdi>{(row.duration_ms / 1000).toFixed(3)} s</bdi>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td
                    className="srh-number srh-charge"
                    title={exactMoney(row.cost_nano)}
                  >
                    <bdi>{money(row.cost_nano)}</bdi>
                  </td>
                  {showCost && (
                    <td className="srh-number" title={unknownMetric}>
                      —
                    </td>
                  )}
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td
                  colSpan={headings.length}
                  className="srh-empty"
                  role="status"
                >
                  {server?.loading
                    ? text(
                        "正在读取请求…",
                        "Loading requests…",
                        "جارٍ تحميل الطلبات…",
                      )
                    : unavailable
                      ? text(
                          "请求数据未确认",
                          "Request data unconfirmed",
                          "بيانات الطلبات غير مؤكدة",
                        )
                      : text(
                          "没有匹配的请求记录",
                          "No matching requests",
                          "لا توجد طلبات مطابقة",
                        )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="srh-pagination">
        <span>
          {text(
            `共 ${count(total)} 条`,
            `Total ${count(total)}`,
            `الإجمالي ${count(total)}`,
          )}
        </span>
        <div>
          <Button
            size="small"
            disabled={unavailable || page <= 1}
            onClick={() =>
              setParams((previous) => {
                const next = new URLSearchParams(previous);
                next.set("page", String(page - 1));
                return next;
              })
            }
          >
            {text("上一页", "Previous", "السابق")}
          </Button>
          <span>
            <bdi>
              {page} / {pages}
            </bdi>
          </span>
          <Button
            size="small"
            disabled={unavailable || page >= pages}
            onClick={() =>
              setParams((previous) => {
                const next = new URLSearchParams(previous);
                next.set("page", String(page + 1));
                return next;
              })
            }
          >
            {text("下一页", "Next", "التالي")}
          </Button>
        </div>
      </div>
      {details && (
        <details className="srh-query-scope">
          <summary>
            {text(
              "查询口径与已有审计统计",
              "Query scope and audit counts",
              "نطاق البحث وإحصاءات التدقيق",
            )}
          </summary>
          <p>
            {time.zone} ·{" "}
            {Number.isFinite(query.bounds.from)
              ? new Date(query.bounds.from).toISOString()
              : "—"}{" "}
            →{" "}
            {Number.isFinite(query.bounds.until)
              ? new Date(query.bounds.until).toISOString()
              : "—"}{" "}
            ·{" "}
            {text(
              "结束不包含；日期采用完整日历日。",
              "End exclusive; dates include full calendar days.",
              "النهاية غير مشمولة؛ التواريخ تشمل الأيام التقويمية كاملة.",
            )}
          </p>
          <p>
            {text(
              "已完成入口请求 / 上游发送前拒绝或失败 / 上游尝试 / 历史记录",
              "Observed requests / rejected before upstream / attempts / historical logs",
              "طلبات مرصودة / مرفوضة قبل الإرسال / محاولات / سجلات قديمة",
            )}
            :{" "}
            <bdi>
              {count(summary?.observed_requests)} /{" "}
              {count(summary?.rejected_requests)} /{" "}
              {count(summary?.upstream_attempts)} /{" "}
              {count(summary?.historical_requests)}
            </bdi>
          </p>
          <p>
            {text(
              "客户端 429 / 账号并发拒绝 / 副本并发拒绝 / 上游 429 / 重试后成功",
              "Client 429 / account concurrency / replica concurrency / upstream 429 / retried success",
              "429 للعميل / تزامن الحساب / تزامن النسخة / 429 للمزوّد / نجاح بعد إعادة المحاولة",
            )}
            :{" "}
            <bdi>
              {count(summary?.client_429_count)} /{" "}
              {count(summary?.account_concurrency_rejected)} /{" "}
              {count(summary?.replica_concurrency_rejected)} /{" "}
              {count(summary?.upstream_429_attempts)} /{" "}
              {count(summary?.retried_success_requests)}
            </bdi>
          </p>
          {summary?.unlogged_requests !== undefined && (
            <p>
              {text(
                "全局窗口缺少最终日志（不含近期处理中请求）",
                "Missing final logs in the global window (excluding recent in-flight requests)",
                "السجلات النهائية المفقودة في النافذة العامة (باستثناء الطلبات الجارية الحديثة)",
              )}
              : {count(summary.unlogged_requests)}
            </p>
          )}
        </details>
      )}
    </section>
  );
}
