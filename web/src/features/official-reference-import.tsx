import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../components/ui/button";
import { Modal } from "../components/ui/overlay";
import { apiRequest } from "../lib/api/http";
import {
  useSessionQueryIdentity,
  sessionQueryIdentity,
  useSystemAccess,
} from "../lib/system-access";
import type { ModelMeta } from "../lib/api/plaza-meta";
import { useSettingsText } from "./settings-text";

type Preview = {
  revision: number;
  changes: { model: string; before: ModelMeta; after: ModelMeta }[];
};
const example = JSON.stringify(
  {
    source_url: "https://provider.example/pricing",
    currency: "USD",
    unit: "per_million_tokens",
    conditions:
      "Standard text, not batch; verify context tier and applicable region.",
    retrieved_at: new Date().toISOString(),
    models: [
      {
        model: "your-model-id",
        prices: {
          input_per_m: "1",
          output_per_m: "2",
          cache_read_per_m: "0.1",
          cache_write_5m_per_m: "1.25",
          cache_write_1h_per_m: "2",
        },
        limits: { context_length: 131072, max_input: 131072, max_output: 8192 },
      },
    ],
  },
  null,
  2,
);

export function OfficialReferenceImport() {
  const identity = useSessionQueryIdentity();
  return <ImportEditor key={JSON.stringify(identity)} />;
}
function ImportEditor() {
  const { text } = useSettingsText(),
    client = useQueryClient(),
    identity = useSessionQueryIdentity();
  const [open, setOpen] = useState(false),
    [raw, setRaw] = useState(""),
    [preview, setPreview] = useState<Preview | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const fields: Record<string, string> = {
    official_input_per_m: text("输入", "Input", "إدخال"),
    official_output_per_m: text("输出", "Output", "إخراج"),
    official_cache_read_per_m: text("缓存读取", "Cache read", "قراءة ذاكرة"),
    official_cache_write_per_m: text(
      "未知期限缓存写入",
      "Unknown TTL write",
      "كتابة بمدة غير معروفة",
    ),
    official_cache_write_5m_per_m: text(
      "5分钟缓存写入",
      "5m write",
      "كتابة 5 دقائق",
    ),
    official_cache_write_1h_per_m: text(
      "1小时缓存写入",
      "1h write",
      "كتابة ساعة",
    ),
    context_length: text("上下文", "Context", "السياق"),
    max_input: text("最大输入", "Max input", "أقصى إدخال"),
    max_output: text("最大输出", "Max output", "أقصى إخراج"),
  };
  const submit = async (apply: boolean) => {
    setBusy(true);
    setError("");
    try {
      const snapshot = JSON.parse(raw);
      if (
        JSON.stringify(identity) !==
        JSON.stringify(sessionQueryIdentity(useSystemAccess.getState()))
      )
        throw Error("Administrative session changed");
      const result = await apiRequest<Preview>(
        "/api/plaza/meta/official-import",
        {
          method: apply ? "PUT" : "POST",
          body: JSON.stringify({
            snapshot,
            ...(apply ? { expected_revision: preview?.revision } : {}),
          }),
        },
      );
      if (
        JSON.stringify(identity) !==
        JSON.stringify(sessionQueryIdentity(useSystemAccess.getState()))
      )
        throw Error("Administrative session changed");
      if (apply) {
        setOpen(false);
        setPreview(null);
        setRaw("");
        setNotice(
          text(
            `已导入${result.changes.length}个模型的官方参考数据。`,
            `Imported references for ${result.changes.length} models.`,
            `استُوردت مراجع ${result.changes.length} نماذج.`,
          ),
        );
        for (const key of [
          "plaza-meta",
          "plaza-models",
          "plaza-model",
          "plaza-filters",
          "plaza-rank",
        ])
          void client.invalidateQueries({ queryKey: [key] });
      } else setPreview(result);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      if (apply) setPreview(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
          setError("");
          setNotice("");
        }}
      >
        {text(
          "导入官方参考数据",
          "Import official references",
          "استيراد المراجع الرسمية",
        )}
      </Button>
      {notice && <p role="status">{notice}</p>}
      <Modal
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
        title={text(
          "官方参考数据导入",
          "Official reference import",
          "استيراد بيانات مرجعية رسمية",
        )}
        description={text(
          "从官方来源核对后粘贴JSON快照；先预览差异，再整体应用。仅更新已有模型的参考价格与限制，平台计费价、渠道和权限保持独立。未提供的字段保留原值。",
          "Paste a verified snapshot from an official source. Review differences before applying the batch to existing models. Only reference prices and limits change; billing, channels and permissions remain separate. Omitted fields retain their values.",
          "الصق لقطة تم التحقق منها من المصدر الرسمي، وراجع الفروق قبل تطبيق الدفعة على النماذج المسجلة. تتغير الأسعار المرجعية والحدود فقط وتبقى الفوترة والقنوات والصلاحيات مستقلة. تبقى الحقول المحذوفة بقيمها.",
        )}
        footer={
          <>
            <Button
              disabled={busy}
              onClick={() => {
                setPreview(null);
                setOpen(false);
              }}
            >
              {text("取消", "Cancel", "إلغاء")}
            </Button>
            {preview && (
              <Button disabled={busy} onClick={() => setPreview(null)}>
                {text("返回编辑", "Back to edit", "العودة للتحرير")}
              </Button>
            )}
            <Button
              variant="primary"
              disabled={busy || !raw.trim()}
              onClick={() => void submit(!!preview)}
            >
              {preview
                ? text(
                    "确认导入参考数据",
                    "Confirm reference import",
                    "تأكيد الاستيراد",
                  )
                : text(
                    "预览导入差异",
                    "Preview import differences",
                    "معاينة الفروق",
                  )}
            </Button>
          </>
        }
      >
        {preview ? (
          <div>
            {preview.changes.map((change) => (
              <section key={change.model}>
                <h3>
                  <bdi>{change.model}</bdi>
                </h3>
                <dl>
                  {Object.entries(fields)
                    .filter(
                      ([key]) =>
                        change.before[key as keyof ModelMeta] !==
                        change.after[key as keyof ModelMeta],
                    )
                    .map(([key, label]) => (
                      <div key={key}>
                        <dt>{label}</dt>
                        <dd>
                          <bdi>
                            {String(
                              change.before[key as keyof ModelMeta] ?? "—",
                            )}{" "}
                            →{" "}
                            {String(
                              change.after[key as keyof ModelMeta] ?? "—",
                            )}
                          </bdi>
                        </dd>
                      </div>
                    ))}
                </dl>
              </section>
            ))}
            <p>
              {text(
                "来源、币种、单位、适用条件和核对时间将随参考数据保存。",
                "Source, currency, units, scope and retrieval time will be saved with the references.",
                "سيُحفظ المصدر والعملة والوحدات والنطاق ووقت التحقق مع المراجع.",
              )}
            </p>
            <pre
              style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
              dir="ltr"
            >
              {raw}
            </pre>
          </div>
        ) : (
          <>
            <details>
              <summary>
                {text(
                  "查看JSON格式示例",
                  "View JSON format example",
                  "عرض مثال JSON",
                )}
              </summary>
              <pre
                style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                dir="ltr"
              >
                {example}
              </pre>
            </details>
            <label style={{ display: "grid", gap: 8 }}>
              {text(
                "官方快照JSON",
                "Official snapshot JSON",
                "لقطة JSON الرسمية",
              )}
              <textarea
                aria-label={text(
                  "官方快照JSON",
                  "Official snapshot JSON",
                  "لقطة JSON الرسمية",
                )}
                dir="ltr"
                rows={14}
                maxLength={262144}
                value={raw}
                onChange={(event) => {
                  setRaw(event.target.value);
                  setPreview(null);
                  setError("");
                }}
                style={{
                  width: "100%",
                  maxWidth: "100%",
                  boxSizing: "border-box",
                }}
              />
            </label>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </Modal>
    </>
  );
}

export function OfficialReferenceSource({ meta }: { meta: ModelMeta }) {
  const { text } = useSettingsText();
  if (!meta.official_reference) return null;
  try {
    const source = JSON.parse(meta.official_reference);
    const url = new URL(source.source_url);
    if (url.protocol !== "https:") return null;
    return (
      <p>
        <a href={url.href} target="_blank" rel="noreferrer">
          {text(
            "官方参考来源",
            "Official reference source",
            "مصدر المرجع الرسمي",
          )}
        </a>{" "}
        ·{" "}
        <bdi>
          {source.currency} / {source.unit} · {source.retrieved_at}
        </bdi>
        <br />
        {source.conditions}
      </p>
    );
  } catch {
    return null;
  }
}
