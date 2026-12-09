import { useState } from "react";
import type { ModelMeta } from "../lib/api/plaza-meta";
import { Button } from "../components/ui/button";
import { useSettingsText } from "./settings-text";
import { OfficialReferenceSource } from "./official-reference-import";

export function ModelOfficialPriceFields({
  row,
  patch,
}: {
  row: ModelMeta;
  patch: (value: Partial<ModelMeta>) => void;
}) {
  const { text } = useSettingsText();
  const fields = [
    [
      "official_input_per_m",
      text(
        "输入 USD/百万词元",
        "Input USD/M tokens",
        "الإدخال دولار/مليون رمز",
      ),
    ],
    [
      "official_output_per_m",
      text(
        "输出 USD/百万词元",
        "Output USD/M tokens",
        "الإخراج دولار/مليون رمز",
      ),
    ],
    [
      "official_cache_read_per_m",
      text(
        "缓存读取 USD/百万词元",
        "Cache read USD/M tokens",
        "قراءة الذاكرة دولار/مليون رمز",
      ),
    ],
    [
      "official_cache_write_per_m",
      text(
        "缓存写入 USD/百万词元（期限未知）",
        "Cache write USD/M tokens (unknown TTL)",
        "كتابة الذاكرة دولار/مليون رمز (مدة غير معروفة)",
      ),
    ],
    [
      "official_cache_write_5m_per_m",
      text(
        "缓存写入·5分钟 USD/百万词元",
        "Cache write · 5m USD/M tokens",
        "كتابة 5 دقائق دولار/مليون رمز",
      ),
    ],
    [
      "official_cache_write_1h_per_m",
      text(
        "缓存写入·1小时 USD/百万词元",
        "Cache write · 1h USD/M tokens",
        "كتابة ساعة دولار/مليون رمز",
      ),
    ],
    [
      "official_per_request",
      text("按次 USD/请求", "Per request USD", "دولار لكل طلب"),
    ],
  ] as const;
  const [expanded, setExpanded] = useState(
    fields.some(([key]) => row[key] != null),
  );
  return (
    <section className="sm-official-editor">
      <p className="sm-panel-note">
        {text(
          "官方参考价、平台基准价与采购成本分别维护。修改参考价不影响实际计费与历史账单；空白表示未知。",
          "Official references, platform base prices and procurement costs are maintained separately. Reference edits do not change billing or past bills. Blank values mean unknown.",
          "تُدار الأسعار الرسمية والأساسية وتكاليف الشراء منفصلة. لا يغيّر تعديل المرجع الفوترة أو الفواتير السابقة. الفراغ يعني قيمة غير معروفة.",
        )}
      </p>
      {expanded ? (
        <div className="cm-form">
          {fields.map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min="0"
                step="any"
                value={row[key] ?? ""}
                onChange={(e) =>
                  patch({
                    [key]:
                      e.target.value === "" ? null : Number(e.target.value),
                    official_reference: "",
                  })
                }
              />
            </label>
          ))}
        </div>
      ) : (
        <div className="sm-official-empty">
          <strong>
            {text(
              "未填写官方参考价",
              "No official reference price",
              "لا يوجد سعر مرجعي رسمي",
            )}
          </strong>
          <p>
            {text(
              "未核实的模型不补造官方价。",
              "Unverified prices remain unknown.",
              "تبقى الأسعار غير المتحقق منها غير معروفة.",
            )}
          </p>
          <Button onClick={() => setExpanded(true)}>
            {text("添加参考价", "Add reference price", "إضافة سعر مرجعي")}
          </Button>
        </div>
      )}
      <OfficialReferenceSource meta={row} />
      <p className="sm-panel-note">
        {text(
          "手工修改价格后清除原核验依据；需要附上新来源时，可使用列表上方的官方参考价导入。",
          "Manual price edits clear the previous verification evidence. Use official-reference import above the list to attach new source evidence.",
          "يُمسح دليل التحقق السابق عند تعديل السعر يدوياً. استخدم استيراد المراجع أعلى القائمة لإرفاق مصدر جديد.",
        )}
      </p>
    </section>
  );
}
