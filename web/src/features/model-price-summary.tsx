import { Link } from "react-router-dom";
import { useServerPricing } from "../lib/api/pricing-options";
import { ownPrice, serverPricingMode } from "../lib/server-pricing";
import { useSettingsText } from "./settings-text";

export function ModelPriceSummary({ model }: { model: string }) {
  const { text } = useSettingsText();
  const query = useServerPricing(true);
  const data = query.isError ? undefined : query.data;
  const input = data && ownPrice(data.input, model);
  const completion = data && ownPrice(data.completion, model);
  const mode = data && serverPricingMode(data, model);
  return (
    <section>
      <h3>
        {text("平台计费基准价", "Platform base price", "السعر الأساسي للمنصة")}
      </h3>
      {data ? (
        <dl className="sm-references">
          {mode === "expression" ? (
            <div>
              <dt>{text("计费方式", "Billing mode", "طريقة الفوترة")}</dt>
              <dd>{text("表达式计价", "Expression", "تعبير")}</dd>
            </div>
          ) : mode === "per_request" ? (
            <div>
              <dt>
                {text("按次 USD/请求", "Per request USD", "دولار لكل طلب")}
              </dt>
              <dd>${ownPrice(data.perRequest, model)}</dd>
            </div>
          ) : (
            <>
              <div>
                <dt>
                  {text(
                    "输入 USD/百万词元",
                    "Input USD/M tokens",
                    "الإدخال دولار/مليون رمز",
                  )}
                </dt>
                <dd>{input === undefined ? "—" : `$${input}`}</dd>
              </div>
              <div>
                <dt>
                  {text(
                    "输出 USD/百万词元",
                    "Output USD/M tokens",
                    "الإخراج دولار/مليون رمز",
                  )}
                </dt>
                <dd>
                  {input === undefined || completion === undefined
                    ? "—"
                    : `$${Number((input * completion).toPrecision(12))}`}
                </dd>
              </div>
            </>
          )}
        </dl>
      ) : (
        <p role={query.isError ? "alert" : "status"}>
          {text(
            "正在读取计费价格，或暂时无法确认。",
            "Billing prices are loading or unavailable.",
            "أسعار الفوترة قيد التحميل أو غير متاحة.",
          )}
        </p>
      )}
      <p>
        {text(
          "最终费用按密钥分组及请求时匹配的费率结算。",
          "Final charges use the key's group and rates matched at request time.",
          "تُحسب الرسوم النهائية حسب مجموعة المفتاح والأسعار المطابقة وقت الطلب.",
        )}
      </p>
      <Link to="/admin?tab=pricing">
        {text("编辑平台定价", "Edit platform pricing", "تحرير أسعار المنصة")}
      </Link>
    </section>
  );
}
