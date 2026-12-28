import { ServerTimePricingEditor } from "./server-time-pricing";
import { ServerTokenTimePricingEditor } from "./server-time-token-pricing";
import { ModelListingControl } from "./model-listing-control";
import "./system-alignment.css";
import { lazy, Suspense, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "../components/ui/button";
import { ConfirmDialog, Modal } from "../components/ui/overlay";
import {
  usePlazaModelMeta,
  useUpsertModelMeta,
  useDeleteModelMeta,
  type ModelMeta,
} from "../lib/api/plaza-meta";
import { emptyModelMetadata } from "../lib/model-metadata";
import {
  changeModelTokenInput,
  createModelTokenInputs,
  validModelTokenInputs,
  type ModelTokenDraft,
  type ModelTokenField,
} from "../lib/model-token-inputs";
import { isAdmin, useSystemAccess } from "../lib/system-access";
import { ApiError } from "../lib/api/http";
import { useSettingsText } from "./settings-text";
import "../components/catalog-management.css";
import "./standard-models.css";
import { formatTokenCount } from "../lib/token-count";
import { ModelBasicFields } from "./model-basic-fields";
import { ModelOfficialPriceFields } from "./model-official-price-fields";
import { ModelPriceHistory } from "./model-price-history";
import {
  VideoPricingEditor,
  type VideoPricingHandle,
} from "./video-pricing-editor";
import {
  emptyVideoAction,
  videoPolicyDraftDirty,
  type VideoPricingDraft,
} from "../lib/video-pricing";
import { ModelBasePriceEstimate } from "./model-base-price-estimate";
import { ServerTokenPricing } from "./server-token-pricing";
import { StandardModelTable } from "./standard-model-table";
import { ModelPriceSummary } from "./model-price-summary";
import { ModelIdentifierCorrection } from "./model-identifier-correction";
import { ModelEnrichmentPanel } from "./model-enrichment-panel";
import { isVideoModelId } from "./channel-media-models";
import {
  OfficialReferenceImport,
  OfficialReferenceSource,
} from "./official-reference-import";

const DemoModelPricing = lazy(() =>
  import("./model-pricing-admin").then((module) => ({
    default: module.ModelPricingAdmin,
  })),
);

type Draft = ModelTokenDraft & {
  original: ModelMeta | null;
  remove: boolean;
  revision: number;
};
export function StandardModels({ role: _role }: { role: number }) {
  const editorId = useId();
  const videoEditor = useRef<VideoPricingHandle>(null);
  const [editingPrice, setEditingPrice] = useState(false);
  const [savingPrice, setSavingPrice] = useState(false);
  const [videoDraft, setVideoDraft] = useState<VideoPricingDraft | null>(null);
  const [videoAction, setVideoAction] = useState(emptyVideoAction);
  const [editorTab, setEditorTab] = useState("basic");
  const [historyCount, setHistoryCount] = useState<number | null>(null);
  const [discard, setDiscard] = useState(false);
  const discardConfirmed = useRef(false);
  const client = useQueryClient();
  const { text } = useSettingsText(),
    role = useSystemAccess((s) => s.role),
    authenticated = useSystemAccess((s) => s.session.accountId !== null);
  const allowed = authenticated && isAdmin(role),
    [params, setParams] = useSearchParams(),
    demo = params.get("demo") === "1",
    selected = params.get("model");
  const query = usePlazaModelMeta(allowed && !demo),
    upsert = useUpsertModelMeta(),
    remove = useDeleteModelMeta();
  const [draft, setDraft] = useState<Draft | null>(null),
    [review, setReview] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const videoModel =
    !!draft?.original &&
    (draft.original.model_type === "video" ||
      isVideoModelId(draft.original.model) ||
      draft.original.tags.split(/[,\s]+/).includes("video"));
  const videoTab =
    videoModel && editorTab === "price" && !review && !draft?.remove;
  const selectModel = (id?: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (id) next.set("model", id);
      else next.delete("model");
      return next;
    });
  if (!allowed)
    return (
      <p role="alert">
        {text(
          "需要实际管理员会话。",
          "An actual administrator session is required.",
          "يلزم تسجيل دخول مسؤول فعلي.",
        )}
      </p>
    );
  if (demo)
    return (
      <>
        <p className="pricing-policy">
          <Link to="/console/model-pricing">
            {text(
              "返回服务器模型目录",
              "Back to server model catalog",
              "العودة إلى فهرس نماذج الخادم",
            )}
          </Link>
        </p>
        <Suspense
          fallback={
            <p role="status">
              {text(
                "正在加载浏览器演示编辑器…",
                "Loading browser Demo editor…",
                "جارٍ تحميل المحرر التجريبي للمتصفح…",
              )}
            </p>
          }
        >
          <DemoModelPricing role={role} modelId={selected ?? undefined} />
        </Suspense>
      </>
    );
  const data = query.isError ? undefined : query.data;
  const rows = data?.models ?? [],
    current = rows.find((row) => row.model === selected);
  const readable = !!data && query.isSuccess && !query.isError,
    pending =
      upsert.isPending ||
      remove.isPending ||
      videoAction.pending ||
      savingPrice;
  const writable =
    !!data && readable && data.revision < Number.MAX_SAFE_INTEGER;
  const conflict = !!draft && (!data || draft.revision !== data.revision);
  const metadataDirty =
    !!draft &&
    (JSON.stringify(draft.row) !==
      JSON.stringify(draft.original ?? emptyModelMetadata()) ||
      !validModelTokenInputs(draft.tokenInputs));
  const dirty =
    editingPrice || metadataDirty || videoPolicyDraftDirty(videoDraft);
  const closeEditor = () => {
    if (pending) return;
    if (dirty && !draft?.remove) setDiscard(true);
    else setDraft(null);
  };
  const valid =
    !!draft &&
    (draft.remove ||
      (validModelTokenInputs(draft.tokenInputs) &&
        draft.row.model === draft.row.model.trim() &&
        draft.row.model.length > 0 &&
        draft.row.model.length <= 128 &&
        !/[\u0000-\u001f\u007f]/.test(draft.row.model) &&
        [
          draft.row.context_length,
          draft.row.max_output,
          draft.row.max_input ?? 0,
        ].every((v) => Number.isSafeInteger(v) && v >= 0) &&
        Number.isSafeInteger(draft.row.sort_weight) &&
        [
          draft.row.official_input_per_m,
          draft.row.official_output_per_m,
          draft.row.official_cache_read_per_m,
          draft.row.official_cache_write_per_m,
          draft.row.official_cache_write_5m_per_m,
          draft.row.official_cache_write_1h_per_m,
          draft.row.official_per_request,
        ].every(
          (value) => value == null || (Number.isFinite(value) && value >= 0),
        ) &&
        (!!draft.original ||
          !rows.some((row) => row.model === draft.row.model))));
  const begin = (row: ModelMeta | null = null, deleting = false) => {
    if (!data || !writable) return;
    upsert.reset();
    remove.reset();
    setError("");
    setNotice("");
    setReview(deleting);
    setEditorTab("basic");
    setVideoDraft(null);
    setVideoAction(emptyVideoAction);
    setHistoryCount(null);
    setDiscard(false);
    const metadata = row ? structuredClone(row) : emptyModelMetadata();
    setDraft({
      original: row,
      row: metadata,
      tokenInputs: createModelTokenInputs(metadata),
      remove: deleting,
      revision: data.revision,
    });
  };
  const refreshModels = async () => {
    setNotice("");
    await Promise.allSettled([
      query.refetch(),
      ...[
        "server-pricing",
        "resource-catalog",
        "plaza-models",
        "model-listings",
        "time-token-pricing",
      ].map((key) =>
        client.invalidateQueries({ queryKey: [key], refetchType: "active" }),
      ),
    ]);
  };
  const patch = (value: Partial<ModelMeta>) =>
    setDraft((previous) =>
      previous ? { ...previous, row: { ...previous.row, ...value } } : previous,
    );
  const patchTokenInput = (field: ModelTokenField, text: string) =>
    setDraft((previous) =>
      previous
        ? { ...previous, ...changeModelTokenInput(previous, field, text) }
        : previous,
    );
  const save = async () => {
    if (!draft || !review || !valid || !writable || conflict) return;
    try {
      if (draft.remove) {
        const result = await remove.mutateAsync({
          model: draft.row.model,
          expected_catalog_revision: draft.revision,
        });
        if (
          result.model !== draft.row.model ||
          result.revision < draft.revision ||
          result.revision > draft.revision + 1
        )
          throw Error("Invalid metadata deletion acknowledgement");
        selectModel();
      } else {
        const result = await upsert.mutateAsync({
          meta: draft.row,
          expected_catalog_revision: draft.revision,
        });
        if (
          result.meta.model !== draft.row.model ||
          result.revision !== draft.revision + 1
        )
          throw Error("Invalid metadata save acknowledgement");
        selectModel(result.meta.model);
        if (videoPolicyDraftDirty(videoDraft)) {
          setDraft({
            original: result.meta,
            row: result.meta,
            tokenInputs: createModelTokenInputs(result.meta),
            remove: false,
            revision: result.revision,
          });
          setReview(false);
          setEditorTab("price");
          setNotice(
            text(
              "资料已保存，价格草稿仍待发布。",
              "Metadata saved; your pricing draft is still unpublished.",
              "حُفظت البيانات؛ مسودة التسعير لم تُنشر بعد.",
            ),
          );
          return;
        }
      }
      setDraft(null);
      setNotice(
        text(
          "服务器模型元数据已保存。计费倍率和渠道权限请在各自页面核对。",
          "Server model metadata saved. Check billing ratios and channel permissions on their respective pages.",
          "حُفظت بيانات نموذج الخادم. تحقق من معاملات الفوترة وصلاحيات القنوات في صفحاتها.",
        ),
      );
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.status === 409
          ? text(
              "模型目录已变化，本次未覆盖。请刷新并重新打开编辑。",
              "The model catalog changed and was not overwritten. Refresh and reopen the editor.",
              "تغيّر فهرس النماذج ولم يُستبدل. حدّث وأعد فتح المحرر.",
            )
          : caught instanceof ApiError && caught.status === 400
            ? text(
                "服务器拒绝此元数据，草稿已保留，请检查字段。",
                "The server rejected this metadata; the draft is retained. Check the fields.",
                "رفض الخادم هذه البيانات واحتُفظ بالمسودة. تحقق من الحقول.",
              )
            : text(
                "无法确认保存结果，草稿已保留。请刷新核对服务器数据后再操作。",
                "The save result is unconfirmed and the draft is retained. Refresh and check server data before trying again.",
                "تعذر تأكيد الحفظ واحتُفظ بالمسودة. حدّث وتحقق من بيانات الخادم قبل المحاولة مجددًا.",
              ),
      );
    }
  };
  const reference = (row: ModelMeta) => (
    <dl className="sm-references">
      {(
        [
          [
            "official_input_per_m",
            text(
              "官方参考输入 USD/百万",
              "Official reference input USD/M",
              "إدخال مرجعي رسمي دولار/مليون",
            ),
          ],
          [
            "official_output_per_m",
            text(
              "官方参考输出 USD/百万",
              "Official reference output USD/M",
              "إخراج مرجعي رسمي دولار/مليون",
            ),
          ],
          [
            "official_cache_read_per_m",
            text(
              "官方缓存读取参考 USD/百万",
              "Official cache-read reference USD/M",
              "مرجع قراءة الذاكرة دولار/مليون",
            ),
          ],
          [
            "official_cache_write_per_m",
            text(
              "官方缓存写入参考 USD/百万",
              "Official cache-write reference USD/M",
              "مرجع كتابة الذاكرة دولار/مليون",
            ),
          ],
          [
            "official_per_request",
            text(
              "官方按次参考 USD",
              "Official per-request reference USD",
              "مرجع رسمي لكل طلب بالدولار",
            ),
          ],
          [
            "official_cache_write_5m_per_m",
            text(
              "官方5分钟缓存写入 USD/百万",
              "Official 5m cache write USD/M",
              "كتابة رسمية 5 دقائق دولار/مليون",
            ),
          ],
          [
            "official_cache_write_1h_per_m",
            text(
              "官方1小时缓存写入 USD/百万",
              "Official 1h cache write USD/M",
              "كتابة رسمية ساعة دولار/مليون",
            ),
          ],
        ] as const
      ).map(([key, label]) => (
        <div key={key}>
          <dt>{label}</dt>
          <dd>
            <bdi>{row[key] ?? "—"}</bdi>
          </dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div
      className="catalog-management server-model-metadata system-aligned"
      data-system-page="models"
    >
      <div className="sm-page-context">
        <span>
          {text(
            "模型与资源 · 服务器配置",
            "Models and resources · Server configuration",
            "النماذج والموارد · إعداد الخادم",
          )}
        </span>
        <span>
          {text(
            "管理员会话 · 真实配置",
            "Administrator session · Live configuration",
            "جلسة مسؤول · إعداد فعلي",
          )}
        </span>
      </div>
      <header className="cm-heading">
        <div>
          <h1>
            {text(
              "标准模型与价格",
              "Standard models and pricing",
              "النماذج القياسية والأسعار",
            )}
          </h1>
          <p>
            {text(
              "对客的调用身份与计费基准。模型可用性由资源映射与投放决定。",
              "Customer-facing model identities and base prices. Availability depends on resource mappings and deployment.",
              "هويات النماذج وأسعارها الأساسية للعملاء. يعتمد التوفر على ربط الموارد ونشرها.",
            )}
          </p>
        </div>
        <div className="cm-actions">
          <Button
            variant="primary"
            disabled={!writable}
            onClick={() => begin()}
          >
            {text("新增模型", "New model", "نموذج جديد")}
          </Button>
        </div>
      </header>

      {query.isLoading && (
        <p role="status">
          {text(
            "正在读取服务器模型…",
            "Loading server models…",
            "جارٍ تحميل نماذج الخادم…",
          )}
        </p>
      )}
      {query.isError && (
        <p role="alert">
          {text(
            "无法确认服务器模型元数据或版本保护能力，已隐藏缓存并暂停编辑。",
            "Cannot verify server model metadata or revision-guard support. Cached data is hidden and editing is paused.",
            "تعذر التحقق من بيانات نماذج الخادم أو حماية الإصدار. أُخفيت البيانات السابقة وأُوقف التحرير.",
          )}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {readable && selected && (
        <section className="pricing-panel">
          <div className="cm-actions">
            <Button onClick={() => selectModel()}>
              {text(
                "返回服务器模型列表",
                "Back to server model list",
                "العودة إلى قائمة نماذج الخادم",
              )}
            </Button>
            {current && (
              <>
                <Button disabled={!writable} onClick={() => begin(current)}>
                  {text("编辑元数据", "Edit metadata", "تحرير البيانات")}
                </Button>
                <Button
                  disabled={!writable}
                  onClick={() => begin(current, true)}
                >
                  {text("删除元数据", "Delete metadata", "حذف البيانات")}
                </Button>
              </>
            )}
          </div>
          {current ? (
            <>
              <h2>
                <bdi>{current.model}</bdi>
              </h2>
              {current.display_name && <p>{current.display_name}</p>}
              <p>{current.vendor_display || current.vendor || "—"}</p>
              <p>{current.description || "—"}</p>
              <p>
                {text("能力标签", "Capability tags", "وسوم القدرات")}:{" "}
                <bdi>{current.tags || "—"}</bdi>
              </p>
              <dl className="sm-limits">
                {[
                  [
                    text("上下文上限", "Context limit", "حد السياق"),
                    current.context_length,
                  ],
                  [
                    text("最大输入", "Max input", "أقصى إدخال"),
                    current.max_input ?? 0,
                  ],
                  [
                    text("最大输出", "Max output", "أقصى إخراج"),
                    current.max_output,
                  ],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd title={`${value} tokens`}>
                      {value
                        ? formatTokenCount(Number(value))
                        : text("未知", "Unknown", "غير معروف")}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="sm-price-comparison">
                <ModelPriceSummary model={current.model} />
                <section>
                  <h3>
                    {text(
                      "官方参考价",
                      "Official reference prices",
                      "الأسعار الرسمية المرجعية",
                    )}
                  </h3>
                  {reference(current)}
                  <OfficialReferenceSource meta={current} />
                  <ModelEnrichmentPanel
                    key={current.model}
                    meta={current}
                    catalogRevision={data.revision}
                  />
                  <ModelIdentifierCorrection
                    model={current.model}
                    onCorrected={(id, pricingReady, reloadPending) => {
                      selectModel(id);
                      setNotice(
                        pricingReady && !reloadPending
                          ? text(
                              "模型标识已迁移，当前进程已加载对应费率。其他进程接单时会校验版本。",
                              "Model ID migrated and this process loaded the prices. Other processes check their versions at admission.",
                              "رُحّل المعرف وحمّلت العملية الأسعار؛ تتحقق العمليات الأخرى من الإصدار عند القبول.",
                            )
                          : text(
                              "模型标识迁移已提交，配置同步尚未完成。请核对配置状态；未加载所需费率的进程会拒绝相关新请求，不要再次迁移模型。",
                              "The model ID migration is committed; configuration synchronization is pending. Check configuration status. Processes missing the required prices reject affected new requests. Do not migrate the model again.",
                              "تم اعتماد ترحيل المعرف ولا تزال مزامنة الإعدادات معلقة. تحقق من الحالة؛ ترفض العمليات غير المحدثة الطلبات الجديدة المتأثرة. لا تكرر الترحيل.",
                            ),
                      );
                    }}
                  />
                </section>
              </div>
            </>
          ) : (
            <p>
              {text(
                "服务器没有此模型的登记元数据。",
                "No metadata is registered for this model on the server.",
                "لم تُسجل بيانات هذا النموذج في الخادم.",
              )}
            </p>
          )}
        </section>
      )}
      <div hidden={!!selected}>
        <StandardModelTable
          rows={rows}
          writable={writable}
          onSelect={selectModel}
          onEdit={(row, tab = "basic") => {
            begin(row);
            setEditorTab(tab);
          }}
          onDelete={(row) => begin(row, true)}
          onRefresh={refreshModels}
          catalogLoading={query.isLoading}
          catalogError={query.isError}
        />
      </div>

      <details className="sm-management-tools">
        <summary>
          {text(
            "更多模型管理",
            "More model controls",
            "المزيد من إدارة النماذج",
          )}
        </summary>
        <div className="cm-actions">
          <OfficialReferenceImport />
          <Button
            disabled={query.isFetching}
            onClick={() => void refreshModels()}
          >
            {text("刷新模型", "Refresh models", "تحديث النماذج")}
          </Button>
          <Link to="/admin?tab=pricing">
            {text(
              "模型计费定价",
              "Model billing prices",
              "أسعار فوترة النماذج",
            )}
          </Link>
          <Link to="/console/channels">
            {text(
              "渠道与资源清单",
              "Channels and resource inventory",
              "القنوات وقائمة الموارد",
            )}
          </Link>
          <Link to="/console/model-pricing?demo=1">
            {text(
              "浏览器演示定价（独立）",
              "Browser Demo pricing (separate)",
              "تسعير المتصفح التجريبي (مستقل)",
            )}
          </Link>
        </div>
        {data && (
          <small>
            {text(
              "模型目录版本",
              "Model catalog version",
              "إصدار فهرس النماذج",
            )}
            : <bdi>v{data.revision}</bdi>
          </small>
        )}
      </details>
      <Modal
        className={`server-model-dialog ${draft?.remove ? "" : "sm-model-inspector"} ${videoTab && videoAction.expanded ? "sm-model-inspector--expanded" : ""}`}
        open={!!draft}
        onOpenChange={(open) => {
          if (!open) closeEditor();
        }}
        preventOutsideClose
        title={
          draft?.remove
            ? text(
                "删除服务器模型元数据",
                "Delete server model metadata",
                "حذف بيانات نموذج الخادم",
              )
            : draft?.original
              ? draft.row.display_name || draft.row.model
              : text("新建标准模型", "New standard model", "نموذج قياسي جديد")
        }
        description={
          draft?.row.model ||
          text(
            "标准模型是对客的调用身份与计费基准。",
            "A standard model defines the API identity and billing baseline.",
            "يحدد النموذج القياسي هوية الاستدعاء وأساس الفوترة.",
          )
        }
        footer={
          <>
            <small className="sm-editor-save-note">
              {text(
                "资料与参考价经审阅后保存；计费与上架操作单独确认生效。",
                "Review to save metadata and references. Pricing and listing changes have separate confirmations.",
                "راجع لحفظ البيانات والمراجع. تغييرات التسعير والإدراج لها تأكيدات منفصلة.",
              )}
            </small>
            <Button disabled={pending} onClick={closeEditor}>
              {text("取消", "Cancel", "إلغاء")}
            </Button>
            <Button
              variant="primary"
              disabled={
                videoTab
                  ? !videoAction.enabled
                  : editingPrice ||
                    !valid ||
                    !writable ||
                    conflict ||
                    pending ||
                    (!draft?.remove && !metadataDirty)
              }
              onClick={() =>
                videoTab
                  ? videoEditor.current?.commit()
                  : review
                    ? void save()
                    : setReview(true)
              }
            >
              {videoTab
                ? videoAction.label
                : review
                  ? text(
                      "确认服务器元数据",
                      "Confirm server metadata",
                      "تأكيد بيانات الخادم",
                    )
                  : text(
                      "预览元数据变更",
                      "Review metadata changes",
                      "مراجعة تغييرات البيانات",
                    )}
            </Button>
          </>
        }
      >
        {draft && videoModel && !draft.remove && !review && (
          <div
            className="sm-editor-tabs"
            role="tablist"
            aria-label={text("模型设置", "Model settings", "إعدادات النموذج")}
            onKeyDown={(event) => {
              if (pending) return;
              const keys = ["basic", "price", "reference", "history"];
              let index = keys.indexOf(editorTab);
              if (["ArrowLeft", "ArrowRight"].includes(event.key))
                index =
                  (index +
                    (event.key === "ArrowRight" ? 1 : -1) +
                    keys.length) %
                  keys.length;
              else if (event.key === "Home") index = 0;
              else if (event.key === "End") index = keys.length - 1;
              else return;
              event.preventDefault();
              setEditorTab(keys[index]);
              document.getElementById(`${editorId}-${keys[index]}`)?.focus();
            }}
          >
            {[
              [
                "basic",
                text("基本信息", "Basic information", "المعلومات الأساسية"),
              ],
              [
                "price",
                text(
                  "平台基准价",
                  "Platform base price",
                  "السعر الأساسي للمنصة",
                ),
              ],
              [
                "reference",
                text("官方参考价", "Official reference", "المرجع الرسمي"),
              ],
              [
                "history",
                text("价格变更摘要", "Price changes", "تغييرات الأسعار"),
              ],
            ].map(([key, label]) => (
              <button
                key={key}
                id={`${editorId}-${key}`}
                role="tab"
                aria-selected={editorTab === key}
                aria-controls={`${editorId}-panel`}
                tabIndex={editorTab === key ? 0 : -1}
                disabled={pending}
                onClick={() => setEditorTab(key)}
              >
                {label}
                {key === "history" && (
                  <span className="sm-history-count">
                    {historyCount ?? "—"}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        {draft && (review || draft.remove) && (
          <p className="sm-draft-version">
            {text(
              "草稿目录版本",
              "Draft catalog version",
              "إصدار فهرس المسودة",
            )}
            : <bdi>v{draft.revision}</bdi>
          </p>
        )}
        {draft &&
          (review ? (
            <div className="sm-review">
              <h3>
                <bdi>{draft.row.model}</bdi>
              </h3>
              {draft.remove ? (
                <p>
                  {text(
                    "仅删除这条模型元数据；不删除渠道、密钥、历史记录或计费价格。缺少能力/上下文元数据可能使部分智能候选被拒绝。",
                    "Deletes this model metadata only. Channels, keys, historical records and billing prices remain. Missing capability/context metadata can exclude some smart-routing candidates.",
                    "يحذف بيانات هذا النموذج فقط دون القنوات أو المفاتيح أو السجلات أو أسعار الفوترة. قد يستبعد غياب بيانات القدرات أو السياق بعض مرشحي التوجيه الذكي.",
                  )}
                </p>
              ) : (
                <>
                  <p>{draft.row.vendor_display || draft.row.vendor || "—"}</p>
                  <p>
                    <bdi>{draft.row.tags || "—"}</bdi>
                  </p>
                  <p>
                    {text(
                      "上下文 / 最大输出",
                      "Context / max output",
                      "السياق / أقصى إخراج",
                    )}
                    :{" "}
                    <bdi>
                      {draft.row.context_length} / {draft.row.max_output}
                    </bdi>
                  </p>
                  <p>{draft.row.description || "—"}</p>
                  <p>
                    {text(
                      "兼容分组 / 排序权重",
                      "Compatible groups / sort weight",
                      "المجموعات المتوافقة / وزن الترتيب",
                    )}
                    :{" "}
                    <bdi>
                      {draft.row.compatible_groups || "—"} /{" "}
                      {draft.row.sort_weight}
                    </bdi>
                  </p>
                  <p>
                    {text(
                      "本次保存模型资料与下列官方参考价；未修改的字段保持原值，未知值不补造。实际计费基准与上架状态独立维护。",
                      "Save this metadata and the official references below. Unedited fields retain their values and unknown values remain unknown. Billing base prices and listing status are maintained separately.",
                      "تُحفظ البيانات والمراجع الرسمية أدناه. تبقى الحقول غير المعدلة كما هي والقيم المجهولة مجهولة. تُدار الأسعار الأساسية والإدراج منفصلة.",
                    )}
                  </p>
                  {reference(draft.row)}
                  <Button
                    disabled={pending}
                    onClick={() => {
                      setReview(false);
                      setError("");
                    }}
                  >
                    {text("返回编辑", "Back to edit", "العودة للتحرير")}
                  </Button>
                </>
              )}
            </div>
          ) : (
            <div
              role={videoModel ? "tabpanel" : "group"}
              id={`${editorId}-panel`}
              aria-labelledby={
                videoModel ? `${editorId}-${editorTab}` : undefined
              }
              tabIndex={0}
            >
              {videoModel && draft.original && (
                <div hidden={editorTab !== "price"}>
                  <VideoPricingEditor
                    ref={videoEditor}
                    model={draft.original.model}
                    draft={videoDraft}
                    onDraft={setVideoDraft}
                    onAction={setVideoAction}
                  />
                </div>
              )}
              {(!videoModel || editorTab === "basic") && (
                <ModelBasicFields
                  row={draft.row}
                  existing={!!draft.original}
                  vendors={[
                    ...new Set(rows.map((row) => row.vendor).filter(Boolean)),
                  ]}
                  writable={writable && !conflict && !pending}
                  patch={patch}
                  tokenInputs={draft.tokenInputs}
                  onTokenInput={patchTokenInput}
                />
              )}
              {!videoModel && (
                <section
                  className="sm-price-section"
                  ref={(node) => {
                    if (node && editorTab === "price") {
                      node.scrollIntoView({ block: "start" });
                      setEditorTab("basic");
                    }
                  }}
                >
                  <h3>
                    {text(
                      "平台基准价",
                      "Platform base price",
                      "السعر الأساسي للمنصة",
                    )}
                  </h3>
                  {draft.original ? (
                    <>
                      <ModelPriceSummary
                        model={draft.row.model}
                        showEditLink={false}
                      />
                      <ServerTokenPricing
                        model={draft.row.model}
                        onEditing={setEditingPrice}
                        onSaving={setSavingPrice}
                      />
                      <details className="sm-inline-fold">
                        <summary>
                          {text(
                            "缓存单价与独立时段",
                            "Cache prices and time windows",
                            "أسعار التخزين والفترات",
                          )}
                        </summary>
                        <ServerTokenTimePricingEditor model={draft.row.model} />
                      </details>
                      <details className="sm-inline-fold">
                        <summary>
                          {text(
                            "每周分时倍率",
                            "Weekly multipliers",
                            "معاملات أسبوعية",
                          )}
                        </summary>
                        <ServerTimePricingEditor model={draft.row.model} />
                      </details>
                      <details className="sm-inline-fold">
                        <summary>
                          {text(
                            "基准价试算",
                            "Base price estimate",
                            "تقدير السعر الأساسي",
                          )}
                        </summary>
                        <ModelBasePriceEstimate model={draft.row.model} />
                      </details>
                    </>
                  ) : (
                    <p>
                      {text(
                        "请先保存模型，再配置平台计费价格。",
                        "Save the model before configuring its platform prices.",
                        "احفظ النموذج قبل ضبط أسعاره على المنصة.",
                      )}
                    </p>
                  )}
                  {draft.original && (
                    <div className="sm-listing-line">
                      <strong>{text("上架状态", "Listing", "الإدراج")}</strong>
                      <ModelListingControl
                        model={draft.original.model}
                        writable={writable && !conflict && !pending}
                      />
                    </div>
                  )}
                </section>
              )}
              {!videoModel && (
                <details
                  className="sm-inline-fold"
                  ref={(node) => {
                    if (node && editorTab === "reference") {
                      node.open = true;
                      node.scrollIntoView({ block: "start" });
                      setEditorTab("basic");
                    }
                  }}
                >
                  <summary>
                    {text("官方参考价", "Official reference", "المرجع الرسمي")}
                  </summary>
                  <ModelOfficialPriceFields row={draft.row} patch={patch} />
                </details>
              )}
              {videoModel && editorTab === "reference" && (
                <ModelOfficialPriceFields row={draft.row} patch={patch} />
              )}
              {!videoModel && draft.original && (
                <details className="sm-inline-fold">
                  <summary>
                    {text("价格变更摘要", "Price changes", "تغييرات الأسعار")} ·{" "}
                    {historyCount ?? "—"}
                  </summary>
                  <ModelPriceHistory
                    model={draft.row.model}
                    onCount={setHistoryCount}
                  />
                </details>
              )}
              {videoModel &&
                editorTab === "history" &&
                (draft.original ? (
                  <ModelPriceHistory
                    model={draft.row.model}
                    onCount={setHistoryCount}
                  />
                ) : (
                  <p>
                    {text(
                      "新模型暂无价格记录。",
                      "New models have no price records.",
                      "لا توجد سجلات أسعار للنماذج الجديدة.",
                    )}
                  </p>
                ))}
            </div>
          ))}
        {conflict && draft && (
          <p role="alert">
            {text(
              "目录版本已变化或读取不可用，请刷新并重新打开编辑。",
              "The catalog changed or cannot be read. Refresh and reopen the editor.",
              "تغيّر الفهرس أو تعذرت قراءته. حدّث وأعد فتح المحرر.",
            )}
          </p>
        )}
        {!readable && draft && (
          <p role="alert">
            {text(
              "服务器读取不可用，已暂停保存。",
              "Server data cannot be read; saving is paused.",
              "تعذرت قراءة بيانات الخادم؛ أُوقف الحفظ.",
            )}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
      </Modal>
      <ConfirmDialog
        open={discard}
        onOpenChange={setDiscard}
        title={text(
          "放弃未保存的修改？",
          "Discard unsaved changes?",
          "تجاهل التغييرات غير المحفوظة؟",
        )}
        description={text(
          "关闭后本次模型资料和参考价草稿不会保存。已单独确认的计费或上架变更仍然有效。",
          "Closing discards this metadata and reference draft. Separately confirmed pricing or listing changes remain effective.",
          "يؤدي الإغلاق إلى تجاهل مسودة البيانات والمراجع. تظل تغييرات التسعير والإدراج المؤكدة منفصلة سارية.",
        )}
        confirmLabel={text("放弃修改", "Discard changes", "تجاهل التغييرات")}
        cancelLabel={text("继续编辑", "Keep editing", "متابعة التحرير")}
        onConfirm={() => {
          discardConfirmed.current = true;
          setDiscard(false);
        }}
        onAfterClose={() => {
          if (discardConfirmed.current) {
            discardConfirmed.current = false;
            setDraft(null);
          }
        }}
      />
    </div>
  );
}
