import type { ServerPricing } from "../lib/server-pricing";
import {
  formatStandardPrice,
  summarizeStandardPricing,
} from "../lib/standard-model-pricing";
import { useSettingsText } from "./settings-text";

export function StandardModelPriceCell({
  model,
  pricing,
  windows,
  scheduleUnknown,
  onEdit,
  writable,
}: {
  model: string;
  pricing: ServerPricing | undefined;
  windows: number;
  scheduleUnknown: boolean;
  onEdit: () => void;
  writable: boolean;
}) {
  const { text } = useSettingsText();
  const summary = summarizeStandardPricing(pricing, model);
  const unit = summary.unit;
  const mode =
    summary.kind === "token"
      ? text("按 token", "Per token", "لكل رمز")
      : summary.kind === "request"
        ? text("按次", "Per request", "لكل طلب")
        : ["unit", "matrix"].includes(summary.kind)
          ? text("按单位", "Per unit", "لكل وحدة")
          : summary.kind === "expression"
            ? text("按表达式", "Expression", "تعبير")
            : summary.kind === "auto"
              ? text(
                  "实际模型计费",
                  "Executed model rate",
                  "سعر النموذج المنفذ",
                )
              : summary.kind === "unpriced"
                ? text("待定价", "Awaiting pricing", "بانتظار التسعير")
                : text("价格未确认", "Unconfirmed pricing", "السعر غير مؤكد");
  const priceLine = (
    label: string,
    value: string | undefined,
    suffix: string,
    notBilled = false,
  ) => (
    <span className="sm-price-line" key={label}>
      {label} ·{" "}
      {notBilled ? (
        text("不计费", "Not billed", "غير مفوتر")
      ) : (
        <>
          <bdi>{formatStandardPrice(value)}</bdi> / {suffix}
        </>
      )}
    </span>
  );
  return (
    <button
      type="button"
      className="sm-standard-price"
      onClick={onEdit}
      disabled={!writable}
      aria-label={`${text("编辑标准定价", "Edit standard pricing", "تحرير السعر الأساسي")} ${model}`}
    >
      <span className="system-badges sm-price-badges">
        <span>{mode}</span>
        {pricing && pricing.version !== pricing.loaded_version && (
          <span className="sm-price-warning">
            {text("费率同步中", "Rates syncing", "الأسعار قيد المزامنة")}
          </span>
        )}
        {summary.cacheRatio !== undefined && (
          <span
            title={`${text("全局缓存输入倍率", "Global cached input ratio", "معامل الإدخال المخزن العام")} × ${summary.cacheRatio}`}
          >
            {text("缓存计价", "Cache pricing", "تسعير الذاكرة")}
          </span>
        )}
        {summary.kind === "token" && windows > 0 && (
          <span>{text("分时单价", "Window prices", "أسعار الفترات")}</span>
        )}
        {summary.kind === "token" && scheduleUnknown && (
          <span className="sm-price-warning">
            {text(
              "时段价未确认",
              "Window prices unknown",
              "أسعار الفترات غير مؤكدة",
            )}
          </span>
        )}
        {summary.cacheRatio === 1 && windows === 0 && !scheduleUnknown && (
          <span className="sm-price-warning">
            {text(
              "缓存读取同输入价",
              "Cache read at input rate",
              "قراءة الذاكرة بسعر الإدخال",
            )}
          </span>
        )}
        {(summary.kind === "matrix" || unit?.kind === "resolution") && (
          <span>{text("条件单价", "Conditional rates", "أسعار شرطية")}</span>
        )}
        {unit && ["count", "seconds"].includes(unit.kind) && (
          <span>{text("单位单价", "Unit rate", "سعر الوحدة")}</span>
        )}
        {unit?.kind === "fixed_seconds" && (
          <span>{text("组合计价", "Combined rates", "أسعار مركبة")}</span>
        )}
      </span>
      <span className="sm-price-lines">
        {summary.kind === "token" && (
          <>
            {priceLine(
              text("输入 token", "Input tokens", "رموز الإدخال"),
              summary.input,
              text("百万", "1M", "مليون"),
              summary.inputNotBilled,
            )}
            {priceLine(
              text("输出 token", "Output tokens", "رموز الإخراج"),
              summary.output,
              text("百万", "1M", "مليون"),
              summary.outputNotBilled,
            )}
          </>
        )}
        {summary.kind === "request" &&
          priceLine(
            text("请求", "Request", "طلب"),
            summary.price,
            text("次", "request", "طلب"),
          )}
        {unit?.kind === "seconds" &&
          priceLine(
            text("秒数", "Duration", "المدة"),
            unit.prices[0],
            text("秒", "second", "ثانية"),
          )}
        {unit?.kind === "count" &&
          priceLine(
            text("输出数量", "Outputs", "المخرجات"),
            unit.prices[0],
            text("个", "output", "مخرج"),
          )}
        {unit?.kind === "resolution" && (
          <>
            {priceLine(
              `≤ ${unit.threshold}px`,
              unit.prices[0],
              text("秒", "second", "ثانية"),
            )}
            {priceLine(
              `> ${unit.threshold}px`,
              unit.prices[1],
              text("秒", "second", "ثانية"),
            )}
          </>
        )}
        {unit?.kind === "fixed_seconds" && (
          <>
            {priceLine(
              text("基础费用", "Base charge", "رسم أساسي"),
              unit.prices[0],
              text("次", "request", "طلب"),
            )}
            {priceLine(
              text("秒数", "Duration", "المدة"),
              unit.prices[1],
              text("秒", "second", "ثانية"),
            )}
          </>
        )}
        {summary.matrix && (
          <span className="sm-price-line">
            {text("条件", "Conditions", "الشروط")} ·{" "}
            {Object.entries(summary.matrix)
              .map(([key, value]) =>
                value
                  ? `${{ priced: text("已定价", "priced", "مسعر"), free: text("免费", "free", "مجاني"), unpriced: text("待定价", "unpriced", "غير مسعر"), disabled: text("禁用", "disabled", "معطل") }[key as keyof typeof summary.matrix]} ${value}`
                  : "",
              )
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        {summary.kind === "expression" && (
          <span className="sm-price-expression" title={summary.expression}>
            {summary.expression}
          </span>
        )}
        {summary.kind === "auto" && (
          <span className="sm-price-line">
            {text(
              "按实际执行模型结算",
              "Billed by the executed model",
              "تحسب الرسوم حسب النموذج المنفذ",
            )}
          </span>
        )}
        {["unknown", "unpriced"].includes(summary.kind) && (
          <span className="sm-price-line">—</span>
        )}
      </span>
    </button>
  );
}
