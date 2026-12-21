import { useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import type { Language } from "../config/placeholders";
import { Modal } from "../components/ui/overlay";
import { Button } from "../components/ui/button";
import { useModelQuality } from "../lib/api/model-quality";
import { plazaText } from "../lib/workspace-models";
import {
  qualityBand,
  qualityDates,
  qualityHour,
  qualityLogsURL,
  qualityRate,
  type QualityBand,
} from "../lib/model-quality";
import "./model-quality-dialog.css";

export interface ModelQualityTarget {
  model: string;
  group: string;
  at: number;
}
export function ModelQualityDialog({
  target,
  lang,
  onClose,
}: {
  target: ModelQualityTarget;
  lang: Language;
  onClose: () => void;
}) {
  const text = plazaText(lang);
  const [date, setDate] = useState(
    new Date(target.at * 1000).toISOString().slice(0, 10),
  );
  const [selected, setSelected] = useState(
    new Date(target.at * 1000).getUTCHours(),
  );
  const query = useModelQuality(target.model, target.group, date);
  const view = query.isError || query.isPending ? undefined : query.data;
  const hour = view?.hours[selected];
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const labels: Record<QualityBand, string> = {
    good: text("正常", "Healthy", "طبيعي"),
    fair: text("成功率下降", "Reduced success rate", "انخفاض النجاح"),
    poor: text("服务受影响", "Service affected", "الخدمة متأثرة"),
    unknown: text("数据不足", "Insufficient data", "بيانات غير كافية"),
    future: text("时段未结束", "Hour not completed", "الساعة لم تنتهِ"),
  };
  const band = hour ? qualityBand(hour) : "unknown";
  const keys = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = Math.max(
      0,
      (view?.hours.filter((h) => h.completed).length ?? 24) - 1,
    );
    const next =
      event.key === "ArrowRight"
        ? index + 1
        : event.key === "ArrowLeft"
          ? index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : -1;
    if (["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const node = buttons.current[Math.max(0, Math.min(last, next))];
      if (node && !node.disabled) {
        node.focus();
        node.click();
      }
    }
  };
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`${target.model} · ${date}`}
      description={`${target.group} · UTC`}
      className="model-quality-dialog"
      size="wide"
    >
      <div className="mqd-controls">
        <label>
          {text("统计时段", "Statistics date", "تاريخ الإحصاءات")}
          <select
            value={date}
            onChange={(event) => {
              setDate(event.target.value);
              setSelected(
                event.target.value === view?.last_date
                  ? Math.max(
                      0,
                      new Date(view.generated_at * 1000).getUTCHours() - 1,
                    )
                  : 23,
              );
            }}
          >
            {(view ? qualityDates(view) : [date]).map((day) => (
              <option key={day} value={day}>
                {day}
              </option>
            ))}
          </select>
        </label>
        <div>
          <bdi>{date}</bdi> ·{" "}
          {view
            ? view.overall.total_requests
              ? qualityRate(view.overall.success_rate)
              : labels.unknown
            : query.isError
              ? text("读取失败", "Read failed", "تعذر القراءة")
              : text("加载中…", "Loading…", "جارٍ التحميل…")}
        </div>
      </div>
      <div className="mqd-caption">
        <span>
          {text(
            "每格一小时；当天尚未结束的小时不显示色块。",
            "One bar per hour; unfinished hours remain blank.",
            "كل عمود ساعة؛ الساعات غير المنتهية تبقى فارغة.",
          )}
        </span>
        <span>
          {text("时段请求成功率", "Request success rate", "معدل نجاح الطلبات")}:{" "}
          {view
            ? view.overall.total_requests
              ? qualityRate(view.overall.success_rate)
              : labels.unknown
            : "—"}
        </span>
      </div>
      <div
        className="mqd-legend"
        aria-label={text("成功率分档", "Success rate bands", "فئات النجاح")}
      >
        <span>{text("成功率分档", "Success bands", "فئات النجاح")}</span>
        <span>
          <i data-band="good" /> ≥ 99.9%
        </span>
        <span>
          <i data-band="fair" /> 99% ≤{" "}
          <bdi>{text("成功率", "rate", "النجاح")}</bdi> &lt; 99.9%
        </span>
        <span>
          <i data-band="poor" /> &lt; 99%
        </span>
        <span>
          <i data-band="unknown" /> {labels.unknown}
        </span>
      </div>
      <p className="mqd-events">
        {text(
          "暂未提供按模型与分组确认的事件记录；没有公告不等于没有异常。",
          "Model/group event records are not provided; no announcement does not imply no incident.",
          "لا تتوفر سجلات أحداث مؤكدة للنموذج والمجموعة؛ غياب الإعلان لا ينفي وجود مشكلة.",
        )}
      </p>
      {query.isError ? (
        <div className="mqd-error" role="alert">
          <p>
            {text(
              "小时统计读取失败，旧数据已隐藏。",
              "Hourly statistics could not be read. Previous data is hidden.",
              "تعذرت قراءة إحصاءات الساعة. أُخفيت البيانات السابقة.",
            )}
          </p>
          <Button size="small" onClick={() => void query.refetch()}>
            {text("重试", "Retry", "أعد المحاولة")}
          </Button>
        </div>
      ) : !view ? (
        <div className="mqd-loading" role="status">
          {text(
            "正在读取小时统计…",
            "Loading hourly statistics…",
            "جارٍ تحميل الإحصاءات…",
          )}
        </div>
      ) : (
        <>
          <div
            className="mqd-chart-scroll"
            role="region"
            aria-label={text(
              "小时成功率图",
              "Hourly success rate chart",
              "رسم النجاح بالساعة",
            )}
            tabIndex={0}
          >
            <div className="mqd-chart" dir="ltr">
              <div className="mqd-y-axis" aria-hidden="true">
                <span>100.00%</span>
                <span>0.00%</span>
              </div>
              <div
                className="mqd-bars"
                role="group"
                aria-label={text("选择小时", "Select hour", "اختر ساعة")}
              >
                {view.hours.map((h, index) => (
                  <button
                    key={h.from}
                    ref={(node) => {
                      buttons.current[index] = node;
                    }}
                    type="button"
                    aria-pressed={selected === index}
                    aria-label={`${qualityHour(h.from)}–${qualityHour(h.until)} UTC · ${labels[qualityBand(h)]} · ${qualityRate(h.success_rate)}`}
                    title={`${qualityHour(h.from)}–${qualityHour(h.until)} UTC · ${labels[qualityBand(h)]} · ${qualityRate(h.success_rate)}`}
                    data-band={qualityBand(h)}
                    disabled={!h.completed}
                    onClick={() => setSelected(index)}
                    onKeyDown={(event) => keys(event, index)}
                  >
                    <i
                      style={{
                        height:
                          h.success_rate === null
                            ? "100%"
                            : `${Math.max(2, h.success_rate * 100)}%`,
                      }}
                      aria-hidden="true"
                    />
                  </button>
                ))}
              </div>
              <div className="mqd-x-axis" aria-hidden="true">
                {[0, 4, 8, 12, 16, 20].map((h) => (
                  <span key={h}>{String(h).padStart(2, "0")}:00</span>
                ))}
              </div>
            </div>
          </div>
          {hour && (
            <section
              className="mqd-detail"
              aria-label={text(
                "所选时段详情",
                "Selected hour details",
                "تفاصيل الساعة المحددة",
              )}
              aria-live="polite"
            >
              <div className="mqd-detail-heading">
                <bdi>
                  {qualityHour(hour.from)} · {labels[band]}
                </bdi>
              </div>
              <div className="mqd-range-row">
                <bdi className="mqd-range">
                  {qualityHour(hour.from)}–{qualityHour(hour.until)} · UTC
                </bdi>
                <span className="mqd-detail-badge" data-band={band}>
                  {labels[band]} · {qualityRate(hour.success_rate)}
                </span>
              </div>
              <p>
                {band === "unknown"
                  ? text(
                      "该时段样本不足，无法判断服务是否正常。请结合自己的调用明细排查。",
                      "There are not enough samples to assess service health. Check your own request details.",
                      "العينات غير كافية لتقييم الخدمة. راجع تفاصيل طلباتك.",
                    )
                  : band === "future"
                    ? text(
                        "该小时尚未结束，统计将在时段结束后显示。",
                        "This hour has not ended. Statistics appear after it completes.",
                        "لم تنتهِ هذه الساعة. تظهر الإحصاءات بعد انتهائها.",
                      )
                    : text(
                        `已记录 ${hour.total_requests} 次请求，成功 ${hour.success_count} 次，失败 ${hour.failed_count} 次。`,
                        `${hour.total_requests} recorded requests: ${hour.success_count} successful, ${hour.failed_count} failed.`,
                        `${hour.total_requests} طلبًا مسجلًا: ${hour.success_count} ناجح، ${hour.failed_count} فاشل.`,
                      )}
              </p>
              <Link
                to={qualityLogsURL(target.model, target.group, hour)}
                onClick={onClose}
              >
                {text(
                  "查看我的调用明细",
                  "View my request details",
                  "عرض تفاصيل طلباتي",
                )}
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </section>
          )}
          <p className="sr-only">
            {text(
              "统计为 UTC、按请求记录时间归档，仅含当前资源范围内已确认分组的上游终态请求，不包含无法归组的历史记录。",
              "UTC, by recorded request time; completed upstream requests with confirmed historical groups in the current resource scope. Unattributed legacy records are excluded.",
              "بتوقيت UTC وفق وقت تسجيل الطلب، وللطلبات النهائية ذات المجموعة التاريخية المؤكدة ضمن الموارد الحالية. السجلات القديمة غير المنسوبة مستبعدة.",
            )}
          </p>
        </>
      )}
    </Modal>
  );
}
