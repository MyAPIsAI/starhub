import { useState } from "react";
import { useServerPricing } from "../lib/api/pricing-options";
import { useServiceGroupCatalog } from "../lib/api/service-group";
import {
  hasServerModelPricing,
  ownPrice,
  serverPricingMode,
} from "../lib/server-pricing";
import {
  estimateModelBaseNano,
  estimateRequestBaseNano,
} from "../lib/model-base-estimate";
import { formatMoney } from "../lib/money";
import { useSettingsText } from "./settings-text";

export function ModelBasePriceEstimate({ model }: { model: string }) {
  const { text } = useSettingsText();
  const pricing = useServerPricing(true),
    groups = useServiceGroupCatalog(true);
  const [group, setGroup] = useState("");
  const [input, setInput] = useState("12000"),
    [output, setOutput] = useState("800");
  const data = pricing.isError ? undefined : pricing.data;
  const available = groups.isError
    ? []
    : (groups.data?.groups.filter((row) => row.enabled) ?? []);
  const selected = available.find(
    (row) => row.group_id === (group || available[0]?.group_id),
  );
  const mode = data && serverPricingMode(data, model);
  let amount: string | undefined;
  try {
    if (
      data &&
      selected &&
      !["myapis-auto", "veyra-auto"].includes(model) &&
      hasServerModelPricing(data, model)
    ) {
      if (mode === "per_request")
        amount = estimateRequestBaseNano(
          String(ownPrice(data.perRequest, model)),
          selected.multiplier,
        );
      if (mode === "per_token" && input !== "" && output !== "")
        amount = estimateModelBaseNano(
          String(ownPrice(data.input, model)),
          String(ownPrice(data.completion, model)),
          selected.multiplier,
          Number(input),
          Number(output),
        );
    }
  } catch {
    /* Incomplete inputs keep the estimate unknown. */
  }
  return (
    <section className="sm-price-estimate">
      <h3>{text("试算", "Estimate", "تقدير")}</h3>
      <div className="cm-form">
        <label>
          {text("分组", "Group", "المجموعة")}
          <select
            value={selected?.group_id ?? ""}
            onChange={(e) => setGroup(e.target.value)}
          >
            <option value="" disabled>
              {text("选择分组", "Select group", "اختر المجموعة")}
            </option>
            {available.map((row) => (
              <option key={row.group_id} value={row.group_id}>
                {row.name} × {row.multiplier}
              </option>
            ))}
          </select>
        </label>
        {mode !== "per_request" && (
          <>
            <label>
              {text("输入 Token（词元）", "Input tokens", "رموز الإدخال")}
              <input
                type="number"
                min="0"
                max="1000000000"
                step="1"
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
            </label>
            <label>
              {text("输出 Token（词元）", "Output tokens", "رموز الإخراج")}
              <input
                type="number"
                min="0"
                max="1000000000"
                step="1"
                value={output}
                onChange={(e) => setOutput(e.target.value)}
              />
            </label>
          </>
        )}
      </div>
      <output aria-live="polite">
        {text("基准费用估算", "Estimated base charge", "تقدير الرسوم الأساسية")}
        : {amount === undefined ? "—" : formatMoney(amount, "detail")}
      </output>
      <p>
        {text(
          "按已保存基准价 × 分组倍率试算，向上取整到纳美元；不含时段、缓存、音频及最低扣费规则，不代表最终账单。表达式和自动路由模型请按实际调用核对。",
          "Uses saved base prices × group multiplier, rounded up to nano-USD. Excludes time, cache, audio and minimum-charge rules; not a final bill. Verify expression and auto-routing models against actual calls.",
          "يستخدم الأسعار الأساسية المحفوظة × معامل المجموعة مع التقريب لأعلى إلى نانو دولار. يستثني الوقت والذاكرة والصوت والحد الأدنى؛ ليس فاتورة نهائية. تحقق من نماذج التعبير والتوجيه التلقائي عبر الاستدعاء الفعلي.",
        )}
      </p>
      {(pricing.isError || groups.isError) && (
        <p role="alert">
          {text(
            "价格或分组读取失败，试算不可用。",
            "Prices or groups unavailable; cannot estimate.",
            "الأسعار أو المجموعات غير متاحة؛ تعذر التقدير.",
          )}
        </p>
      )}
    </section>
  );
}
