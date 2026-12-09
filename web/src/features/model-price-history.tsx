import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { apiGet } from "../lib/api/http";
import { useSessionQueryIdentity } from "../lib/system-access";
import { modelPriceChanges } from "../lib/model-price-history";
import { useSettingsText } from "./settings-text";
import { Button } from "../components/ui/button";

export function ModelPriceHistory({
  model,
  onCount,
}: {
  model: string;
  onCount?: (count: number | null) => void;
}) {
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const query = useQuery({
    queryKey: ["option-history", identity, "model", model],
    retry: false,
    staleTime: 0,
    queryFn: async ({ signal }) =>
      modelPriceChanges(
        await apiGet<unknown>("/api/option/history?limit=100", signal),
        model,
      ),
  });
  useEffect(() => {
    onCount?.(query.isError || !query.data ? null : query.data.length);
  }, [query.data, query.isError, onCount]);
  const labels: Record<string, string> = {
    model_billing_policies: text(
      "视频计费契约",
      "Video billing contract",
      "عقد فوترة الفيديو",
    ),
    model_ratio: text(
      "输入基准 USD/百万词元",
      "Input base USD/M tokens",
      "أساس الإدخال دولار/مليون رمز",
    ),
    completion_ratio: text(
      "输出/输入倍率",
      "Output/input ratio",
      "معامل الإخراج/الإدخال",
    ),
    model_price: text("按次 USD/请求", "Per request USD", "دولار لكل طلب"),
    model_price_expr: text("计费表达式", "Billing expression", "تعبير الفوترة"),
  };
  return (
    <section className="sm-price-history">
      <p className="sm-panel-note">
        {text(
          "仅核对最近 100 条配置记录中的本模型基准价变更，不代表完整价格历史；官方参考价与时段规则分别维护。",
          "This model's base-price changes among the latest 100 configuration records; not a complete price history. Official references and time rules are maintained separately.",
          "تغييرات السعر الأساسي لهذا النموذج ضمن أحدث 100 سجل إعدادات؛ ليست سجلاً كاملاً. تُدار المراجع الرسمية وقواعد الوقت منفصلة.",
        )}
      </p>
      {query.isPending ? (
        <p role="status">
          {text(
            "正在读取价格记录…",
            "Loading price records…",
            "جارٍ تحميل سجلات الأسعار…",
          )}
        </p>
      ) : query.isError ? (
        <p role="alert">
          {text(
            "价格记录读取失败。",
            "Price records unavailable.",
            "سجلات الأسعار غير متاحة.",
          )}{" "}
          <Button onClick={() => void query.refetch()}>
            {text("重试", "Retry", "إعادة المحاولة")}
          </Button>
        </p>
      ) : query.data.length ? (
        <ol>
          {query.data.map((row) => (
            <li key={row.id}>
              <small>
                {new Date(row.createdAt * 1000)
                  .toISOString()
                  .replace("T", " ")
                  .slice(0, 16)}{" "}
                UTC · v{row.version}
              </small>
              <strong>{labels[row.key]}</strong>
              <p>
                <bdi>{row.before}</bdi> → <bdi>{row.after}</bdi>
              </p>
            </li>
          ))}
        </ol>
      ) : (
        <p>
          {text(
            "最近记录中暂无本模型基准价变更。",
            "No base-price changes for this model in the recent records.",
            "لا توجد تغييرات للسعر الأساسي لهذا النموذج في السجلات الحديثة.",
          )}
        </p>
      )}
    </section>
  );
}
