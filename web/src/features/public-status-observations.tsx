import { useState } from "react";
import { Modal } from "../components/ui/overlay";
import { Button } from "../components/ui/button";
import type { PublicStatusModel } from "../lib/api/status";
import { useSettingsText } from "./settings-text";
import "./public-status-observations.css";

export function PublicStatusObservations({
  model,
}: {
  model: PublicStatusModel;
}) {
  const { text } = useSettingsText();
  const [open, setOpen] = useState(false);
  const [selectedHour, setSelectedHour] = useState<number>();
  const buckets = model.hours ?? [];
  const peak = Math.max(1, ...buckets.map((hour) => hour.total_requests));
  const selected = buckets.find((hour) => hour.from === selectedHour);
  const utc = (time: number) =>
    new Date(time * 1000).toISOString().slice(0, 16).replace("T", " ");
  const title = text("近 24 小时", "Last 24 hours", "آخر 24 ساعة");
  const unknown = text("未提供", "Not provided", "غير متاح");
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
        title={title}
        description={`${model.id} · UTC`}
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
        {!!buckets.length && (
          <>
            <p dir="ltr">
              {utc(buckets[0].from)} → {utc(buckets[buckets.length - 1].until)}{" "}
              UTC
            </p>
            <div
              className="status-hour-bars"
              dir="ltr"
              role="group"
              aria-label={text(
                "逐小时请求量",
                "Requests by hour",
                "الطلبات حسب الساعة",
              )}
            >
              {buckets.map((hour) => (
                <button
                  key={hour.from}
                  type="button"
                  aria-pressed={selectedHour === hour.from}
                  aria-label={`${utc(hour.from)} UTC · ${hour.total_requests} · ${percent(hour.success_rate)}`}
                  onClick={() => setSelectedHour(hour.from)}
                >
                  <i
                    aria-hidden="true"
                    style={{
                      height: `${Math.max(4, Math.round((hour.total_requests / peak) * 100))}%`,
                    }}
                    data-empty={!hour.total_requests}
                  />
                </button>
              ))}
            </div>
            {selected && (
              <p role="status">
                <bdi>
                  {utc(selected.from)} → {utc(selected.until)} UTC
                </bdi>{" "}
                · {text("请求", "Requests", "الطلبات")}{" "}
                {selected.total_requests} ·{" "}
                {text("成功率", "Success rate", "النجاح")}{" "}
                {percent(selected.success_rate)} ·{" "}
                {selected.avg_duration_ms ?? "—"} ms
              </p>
            )}
          </>
        )}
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
                      <time dateTime={new Date(hour.from * 1000).toISOString()}>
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
      </Modal>
    </div>
  );
}
