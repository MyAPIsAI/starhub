import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut, ApiError } from "../lib/api/http";
import { readModelMetadataCatalog } from "../lib/model-metadata";
import { ModelEnrichmentHistory } from "./model-enrichment-history";
import type { ModelMeta } from "../lib/api/plaza-meta";
import { useSettingsText } from "./settings-text";
import { Button } from "../components/ui/button";

export function ModelEnrichmentPanel({
  meta,
  catalogRevision,
}: {
  meta: ModelMeta;
  catalogRevision: number;
}) {
  const { text } = useSettingsText();
  const client = useQueryClient();
  const state = meta.enrichment;
  const [provider, setProvider] = useState(state?.provider ?? "");
  const [official, setOfficial] = useState(state?.official_model ?? "");
  const [version, setVersion] = useState(state?.version ?? "");
  const [locked, setLocked] = useState(state?.locked ?? false);
  const [dirty, setDirty] = useState(false);
  const [draftRevision, setDraftRevision] = useState(state?.revision ?? 1);
  const [draftCatalogRevision, setDraftCatalogRevision] =
    useState(catalogRevision);
  useEffect(() => {
    if (dirty) return;
    setProvider(state?.provider ?? "");
    setOfficial(state?.official_model ?? "");
    setVersion(state?.version ?? "");
    setLocked(state?.locked ?? false);
    setDraftRevision(state?.revision ?? 1);
    setDraftCatalogRevision(catalogRevision);
  }, [
    dirty,
    catalogRevision,
    state?.provider,
    state?.official_model,
    state?.version,
    state?.locked,
    state?.revision,
  ]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [review, setReview] = useState<{ row: ModelMeta; revision: number }>();
  const refreshDraft = async () => {
    setBusy(true);
    setMessage("");
    try {
      const catalog = readModelMetadataCatalog(
        await apiGet<unknown>("/api/plaza/meta/configuration"),
      );
      const row = catalog.models.find((value) => value.model === meta.model);
      if (!row) throw Error("Model unavailable");
      setReview({ row, revision: catalog.revision });
    } catch {
      setFailed(true);
      setMessage(
        text(
          "无法读取当前配置，草稿已保留。",
          "Could not read current settings. Draft retained.",
          "تعذرت قراءة الإعدادات الحالية؛ احتُفظ بالمسودة.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  const status = (value?: string) =>
    ({
      complete: text("已补全", "Complete", "مكتمل"),
      observed: text(
        "渠道声明，待官方核对",
        "Channel declaration; official check pending",
        "إعلان القناة؛ التحقق الرسمي معلق",
      ),
      pending: text("待补全", "Pending", "قيد الانتظار"),
      unmatched: text(
        "待匹配来源",
        "Source match needed",
        "يلزم مطابقة المصدر",
      ),
      stale: text(
        "保留旧资料，待更新",
        "Previous data retained; update needed",
        "تم الاحتفاظ بالبيانات السابقة؛ يلزم التحديث",
      ),
      failed: text(
        "采集失败，可重试",
        "Collection failed; retry available",
        "فشل الجلب؛ يمكن إعادة المحاولة",
      ),
      manual: text(
        "保留人工值",
        "Manual values retained",
        "تم الاحتفاظ بالقيم اليدوية",
      ),
      locked: text("人工锁定", "Manually locked", "مقفل يدويًا"),
    })[value ?? "pending"] ?? text("待补全", "Pending", "قيد الانتظار");
  let source: {
    type_source_url?: string;
    price_source_url?: string;
    conditions?: string;
    input_modalities?: string[];
    output_modalities?: string[];
    variants?: {
      name: string;
      conditions: string;
      prices: Record<string, string>;
    }[];
  } = {};
  try {
    const parsed = JSON.parse(state?.snapshot || "{}");
    if (parsed && typeof parsed === "object") {
      source = {
        type_source_url:
          typeof parsed.type_source_url === "string"
            ? parsed.type_source_url
            : undefined,
        price_source_url:
          typeof parsed.price_source_url === "string"
            ? parsed.price_source_url
            : undefined,
        conditions:
          typeof parsed.conditions === "string" ? parsed.conditions : undefined,
        variants: Array.isArray(parsed.variants)
          ? parsed.variants.filter(
              (
                v: {
                  name?: unknown;
                  conditions?: unknown;
                  prices?: unknown;
                } | null,
              ) =>
                v &&
                typeof v.name === "string" &&
                typeof v.conditions === "string" &&
                v.prices &&
                typeof v.prices === "object" &&
                Object.values(v.prices).every((p) => typeof p === "string"),
            )
          : [],
      };
    }
  } catch {
    /* Keep unavailable provenance hidden. */
  }
  const sourceLink = (raw?: string) => {
    try {
      const url = new URL(raw ?? "");
      return url.protocol === "https:" &&
        ["docs.z.ai", "api-docs.deepseek.com", "platform.kimi.ai"].includes(
          url.hostname,
        )
        ? url.href
        : undefined;
    } catch {
      return undefined;
    }
  };
  const stamp = (time?: number) =>
    time
      ? new Date(time * 1000).toISOString().slice(0, 19).replace("T", " ") +
        " UTC"
      : "—";
  const save = async () => {
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      await apiPut("/api/plaza/meta/enrichment", {
        model: meta.model,
        expected_revision: draftRevision,
        expected_catalog_revision: draftCatalogRevision,
        provider,
        official_model: provider ? official.trim() : "",
        version: provider ? version.trim() : "",
        region: provider ? "global" : "",
        locked,
      });
      setDirty(false);
      await client.invalidateQueries({ queryKey: ["plaza-meta"] });
      await client.invalidateQueries({
        queryKey: ["model-enrichment-history"],
      });
      setMessage(
        locked
          ? text(
              "已锁定自动更新。",
              "Automatic updates locked.",
              "تم قفل التحديثات التلقائية.",
            )
          : text(
              "已安排后台补全，请稍候。",
              "Background enrichment queued.",
              "تمت جدولة استكمال البيانات.",
            ),
      );
    } catch (error) {
      setFailed(true);
      setMessage(
        error instanceof ApiError && error.status === 409
          ? text(
              "配置已变化，请刷新后重试。",
              "Configuration changed. Refresh and retry.",
              "تغيّر الإعداد؛ حدّث وأعد المحاولة.",
            )
          : text(
              "无法保存补全配置，请刷新核对后重试。",
              "Could not save enrichment settings. Refresh and retry.",
              "تعذر حفظ الإعدادات؛ حدّث وأعد المحاولة.",
            ),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="sm-enrichment"
      aria-label={text(
        "模型自动补全",
        "Automatic model enrichment",
        "الاستكمال التلقائي للنموذج",
      )}
    >
      <h2>
        {text(
          "模型自动补全",
          "Automatic model enrichment",
          "الاستكمال التلقائي للنموذج",
        )}
      </h2>
      <p>
        {text(
          "仅补齐展示类型和原厂参考资料；人工维护值保留。平台计费与渠道调用能力分别管理。",
          "Enriches display type and official references while retaining manual values. Billing and channel capabilities are managed separately.",
          "يستكمل نوع العرض والمراجع الرسمية مع الاحتفاظ بالقيم اليدوية. تُدار الفوترة وقدرات القنوات بشكل منفصل.",
        )}
      </p>
      <dl>
        <div>
          <dt>{text("类型", "Type", "النوع")}</dt>
          <dd>
            {status(state?.type_status)} · {stamp(state?.type_fetched_at)}
          </dd>
        </div>
        <div>
          <dt>{text("官方价格", "Official prices", "الأسعار الرسمية")}</dt>
          <dd>
            {status(state?.price_status)} · {stamp(state?.fetched_at)}
          </dd>
        </div>
      </dl>
      {state?.last_error && (
        <p role="status">
          {text(
            "上次补全未取得完整资料，已保留已有数据。可检查模型身份或重新补全。",
            "The last attempt did not obtain complete source data. Existing values were retained. Check the model binding or retry.",
            "لم تُجلب بيانات كاملة في المحاولة الأخيرة. احتُفظ بالقيم السابقة؛ تحقق من هوية النموذج أو أعد المحاولة.",
          )}
        </p>
      )}
      <div>
        <fieldset disabled={busy} className="cm-form sm-enrichment-fields">
          <label>
            {text("官方供应商", "Official provider", "المزوّد الرسمي")}
            <select
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value);
                setDirty(true);
                setOfficial("");
                setVersion("");
              }}
            >
              <option value="">
                {text(
                  "按已核对目录精确匹配",
                  "Exact match from verified catalog",
                  "مطابقة دقيقة من الفهرس المتحقق",
                )}
              </option>
              <option value="deepseek">DeepSeek</option>
              <option value="zai">Z.AI · Global</option>
              <option value="kimi">Kimi · Global</option>
            </select>
          </label>
          {provider && (
            <>
              <label>
                {text(
                  "官方模型标识",
                  "Official model ID",
                  "معرّف النموذج الرسمي",
                )}
                <input
                  value={official}
                  maxLength={128}
                  dir="ltr"
                  onChange={(e) => {
                    setDirty(true);
                    setOfficial(e.target.value);
                  }}
                />
              </label>
              <label>
                {text(
                  "模型版本（留空使用目录版本）",
                  "Model version (optional)",
                  "إصدار النموذج (اختياري)",
                )}
                <input
                  value={version}
                  maxLength={128}
                  dir="ltr"
                  onChange={(e) => {
                    setDirty(true);
                    setVersion(e.target.value);
                  }}
                />
              </label>
            </>
          )}
          <label className="cm-check">
            <input
              type="checkbox"
              checked={locked}
              onChange={(e) => {
                setDirty(true);
                setLocked(e.target.checked);
              }}
            />
            {text(
              "锁定自动更新",
              "Lock automatic updates",
              "قفل التحديثات التلقائية",
            )}
          </label>
        </fieldset>
      </div>
      <Button
        disabled={busy || (!!provider && !official.trim())}
        onClick={() => void save()}
      >
        {locked
          ? text("保存锁定", "Save lock", "حفظ القفل")
          : text(
              "保存并重新补全",
              "Save and retry enrichment",
              "حفظ وإعادة الاستكمال",
            )}
      </Button>
      {message && <p role={failed ? "alert" : "status"}>{message}</p>}
      {dirty && (
        <Button
          disabled={busy}
          variant="secondary"
          onClick={() => void refreshDraft()}
        >
          {text(
            "读取当前配置并核对草稿",
            "Read current settings and review draft",
            "قراءة الإعدادات الحالية ومراجعة المسودة",
          )}
        </Button>
      )}
      {review && (
        <section
          className="sm-enrichment-review"
          aria-label={text("核对配置", "Review settings", "مراجعة الإعدادات")}
        >
          <p>
            {text(
              "服务器当前绑定",
              "Current server binding",
              "الربط الحالي على الخادم",
            )}
            :{" "}
            <bdi>
              {review.row.enrichment?.provider || "—"} /{" "}
              {review.row.enrichment?.official_model || "—"} /{" "}
              {review.row.enrichment?.region || "—"} /{" "}
              {review.row.enrichment?.version || "—"}
            </bdi>
          </p>
          <p>
            {text(
              "当前自动更新",
              "Current automatic updates",
              "التحديثات التلقائية الحالية",
            )}
            :{" "}
            {review.row.enrichment?.locked
              ? status("locked")
              : text("未锁定", "Unlocked", "غير مقفل")}
          </p>
          <p>
            {text(
              "表单中的草稿已保留。核对后可使用当前版本重新提交；本操作不会立即保存。",
              "Your form draft is retained. After review, adopt the current version for a new submission. This does not save settings.",
              "احتُفظ بمسودة النموذج. بعد المراجعة استخدم الإصدار الحالي لإرسال جديد؛ لن تُحفظ الإعدادات الآن.",
            )}
          </p>
          <Button
            disabled={busy}
            onClick={() => {
              setDraftRevision(review.row.enrichment?.revision ?? 1);
              setDraftCatalogRevision(review.revision);
              setReview(undefined);
              setMessage("");
              setFailed(false);
            }}
          >
            {text(
              "已核对，保留草稿并采用当前版本",
              "Reviewed: keep draft and adopt current version",
              "تمت المراجعة: الاحتفاظ بالمسودة واعتماد الإصدار الحالي",
            )}
          </Button>
        </section>
      )}
      {provider && (
        <p>
          {text(
            "保存绑定代表您确认该标准模型对应此供应商及 Global 地区；仅影响官方参考资料。",
            "Saving this binding confirms this standard model's provider and Global region for official references.",
            "حفظ الربط يؤكد مزود هذا النموذج والمنطقة العالمية للمراجع الرسمية.",
          )}
        </p>
      )}
      <ModelEnrichmentHistory
        model={meta.model}
        generation={state?.generation}
        conflicts={state?.conflicts}
        identitySources={state?.identity_sources}
      />
      {sourceLink(source.type_source_url) && (
        <p>
          <a
            href={sourceLink(source.type_source_url)}
            target="_blank"
            rel="noreferrer"
          >
            {text(
              "类型与能力的官方来源",
              "Official type and capability source",
              "المصدر الرسمي للنوع والقدرات",
            )}
          </a>
        </p>
      )}
      {sourceLink(source.price_source_url) && (
        <p>
          <a
            href={sourceLink(source.price_source_url)}
            target="_blank"
            rel="noreferrer"
          >
            {text(
              "官方价格来源",
              "Official pricing source",
              "مصدر الأسعار الرسمية",
            )}
          </a>
        </p>
      )}
      {source.conditions && <p dir="auto">{source.conditions}</p>}
      {!!source.variants?.length && (
        <details>
          <summary>
            {text(
              "查看价格档位与适用条件",
              "Price variants and conditions",
              "شرائح الأسعار وشروطها",
            )}
          </summary>
          {source.variants.map((v) => (
            <div key={v.name}>
              <h3>
                {v.name === "peak"
                  ? text("高峰时段", "Peak hours", "ساعات الذروة")
                  : v.name === "off_peak"
                    ? text("非高峰时段", "Off-peak hours", "خارج ساعات الذروة")
                    : v.name}
              </h3>
              <p dir="auto">{v.conditions}</p>
              <p dir="ltr">
                {Object.entries(v.prices)
                  .map(
                    ([k, val]) =>
                      `${({ input_per_m: text("输入", "Input", "إدخال"), output_per_m: text("输出", "Output", "إخراج"), cache_read_per_m: text("缓存读取", "Cache read", "قراءة الذاكرة") } as Record<string, string>)[k] ?? k}: $${val}`,
                  )
                  .join(" · ")}
              </p>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
