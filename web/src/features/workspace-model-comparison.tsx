import { useState } from "react";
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
  onReplace,
  detailURL,
  state,
}: {
  ids: string[];
  group: string;
  lang: Language;
  onClose: () => void;
  onRemove: (id: string) => void;
  onReplace: (id: string, replacement: string) => void;
  detailURL: (id: string) => string;
  state: unknown;
}) {
  const text = plazaText(lang),
    query = usePlazaModels(
      { ids: JSON.stringify(ids), group: group || undefined, page_size: 4 },
      ids.length >= 2,
      true,
    );
  const [replacing, setReplacing] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const options = usePlazaModels(
    { q: filter.trim() || undefined, group: group || undefined, page_size: 12 },
    !!replacing,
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
      {replacing && (
        <div className="mwp-compare-picker">
          <label>
            {text("搜索替换模型", "Find a replacement", "البحث عن نموذج بديل")}{" "}
            <input
              className="input"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </label>
          <Button size="small" onClick={() => setReplacing(null)}>
            {text("取消替换", "Cancel replacement", "إلغاء الاستبدال")}
          </Button>
          <div aria-live="polite">
            {options.isError
              ? text("目录暂不可用", "Catalog unavailable", "الدليل غير متاح")
              : options.isFetching
                ? text("正在查找", "Searching", "جارٍ البحث")
                : options.data?.items
                    .filter((item) => !ids.includes(item.id))
                    .map((item) => (
                      <Button
                        key={item.id}
                        size="small"
                        onClick={() => {
                          onReplace(replacing, item.id);
                          setReplacing(null);
                        }}
                      >
                        {item.name} · <bdi>{item.id}</bdi>
                      </Button>
                    ))}
          </div>
        </div>
      )}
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
                      onClick={() => {
                        setReplacing(id);
                        setFilter("");
                      }}
                    >
                      {text("更换", "Replace", "استبدال")}
                    </button>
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
                "protocols",
                "tags",
                "maxOutput",
                "context",
                "price",
                "cache",
                "cache5m",
                "cache1h",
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
                        protocols: text("协议", "Protocols", "البروتوكولات"),
                        tags: text("用途", "Uses", "الاستخدامات"),
                        maxOutput: text("最大输出", "Max output", "أقصى إخراج"),
                        cache5m: text(
                          "5 分钟缓存写入（美元 / 百万）",
                          "5-minute cache write (USD / 1M)",
                          "تخزين 5 دقائق (دولار / مليون)",
                        ),
                        cache1h: text(
                          "1 小时缓存写入（美元 / 百万）",
                          "1-hour cache write (USD / 1M)",
                          "تخزين ساعة (دولار / مليون)",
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
                        ) : kind === "protocols" ? (
                          row.protocols.join(" · ") || "—"
                        ) : kind === "tags" ? (
                          row.tags.join(" · ") || "—"
                        ) : kind === "maxOutput" ? (
                          row.max_output > 0 ? (
                            formatTokenCount(row.max_output)
                          ) : (
                            "—"
                          )
                        ) : kind === "cache5m" || kind === "cache1h" ? (
                          row.is_available &&
                          row.pricing.mode === "per_token" ? (
                            compactPlazaRate(
                              kind === "cache5m"
                                ? row.pricing.cache_write_5m_per_m
                                : row.pricing.cache_write_1h_per_m,
                            )
                          ) : (
                            "—"
                          )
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
