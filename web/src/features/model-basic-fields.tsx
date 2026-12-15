import type { ModelMeta } from "../lib/api/plaza-meta";
import { usePlazaModel } from "../lib/api/plaza";
import { TokenCountInput } from "../components/token-count-input";
import { LocalizedTextFields } from "../components/localized-text-fields";
import { VendorMark } from "../components/vendor-mark";
import { ModelListingControl } from "./model-listing-control";
import { useSettingsText } from "./settings-text";
import type {
  ModelTokenField,
  ModelTokenInputs,
} from "../lib/model-token-inputs";

export function ModelBasicFields({
  row,
  existing,
  vendors,
  writable,
  patch,
  tokenInputs,
  onTokenInput,
}: {
  row: ModelMeta;
  existing: boolean;
  vendors: string[];
  writable: boolean;
  patch: (value: Partial<ModelMeta>) => void;
  tokenInputs: ModelTokenInputs;
  onTokenInput: (field: ModelTokenField, text: string) => void;
}) {
  const { text } = useSettingsText();
  const detail = usePlazaModel(existing ? row.model : undefined);
  const protocols =
    !detail.isError && Array.isArray(detail.data?.model?.protocols)
      ? detail.data.model.protocols.filter(
          (value): value is string => typeof value === "string",
        )
      : [];
  return (
    <div className="sm-basic-fields">
      <div className="cm-form">
        <label>
          {text("显示名称", "Display name", "اسم العرض")}
          <input
            maxLength={256}
            value={row.display_name ?? ""}
            placeholder={row.model}
            onChange={(e) => patch({ display_name: e.target.value })}
          />
        </label>
        <label>
          {text(
            "稳定调用标识",
            "Stable API identifier",
            "معرف الاستدعاء الثابت",
          )}
          <input
            dir="ltr"
            readOnly={existing}
            maxLength={128}
            value={row.model}
            onChange={(e) => patch({ model: e.target.value })}
          />
          <small>
            {existing
              ? text("不可修改", "Cannot be changed", "لا يمكن تعديله")
              : text(
                  "创建后保持不变",
                  "Fixed after creation",
                  "ثابت بعد الإنشاء",
                )}
          </small>
        </label>
        <label>
          {text("厂商", "Vendor", "المورّد")}
          <span className="sm-vendor-input">
            <VendorMark vendor={row.vendor} />
            <input
              list="sm-model-vendors"
              value={row.vendor}
              maxLength={64}
              onChange={(e) => patch({ vendor: e.target.value })}
            />
          </span>
          <datalist id="sm-model-vendors">
            {vendors.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
        </label>
        <label>
          {text("能力类型", "Capability type", "نوع القدرة")}
          <select
            value={row.model_type ?? ""}
            onChange={(e) => patch({ model_type: e.target.value })}
          >
            {[
              ["", text("未标注", "Unspecified", "غير محدد")],
              ["text", text("文本对话", "Text chat", "محادثة نصية")],
              ["embedding", text("向量", "Embedding", "تضمين")],
              ["rerank", text("重排序", "Reranking", "إعادة ترتيب")],
              ["image", text("图片生成", "Image generation", "توليد الصور")],
              ["audio", text("音频", "Audio", "صوت")],
              ["video", text("视频生成", "Video generation", "توليد الفيديو")],
            ].map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {text(
            "上下文长度（Token / 词元）",
            "Context length (tokens)",
            "طول السياق (رموز)",
          )}
          <TokenCountInput
            value={tokenInputs.context_length}
            onChange={(value) => onTokenInput("context_length", value)}
          />
          <small>
            {text("0 表示未知", "0 means unknown", "الصفر يعني غير معروف")}
          </small>
        </label>
        <label>
          {text("能力标签", "Capability tags", "وسوم القدرات")}
          <input
            maxLength={256}
            value={row.tags}
            onChange={(e) => patch({ tags: e.target.value })}
          />
          <small>
            {text(
              "逗号分隔；能力声明仍需验证",
              "Comma separated; capability claims need verification",
              "مفصولة بفواصل؛ يلزم التحقق من القدرات",
            )}
          </small>
        </label>
        <fieldset className="cm-wide sm-protocols">
          <legend>
            {text("支持协议", "Supported protocols", "البروتوكولات المدعومة")}
          </legend>
          {protocols.length ? (
            <div>
              {protocols.map((protocol) => (
                <label key={protocol}>
                  <input type="checkbox" checked disabled />
                  {protocol}
                </label>
              ))}
            </div>
          ) : (
            <p>
              {text(
                "暂无可确认的协议记录",
                "No confirmed protocol records",
                "لا توجد سجلات بروتوكولات مؤكدة",
              )}
            </p>
          )}
          <small>
            {text(
              "按当前渠道能力展示；协议接入请在渠道配置中维护。",
              "Derived from current channels; maintain protocol access in channel configuration.",
              "تُعرض حسب قدرات القنوات الحالية؛ تُدار البروتوكولات في إعدادات القنوات.",
            )}
          </small>
        </fieldset>
        <label className="cm-wide">
          {text("原始简介", "Original description", "الوصف الأصلي")}
          <textarea
            maxLength={8192}
            value={row.description}
            onChange={(e) => patch({ description: e.target.value })}
          />
        </label>
        <details className="cm-wide">
          <summary>
            {text("多语言简介", "Localized descriptions", "أوصاف مترجمة")}
          </summary>
          <LocalizedTextFields
            label={text("简介", "Description", "الوصف")}
            values={row.descriptions}
            maxLength={8192}
            multiline
            disabled={!writable}
            onChange={(descriptions) => patch({ descriptions })}
          />
        </details>
      </div>
      {existing && (
        <div className="sm-listing-card">
          <div>
            <strong>{text("上架", "Listing", "الإدراج")}</strong>
            <p>
              {text(
                "下架会拒绝新的模型调用；上架状态单独确认后生效。",
                "Unlisting rejects new calls. Listing changes take effect after their separate confirmation.",
                "يلغي إلغاء الإدراج قبول الاستدعاءات الجديدة؛ يسري التغيير بعد تأكيده المنفصل.",
              )}
            </p>
          </div>
          <ModelListingControl model={row.model} writable={writable} />
        </div>
      )}
      <details className="sm-advanced-fields">
        <summary>
          {text("更多元数据", "More metadata", "بيانات إضافية")}
        </summary>
        <div className="cm-form">
          <label>
            {text("厂商显示名称", "Vendor display name", "اسم المورّد المعروض")}
            <input
              value={row.vendor_display}
              maxLength={128}
              onChange={(e) => patch({ vendor_display: e.target.value })}
            />
          </label>
          <label>
            {text(
              "兼容分组元数据",
              "Compatible group metadata",
              "بيانات المجموعات المتوافقة",
            )}
            <input
              value={row.compatible_groups}
              maxLength={256}
              onChange={(e) => patch({ compatible_groups: e.target.value })}
            />
          </label>
          <label>
            {text(
              "最大输入（0 表示未知）",
              "Max input (0 means unknown)",
              "أقصى إدخال (الصفر غير معروف)",
            )}
            <TokenCountInput
              value={tokenInputs.max_input}
              onChange={(value) => onTokenInput("max_input", value)}
            />
          </label>
          <label>
            {text(
              "最大输出（0 表示未知）",
              "Max output (0 means unknown)",
              "أقصى إخراج (الصفر غير معروف)",
            )}
            <TokenCountInput
              value={tokenInputs.max_output}
              onChange={(value) => onTokenInput("max_output", value)}
            />
          </label>
          <label>
            {text("排序权重", "Sort weight", "وزن الترتيب")}
            <input
              type="number"
              step="1"
              value={row.sort_weight}
              onChange={(e) => patch({ sort_weight: Number(e.target.value) })}
            />
          </label>
        </div>
      </details>
      <p className="sm-basic-impact">
        {text(
          "能力标签与上下文会影响智能路由候选；保存资料不会自动授予密钥调用权限。",
          "Capability tags and context affect smart-routing candidates. Saving metadata does not grant API-key permissions.",
          "تؤثر وسوم القدرات والسياق في مرشحي التوجيه الذكي. لا يمنح حفظ البيانات صلاحيات للمفاتيح.",
        )}
      </p>
    </div>
  );
}
