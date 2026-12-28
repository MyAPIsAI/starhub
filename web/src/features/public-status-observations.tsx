import { useState } from "react";
import { Modal } from "../components/ui/overlay";
import { Button } from "../components/ui/button";
import type { PublicStatusModel } from "../lib/api/status";
import { useSettingsText } from "./settings-text";
import "./public-status-observations.css";

export function PublicStatusObservations({
  model,
  scopeName,
}: {
  model: PublicStatusModel;
  scopeName?: string;
}) {
  const { text } = useSettingsText();
  const [open, setOpen] = useState(false);
  const [selectedHour, setSelectedHour] = useState<number>();
  const buckets = model.hours ?? [];
  const selected =
    buckets.find((hour) => hour.from === selectedHour) ?? buckets.at(-1);
  const utc = (time: number) =>
    new Date(time * 1000).toISOString().slice(0, 16).replace("T", " ");
  const title = text("近 24 小时", "Last 24 hours", "آخر 24 ساعة");
  const unknown = text("未提供", "Not provided", "غير متاح");
  const insufficient = text(
    "数据不足",
    "Insufficient data",
    "بيانات غير كافية",
  );
  const percent = (value: number | null | undefined) =>
    value == null ? "—" : `${(value * 100).toFixed(2)}%`;
  return (
    <div className="status-observations">
      <Button
        size="small"
        onClick={() => {
          setSelectedHour(undefined);
          setOpen(true);
        }}
      >
        {title}
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        className="status-hour-dialog"
        title={`${model.id} · ${text("请求成功率", "Request success rate", "نسبة نجاح الطلبات")}`}
        description={`${scopeName ? `${scopeName} · ` : ""}UTC`}
        footer={
          <Button onClick={() => setOpen(false)}>
            {text("关闭", "Close", "إغلاق")}
          </Button>
        }
      >
        {!!model.recent.cancelled_count && (
          <p>
            {text("取消请求", "Cancelled requests", "الطلبات الملغاة")} ·{" "}
            {model.recent.cancelled_count}
          </p>
        )}
        {model.recent.insufficient_data && (
          <p>
            {text(
              "公开样本不足",
              "Insufficient samples for disclosure",
              "عينات غير كافية للإفصاح",
            )}
          </p>
        )}
        {!!buckets.length && (
          <>
            <div className="status-hour-window">
              <span>{text("统计时段", "Time window", "الفترة الإحصائية")}</span>
              <strong>{title} · UTC</strong>
              <bdi>
                {utc(buckets[0].from)} →{" "}
                {utc(buckets[buckets.length - 1].until)}
              </bdi>
            </div>
            <div className="status-hour-chart">
              <div className="status-hour-axis" aria-hidden="true">
                <span>100%</span>
                <span>0%</span>
              </div>
              <div
                className="status-hour-bars"
                dir="ltr"
                role="group"
                aria-label={text(
                  "逐小时请求成功率",
                  "Hourly request success rate",
                  "نسبة نجاح الطلبات بالساعة",
                )}
              >
                {buckets.map((hour, index) => {
                  const missing =
                    hour.insufficient_data ||
                    !hour.total_requests ||
                    hour.success_rate == null;
                  const rate = missing ? null : hour.success_rate;
                  return (
                    <button
                      key={hour.from}
                      type="button"
                      aria-pressed={selected?.from === hour.from}
                      aria-label={`${utc(hour.from)} UTC · ${missing ? insufficient : percent(rate)} · ${hour.total_requests}`}
                      title={`${utc(hour.from)} UTC · ${missing ? insufficient : percent(rate)}`}
                      onClick={() => setSelectedHour(hour.from)}
                    >
                      <i
                        aria-hidden="true"
                        style={{
                          height: `${rate == null ? 100 : Math.max(3, rate * 100)}%`,
                        }}
                        data-state={
                          rate == null
                            ? "unknown"
                            : rate >= 0.999
                              ? "operational"
                              : rate >= 0.99
                                ? "warning"
                                : "degraded"
                        }
                      />
                      {index % 4 === 0 && (
                        <small aria-hidden="true">
                          {utc(hour.from).slice(-5)}
                        </small>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
            {selected && (
              <div className="status-hour-selected" role="status">
                <bdi>
                  {utc(selected.from)} → {utc(selected.until)} UTC
                </bdi>
                <strong>
                  {selected.insufficient_data || !selected.total_requests
                    ? insufficient
                    : percent(selected.success_rate)}
                </strong>
                <p>
                  {text("请求", "Requests", "الطلبات")}{" "}
                  {selected.total_requests} ·{" "}
                  {text("平均耗时", "Average duration", "متوسط المدة")}{" "}
                  {selected.avg_duration_ms ?? "—"} ms
                </p>
                {(selected.insufficient_data || !selected.total_requests) && (
                  <p>
                    {text(
                      "该时段样本不足，无法判断服务是否正常。",
                      "This window has insufficient samples to determine service health.",
                      "لا تحتوي هذه الفترة على عينات كافية لتحديد سلامة الخدمة.",
                    )}
                  </p>
                )}
              </div>
            )}
          </>
        )}
        <details className="status-hour-evidence">
          <summary>
            {text(
              "统计说明与小时明细",
              "Statistics notes and hourly details",
              "ملاحظات الإحصاءات والتفاصيل بالساعة",
            )}
          </summary>
          <dl className="status-observation-metrics">
            <div>
              <dt>
                {text(
                  "近十五分钟请求 / 成功率",
                  "15-minute requests / success rate",
                  "طلبات 15 دقيقة / النجاح",
                )}
              </dt>
              <dd>
                {model.recent_15m
                  ? `${model.recent_15m.total_requests} / ${percent(model.recent_15m.success_rate)}`
                  : unknown}
              </dd>
            </div>
            <div>
              <dt>
                {text(
                  "近二十四小时首词 P95（毫秒）",
                  "24h first-content P95 (ms)",
                  "P95 لأول محتوى خلال 24 ساعة (مللي ثانية)",
                )}
              </dt>
              <dd>
                {model.recent.first_content_samples === undefined
                  ? unknown
                  : `${model.recent.first_content_p95_ms ?? "—"} · ${model.recent.first_content_samples} ${text("有效样本", "valid samples", "عينات صالحة")}`}
              </dd>
            </div>
          </dl>
          {(model.recent.timing_scope === "legacy" ||
            model.recent.timing_scope === "mixed") && (
            <p>
              {text(
                "耗时包含历史计时口径；不能直接与新口径的端到端耗时比较。",
                "Timing includes legacy measurements and is not directly comparable to new end-to-end timing.",
                "تتضمن المدة قياسات تاريخية لا تقارن مباشرة بالتوقيت الجديد من البداية إلى النهاية.",
              )}
            </p>
          )}
          <p>
            {text(
              "首词仅使用成功流式请求的实际观测；不以总耗时代替。小时桶按 UTC，首尾桶可能不足一小时，无样本不判为正常。",
              "First content uses observed successful streaming requests, separately from total duration. Hourly buckets use UTC; edge buckets may be partial. No samples do not imply health.",
              "يستخدم أول محتوى طلبات البث الناجحة المرصودة، منفصلًا عن المدة الكلية. الحاويات بالساعة UTC وقد تكون الطرفية جزئية؛ غياب العينات لا يعني السلامة.",
            )}
          </p>
          {model.hours ? (
            <div
              className="status-hourly-scroll"
              tabIndex={0}
              role="region"
              aria-label={text(
                "小时请求趋势",
                "Hourly request trend",
                "اتجاه الطلبات بالساعة",
              )}
            >
              <table>
                <caption>
                  {text(
                    "近二十四小时 · UTC",
                    "Last 24 hours · UTC",
                    "آخر 24 ساعة · UTC",
                  )}
                </caption>
                <thead>
                  <tr>
                    {[
                      "UTC",
                      text("请求", "Requests", "الطلبات"),
                      text("成功率", "Success rate", "النجاح"),
                      text(
                        "平均耗时（毫秒）",
                        "Average duration (ms)",
                        "متوسط المدة (مللي ثانية)",
                      ),
                    ].map((label) => (
                      <th key={label}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {model.hours.map((hour) => (
                    <tr key={hour.from}>
                      <td>
                        <time
                          dateTime={new Date(hour.from * 1000).toISOString()}
                        >
                          {new Date(hour.from * 1000)
                            .toISOString()
                            .slice(5, 16)
                            .replace("T", " ")}
                        </time>
                      </td>
                      <td>{hour.total_requests}</td>
                      <td>
                        <span className="status-hour-rate">
                          {hour.success_rate !== null && (
                            <i
                              style={{
                                width: `${Math.max(0, Math.min(100, hour.success_rate * 100))}%`,
                              }}
                              aria-hidden="true"
                            />
                          )}
                          <bdi>{percent(hour.success_rate)}</bdi>
                        </span>
                      </td>
                      <td>{hour.avg_duration_ms ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>{unknown}</p>
          )}
        </details>
      </Modal>
    </div>
  );
}
