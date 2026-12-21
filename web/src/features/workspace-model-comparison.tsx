import { Link } from "react-router-dom";
import { Modal } from "../components/ui/overlay";
import { Button } from "../components/ui/button";
import { usePlazaModels } from "../lib/api/plaza";
import type { Language } from "../config/placeholders";
import { formatTokenCount } from "../lib/token-count";
import {
  modelTypeLabel,
  plazaText,
  compactPlazaRate,
} from "../lib/workspace-models";
import {
  WorkspaceModalities,
  WorkspaceModelPrice,
} from "./workspace-model-card";

export function WorkspaceModelComparison({
  ids,
  group,
  lang,
  onClose,
  onRemove,
  detailURL,
  state,
}: {
  ids: string[];
  group: string;
  lang: Language;
  onClose: () => void;
  onRemove: (id: string) => void;
  detailURL: (id: string) => string;
  state: unknown;
}) {
  const text = plazaText(lang),
    query = usePlazaModels(
      { ids: JSON.stringify(ids), group: group || undefined, page_size: 4 },
      ids.length >= 2,
      true,
    );
  const items =
    !query.isError && !query.isPending && !query.isFetching
      ? query.data?.items
      : undefined;
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      size="wide"
      className="mwp-comparison-dialog"
      title={text("模型对比", "Compare models", "مقارنة النماذج")}
      description={text(
        `当前分组 ${group || "—"} · 最多 4 个模型，报价已包含适用倍率；实际调用仍受密钥授权约束。`,
        `Group ${group || "—"} · Up to 4 models. Quotes include applicable multipliers; key permissions still apply.`,
        `المجموعة ${group || "—"} · حتى 4 نماذج. الأسعار تشمل المعاملات وتبقى صلاحيات المفتاح مطلوبة.`,
      )}
      footer={
        <Button onClick={onClose}>{text("关闭", "Close", "إغلاق")}</Button>
      }
    >
      {ids.length < 2 ? (
        <p role="status">
          {text(
            "请至少选择两个模型。",
            "Select at least two models.",
            "اختر نموذجين على الأقل.",
          )}
        </p>
      ) : query.isError ? (
        <div role="alert">
          <p>
            {text(
              "对比报价读取失败，旧数据已隐藏。",
              "Comparison quotes unavailable; cached data is hidden.",
              "أسعار المقارنة غير متاحة؛ أُخفيت البيانات السابقة.",
            )}
          </p>
          <Button onClick={() => void query.refetch()}>
            {text("重试", "Retry", "أعد المحاولة")}
          </Button>
        </div>
      ) : !items ? (
        <p role="status">
          {text(
            "正在重新读取当前分组报价…",
            "Refreshing quotes for this group…",
            "جارٍ تحديث أسعار هذه المجموعة…",
          )}
        </p>
      ) : (
        <div
          className="mwp-comparison-scroll"
          role="region"
          tabIndex={0}
          aria-label={text(
            "模型对比，可横向滚动",
            "Model comparison, horizontally scrollable",
            "مقارنة النماذج قابلة للتمرير أفقيًا",
          )}
        >
          <table>
            <caption className="sr-only">
              {text(
                "当前分组模型与报价对比",
                "Model and price comparison for this group",
                "مقارنة النماذج والأسعار لهذه المجموعة",
              )}
            </caption>
            <thead>
              <tr>
                <th scope="col">{text("项目", "Attribute", "الخاصية")}</th>
                {ids.map((id) => (
                  <th scope="col" key={id}>
                    <Link to={detailURL(id)} state={state}>
                      {items.find((row) => row.id === id)?.name || id}
                    </Link>
                    <button
                      type="button"
                      onClick={() => onRemove(id)}
                      aria-label={text(
                        `移出对比 ${id}`,
                        `Remove ${id}`,
                        `إزالة ${id}`,
                      )}
                    >
                      ×
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                "type",
                "modalities",
                "context",
                "price",
                "cache",
                "availability",
              ].map((kind) => (
                <tr key={kind}>
                  <th scope="row">
                    {
                      {
                        type: text("调用类型", "Call type", "نوع الاستدعاء"),
                        modalities: text(
                          "输入 / 输出",
                          "Input / output",
                          "الإدخال / الإخراج",
                        ),
                        context: text("上下文", "Context", "السياق"),
                        price: text(
                          "报价（美元）",
                          "Price (USD)",
                          "السعر (دولار)",
                        ),
                        cache: text(
                          "缓存读 / 写（美元 / 百万）",
                          "Cache read / write (USD / 1M)",
                          "قراءة / كتابة الذاكرة (دولار / مليون)",
                        ),
                        availability: text("可用性", "Availability", "التوفر"),
                      }[kind]
                    }
                  </th>
                  {ids.map((id) => {
                    const row = items.find((item) => item.id === id);
                    return (
                      <td key={id}>
                        {!row ? (
                          text(
                            "模型未上架或不可见",
                            "Model unlisted or hidden",
                            "النموذج غير منشور أو مخفي",
                          )
                        ) : kind === "type" ? (
                          modelTypeLabel(row.model_type, lang)
                        ) : kind === "modalities" ? (
                          <WorkspaceModalities
                            input={row.input_modalities}
                            output={row.output_modalities}
                            lang={lang}
                          />
                        ) : kind === "context" ? (
                          row.context_length > 0 ? (
                            <bdi>{formatTokenCount(row.context_length)}</bdi>
                          ) : (
                            "—"
                          )
                        ) : kind === "price" ? (
                          <WorkspaceModelPrice row={row} lang={lang} />
                        ) : kind === "cache" ? (
                          row.is_available &&
                          row.pricing.mode === "per_token" ? (
                            <bdi dir="ltr">
                              {compactPlazaRate(row.pricing.cache_read_per_m)} /{" "}
                              {compactPlazaRate(row.pricing.cache_write_per_m)}
                            </bdi>
                          ) : (
                            "—"
                          )
                        ) : row.is_available ? (
                          text(
                            "当前分组可用",
                            "Available in this group",
                            "متاح في هذه المجموعة",
                          )
                        ) : (
                          text(
                            "当前分组不可用",
                            "Unavailable in this group",
                            "غير متاح في هذه المجموعة",
                          )
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
