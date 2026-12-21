import { Link } from "react-router-dom";
import {
  Copy,
  Image,
  AudioLines,
  Video,
  Star,
  Plus,
  Check,
} from "lucide-react";
import type { PlazaRow } from "../lib/api/plaza";
import type { Language } from "../config/placeholders";
import { useCatalogDetailTarget } from "../components/use-catalog-detail-target";
import { formatTokenCount } from "../lib/token-count";
import { TimePricingNote } from "../components/time-pricing-note";
import { copyText } from "./code-example";
import {
  compactPlazaRate,
  modalityLabel,
  modelTypeLabel,
  plazaText,
  workspaceQuote,
} from "../lib/workspace-models";
import { plazaUnavailableCopy } from "../lib/plaza-pricing";
import { useModelQuality } from "../lib/api/model-quality";
import { qualityBand, qualityHour, qualityRate } from "../lib/model-quality";
import { publicStatusPeriodRate } from "../lib/public-status";

export function WorkspaceVendorMark({
  vendor,
  label,
}: {
  vendor: string;
  label?: string;
}) {
  const slug = vendor.toLowerCase(),
    letters: Record<string, string> = {
      deepseek: "D",
      doubao: "D",
      bytedance: "D",
      openai: "O",
      glm: "G",
      zai: "G",
      kimi: "K",
      moonshot: "K",
      qwen: "Q",
    };
  return (
    <span
      className="mwp-vendor-mark"
      data-accent={
        slug === "openai" ? "green" : slug === "qwen" ? "pink" : "brand"
      }
      aria-hidden="true"
    >
      {(letters[slug] ?? (label || vendor).trim().slice(0, 1).toUpperCase()) ||
        "?"}
    </span>
  );
}

export function WorkspaceModelPrice({
  row,
  lang,
}: {
  row: PlazaRow;
  lang: Language;
}) {
  const text = plazaText(lang),
    quote = workspaceQuote(row);
  return (
    <div className="mwp-price" data-price-kind={quote.kind}>
      {quote.kind === "reference" && (
        <span className="mwp-reference-label">
          {text("参考价", "Reference price", "سعر مرجعي")}
        </span>
      )}
      {quote.mode === "tokens" ? (
        <div className="mwp-price-axes">
          {[
            [text("输入", "Input", "إدخال"), quote.input],
            [text("输出", "Output", "إخراج"), quote.output],
          ].map(([label, value]) => (
            <div key={String(label)}>
              <span>{label}</span>
              <bdi dir="ltr" title={String(value ?? "—")}>
                <strong>{compactPlazaRate(value as number | null)}</strong>
                <small>
                  {text(" / 百万词元", " / 1M tokens", " / مليون رمز")}
                </small>
              </bdi>
            </div>
          ))}
        </div>
      ) : quote.mode === "request" ? (
        <div className="mwp-price-axes">
          <div>
            <span>{text("按次", "Per request", "لكل طلب")}</span>
            <bdi dir="ltr">
              <strong>{compactPlazaRate(quote.amount)}</strong>
            </bdi>
          </div>
        </div>
      ) : quote.mode === "conditional" ? (
        <div className="mwp-conditional-price">
          <span>{text("条件计价", "Conditional pricing", "تسعير مشروط")}</span>
          <strong>
            {text(
              "按规格或实际用量",
              "By specification or usage",
              "حسب المواصفات أو الاستخدام",
            )}
          </strong>
        </div>
      ) : (
        <span className="mwp-no-price">
          {text(
            "暂无当前分组报价",
            "No offer for this group",
            "لا سعر لهذه المجموعة",
          )}
        </span>
      )}
      {row.pricing.time_pricing && quote.kind === "platform" && (
        <TimePricingNote value={row.pricing.time_pricing} compact />
      )}
    </div>
  );
}

export function WorkspaceModalities({
  input,
  output,
  lang,
}: {
  input?: string[];
  output?: string[];
  lang: Language;
}) {
  const text = plazaText(lang);
  const icons = (values: string[] | undefined) =>
    values?.length ? (
      values.map((value) => (
        <span
          className="mwp-modality-icon"
          role="img"
          key={value}
          title={modalityLabel(value, lang)}
          aria-label={modalityLabel(value, lang)}
        >
          {value === "text" ? (
            <b aria-hidden="true">T</b>
          ) : value === "image" ? (
            <Image size={14} aria-hidden="true" />
          ) : value === "audio" ? (
            <AudioLines size={14} aria-hidden="true" />
          ) : value === "video" ? (
            <Video size={14} aria-hidden="true" />
          ) : (
            <bdi>{modalityLabel(value, lang)}</bdi>
          )}
        </span>
      ))
    ) : (
      <span
        title={text(
          "模态元数据未确认",
          "Modality metadata unconfirmed",
          "بيانات الوسائط غير مؤكدة",
        )}
      >
        —
      </span>
    );
  return (
    <div className="mwp-modalities">
      <span>{text("输入", "Input", "إدخال")}</span>
      {icons(input)}
      <span>{text("输出", "Output", "إخراج")}</span>
      {icons(output)}
    </div>
  );
}

export function WorkspaceModelCard({
  row,
  lang,
  detailURL,
  state,
  favorite,
  compared,
  onFavorite,
  onCompare,
  group,
  qualityHours,
  onQuality,
}: {
  row: PlazaRow;
  lang: Language;
  detailURL: string;
  state: unknown;
  favorite: boolean;
  compared: boolean;
  onFavorite: () => void;
  onCompare: () => void;
  group: string;
  qualityHours: number[];
  onQuality: (at: number) => void;
}) {
  const text = plazaText(lang),
    detailEvents = useCatalogDetailTarget();
  const unavailable = plazaUnavailableCopy(row.unavailable_reason, lang);
  const firstDate = new Date(qualityHours[0] * 1000).toISOString().slice(0, 10),
    lastDate = new Date(qualityHours.at(-1)! * 1000).toISOString().slice(0, 10);
  // Observe fetched dialog data without issuing per-card background requests.
  const firstQuality = useModelQuality(row.id, group, firstDate, false),
    lastQuality = useModelQuality(row.id, group, lastDate, false);
  const quality = qualityHours.map((at) =>
    [firstQuality, lastQuality]
      .flatMap((q) => (q.isError ? [] : (q.data?.hours ?? [])))
      .find((h) => h.from === at),
  );
  const known = quality.filter((h) => h !== undefined);
  const qualityLabel =
    known.length === 12 && known.some((h) => h.total_requests > 0)
      ? qualityRate(publicStatusPeriodRate(known))
      : known.some((h) => h.total_requests > 0)
        ? text("部分数据", "Partial data", "بيانات جزئية")
        : text("暂无数据", "No data", "لا بيانات");
  return (
    <article className="mwp-card" data-model-id={row.id} {...detailEvents}>
      <header className="mwp-card-heading">
        <WorkspaceVendorMark vendor={row.vendor} label={row.vendor_display} />
        <Link
          className="catalog-model-name mwp-model-name"
          to={detailURL}
          state={state}
          title={`${row.name} · ${row.id}`}
        >
          <h2>{row.name || row.id}</h2>
        </Link>
        <button
          className="mwp-copy"
          type="button"
          aria-label={text(
            `复制模型标识 ${row.id}`,
            `Copy model ID ${row.id}`,
            `نسخ معرف النموذج ${row.id}`,
          )}
          title={row.id}
          onClick={(event) => {
            event.stopPropagation();
            void copyText(
              row.id,
              text("已复制模型标识", "Model ID copied", "تم نسخ معرف النموذج"),
              text("复制失败", "Copy failed", "تعذر النسخ"),
            );
          }}
        >
          <Copy size={13} aria-hidden="true" />
        </button>
        <span
          className="mwp-availability"
          data-available={row.is_available}
          title={
            row.is_available
              ? text(
                  "当前所选分组可用，不代表已创建密钥或完成调用。",
                  "Available in the selected group; no key creation or request is implied.",
                  "متاح في المجموعة المحددة؛ لا يعني إنشاء مفتاح أو تنفيذ طلب.",
                )
              : unavailable?.detail
          }
        >
          <i aria-hidden="true" />
          {row.is_available
            ? text("可用", "Available", "متاح")
            : (unavailable?.status ??
              text("暂不可用", "Unavailable", "غير متاح"))}
        </span>
      </header>
      <div className="mwp-spec">
        <div className="mwp-badges">
          <span>{modelTypeLabel(row.model_type, lang)}</span>
          <span title={text("模型上下文", "Model context", "سياق النموذج")}>
            {row.context_length > 0
              ? `${formatTokenCount(row.context_length)} ${text("上下文", "context", "سياق")}`
              : text("上下文未确认", "Context unconfirmed", "السياق غير مؤكد")}
          </span>
        </div>
        <WorkspaceModalities
          input={row.input_modalities}
          output={row.output_modalities}
          lang={lang}
        />
      </div>
      <WorkspaceModelPrice row={row} lang={lang} />
      <footer className="mwp-card-footer">
        <button
          type="button"
          className="mwp-favorite"
          aria-label={text(
            `${favorite ? "取消收藏" : "收藏"} ${row.id}`,
            `${favorite ? "Unfavorite" : "Favorite"} ${row.id}`,
            `${favorite ? "إلغاء حفظ" : "حفظ"} ${row.id}`,
          )}
          aria-pressed={favorite}
          onClick={(event) => {
            event.stopPropagation();
            onFavorite();
          }}
        >
          <Star
            size={17}
            fill={favorite ? "currentColor" : "none"}
            aria-hidden="true"
          />
        </button>
        <button
          type="button"
          className="mwp-compare-add"
          aria-label={text(
            `${compared ? "移出对比" : "加入对比"} ${row.id}`,
            `${compared ? "Remove from comparison" : "Compare"} ${row.id}`,
            `${compared ? "إزالة من المقارنة" : "مقارنة"} ${row.id}`,
          )}
          aria-pressed={compared}
          onClick={(event) => {
            event.stopPropagation();
            onCompare();
          }}
        >
          {compared ? (
            <Check size={13} aria-hidden="true" />
          ) : (
            <Plus size={13} aria-hidden="true" />
          )}
          {text("对比", "Compare", "مقارنة")}
        </button>
        <button
          type="button"
          className="mwp-quality"
          disabled={!group}
          aria-haspopup="dialog"
          aria-label={text(
            `查看 ${row.id} 小时服务状态`,
            `View hourly service status for ${row.id}`,
            `عرض حالة الخدمة بالساعة للنموذج ${row.id}`,
          )}
          title={text(
            "点击方块查看所选分组的小时统计；灰色表示尚无已读取的有效数据。",
            "Select a bar for this group's hourly statistics. Gray means no confirmed data has been read.",
            "اختر عمودًا لإحصاءات المجموعة بالساعة. الرمادي يعني عدم قراءة بيانات مؤكدة.",
          )}
          onClick={(event) => {
            event.stopPropagation();
            const cell =
              event.target instanceof Element
                ? event.target.closest<HTMLElement>("[data-quality-at]")
                : null;
            onQuality(
              cell ? Number(cell.dataset.qualityAt) : qualityHours.at(-1)!,
            );
          }}
        >
          <span>
            <bdi>{text("12 小时", "12 hours", "12 ساعة")}</bdi>
            <span>{qualityLabel}</span>
          </span>
          <span className="mwp-quality-bars" aria-hidden="true">
            {qualityHours.map((at, index) => (
              <i
                key={at}
                data-quality-at={at}
                data-band={
                  quality[index] ? qualityBand(quality[index]) : "unknown"
                }
                title={`${new Date(at * 1000).toISOString().slice(0, 10)} ${qualityHour(at)} UTC · ${qualityRate(quality[index]?.success_rate)}`}
              />
            ))}
          </span>
        </button>
      </footer>
    </article>
  );
}
