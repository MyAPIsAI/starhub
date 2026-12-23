import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { Button } from "../components/ui/button";
import { Modal } from "../components/ui/overlay";
import { apiGet } from "../lib/api/http";
import { useResourceMutation } from "../lib/api/resource";
import { useServiceGroupCatalog } from "../lib/api/service-group";
import { usePlazaModelMeta } from "../lib/api/plaza-meta";
import { useSessionQueryIdentity } from "../lib/system-access";
import type { ResourceCatalog } from "../lib/resource-catalog";
import type { ResourcePlacement } from "../config/models";
import {
  compatibleResourceModel,
  resourceGroupOptions,
} from "../lib/resource-placement-editor";
import { useSettingsText } from "./settings-text";
import "./resource-placement-manager.css";

export function ResourcePlacementManager({
  id,
  mode,
  catalog,
  onClose,
  onSaved,
}: {
  id: string;
  mode: "groups" | "mapping";
  catalog: ResourceCatalog;
  onClose: () => void;
  onSaved: (revision: number) => void;
}) {
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const [initial] = useState(() => ({
    revision: catalog.revision,
    placement: structuredClone(catalog.placements[id]),
  }));
  const [draft, setDraft] = useState<ResourcePlacement>(() =>
    structuredClone(initial.placement),
  );
  const [search, setSearch] = useState("");
  const [review, setReview] = useState<string>();
  const [error, setError] = useState("");
  const mutation = useResourceMutation();
  const groups = useServiceGroupCatalog(mode === "groups", true);
  const models = usePlazaModelMeta(mode === "mapping", true);
  const listings = useQuery({
    queryKey: ["resource-mapping-listings", identity],
    enabled: mode === "mapping",
    staleTime: 0,
    retry: false,
    refetchInterval: 5000,
    queryFn: async ({ signal }) => {
      const data = await apiGet<{
        schema: string;
        items: { model: string; listed: boolean; revision: number }[];
      }>("/api/plaza/listings", signal);
      if (
        data.schema !== "model_listings_v1" ||
        !Array.isArray(data.items) ||
        data.items.some(
          (row) =>
            typeof row.model !== "string" ||
            typeof row.listed !== "boolean" ||
            !Number.isSafeInteger(row.revision),
        )
      )
        throw Error("Invalid model listings");
      return data.items;
    },
  });
  const resource = catalog.snapshot?.instances.find((row) => row.id === id);
  const channel = catalog.snapshot?.channels.find(
    (row) => row.id === resource?.channelId,
  );
  const available =
    resource?.status === "available" && channel?.enabled === true;
  const options =
    resource && groups.data
      ? resourceGroupOptions(resource, groups.data, !!draft.modelId, available)
      : [];
  const shown = options.filter((group) =>
    [group.id, group.name].some((value) =>
      value.toLowerCase().includes(search.trim().toLowerCase()),
    ),
  );
  const eligible = shown.filter((group) => !group.reason);
  const selected = new Set(draft.groupIds);
  const original = new Set(initial.placement.groupIds);
  const added = draft.groupIds.filter((group) => !original.has(group));
  const removed = initial.placement.groupIds.filter(
    (group) => !selected.has(group),
  );
  const ready =
    mode === "groups"
      ? groups.isSuccess && !groups.isError && !groups.isFetching
      : models.isSuccess &&
        !models.isError &&
        !models.isFetching &&
        listings.isSuccess &&
        !listings.isError &&
        !listings.isFetching;
  const fingerprint = JSON.stringify(
    mode === "groups" ? groups.data : [models.data?.revision, listings.data],
  );
  const unreadable =
    mode === "groups"
      ? !groups.data || groups.isError
      : !models.data || models.isError || !listings.data || listings.isError;
  const stale = initial.revision !== catalog.revision || !resource;
  const reviewStale =
    review !== undefined && (unreadable || review !== fingerprint);
  const changed =
    draft.modelId !== initial.placement.modelId ||
    draft.enabled !== initial.placement.enabled ||
    added.length > 0 ||
    removed.length > 0;
  const blocked =
    !ready ||
    stale ||
    reviewStale ||
    mutation.isPending ||
    !changed ||
    draft.groupIds.length > 100 ||
    (draft.enabled && !available) ||
    (mode === "groups" &&
      draft.groupIds.some(
        (group) =>
          resource?.allowedGroups && !resource.allowedGroups.includes(group),
      ));
  const allowedModels = resource
    ? (models.data?.models ?? []).filter(
        (model) =>
          compatibleResourceModel(resource, model) &&
          !listings.data?.some(
            (entry) => entry.model === model.model && !entry.listed,
          ),
      )
    : [];
  const toggle = (group: string, checked: boolean) => {
    const next = new Set(draft.groupIds);
    checked ? next.add(group) : next.delete(group);
    setDraft({ ...draft, groupIds: [...next], enabled: next.size > 0 });
  };
  const reason = (value?: string) =>
    value === "scope"
      ? text(
          "超出来源允许的分组范围",
          "Outside the source group scope",
          "خارج نطاق مجموعات المصدر",
        )
      : value === "unavailable"
        ? text(
            "来源或渠道不可用",
            "Source or channel unavailable",
            "المصدر أو القناة غير متاح",
          )
        : value === "unmapped"
          ? text(
              "请先管理映射，选择标准模型",
              "Select a standard model in Manage mapping first",
              "اختر نموذجًا قياسيًا في إدارة الربط أولاً",
            )
          : value === "disabled"
            ? text("分组已停用", "Group disabled", "المجموعة معطلة")
            : text(
                "分组尚未配置有效倍率",
                "Group has no valid pricing multiplier",
                "لا يوجد مضاعف سعر صالح للمجموعة",
              );
  const submit = async () => {
    if (blocked) return;
    if (
      mode === "groups" &&
      added.some(
        (id) => !options.some((group) => group.id === id && !group.reason),
      )
    )
      return;
    if (
      mode === "mapping" &&
      draft.modelId !== null &&
      !allowedModels.some((model) => model.model === draft.modelId)
    )
      return;
    if (review === undefined) {
      setReview(fingerprint);
      return;
    }
    try {
      setError("");
      const result = await mutation.mutateAsync({
        expected_revision: initial.revision,
        id,
        placement: draft,
      });
      onSaved(result.revision);
      onClose();
    } catch {
      setError(
        text(
          "无法确认保存结果。请关闭后刷新核对，再重新打开编辑。",
          "Save outcome is unconfirmed. Close and refresh to check before editing again.",
          "تعذر تأكيد الحفظ. أغلق وحدّث للتحقق قبل التحرير مجددًا.",
        ),
      );
    }
  };
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) onClose();
      }}
      preventOutsideClose
      className="ri-placement-dialog"
      size="wide"
      title={
        review
          ? text(
              "确认保存资源配置",
              "Confirm inventory save",
              "تأكيد حفظ المخزون",
            )
          : mode === "groups"
            ? text(
                "管理实例投放分组",
                "Manage instance placement groups",
                "إدارة مجموعات نشر المورد",
              )
            : text(
                "管理资源映射",
                "Manage resource mapping",
                "إدارة ربط المورد",
              )
      }
      description={
        mode === "groups"
          ? text(
              "为这个实际资源实例选择服务分组。勾选仅修改草稿，确认保存后才生效。",
              "Choose service groups for this resource instance. Checkboxes update a draft; confirm to save.",
              "اختر مجموعات الخدمة لهذا المورد. التحديد يعدّل مسودة ولا يُحفظ إلا بعد التأكيد.",
            )
          : text(
              "模型映射先保存在草稿中，审阅后一次提交。",
              "Model mapping is drafted first and saved after review.",
              "يُحفظ ربط النموذج في مسودة ثم يُرسل بعد المراجعة.",
            )
      }
      footer={
        <>
          <Button disabled={mutation.isPending} onClick={onClose}>
            {text("取消", "Cancel", "إلغاء")}
          </Button>
          {review !== undefined && (
            <Button
              disabled={mutation.isPending}
              onClick={() => setReview(undefined)}
            >
              {text("返回编辑", "Back to editing", "العودة للتحرير")}
            </Button>
          )}
          <Button
            disabled={
              blocked ||
              (mode === "groups" &&
                added.some(
                  (id) =>
                    !options.some((group) => group.id === id && !group.reason),
                )) ||
              (mode === "mapping" &&
                draft.modelId !== null &&
                !allowedModels.some((model) => model.model === draft.modelId))
            }
            onClick={() => void submit()}
          >
            {mutation.isPending
              ? text("正在保存…", "Saving…", "جارٍ الحفظ…")
              : review !== undefined
                ? text("确认保存", "Confirm save", "تأكيد الحفظ")
                : text("审阅变更", "Review changes", "مراجعة التغييرات")}
          </Button>
        </>
      }
    >
      <div className="ri-placement-manager">
        {mode === "mapping" ? (
          <dl className="ri-placement-identity ri-mapping-identity">
            {[
              [text("所属渠道", "Channel", "القناة"), channel?.name ?? "—"],
              [text("资源标识", "Resource identifier", "معرّف المورد"), id],
              [
                text("上游模型", "Upstream model", "نموذج المنبع"),
                resource?.upstreamModel ?? "—",
              ],
              [
                text("快照状态", "Snapshot status", "حالة اللقطة"),
                available
                  ? text("来源可用", "Source available", "المصدر متاح")
                  : text(
                      "来源或渠道不可用",
                      "Source or channel unavailable",
                      "المصدر أو القناة غير متاح",
                    ),
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <bdi>{value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="ri-placement-identity">
            <div>
              <strong>
                {resource?.canonicalModel} · {channel?.name}
              </strong>
              <code dir="ltr">{resource?.upstreamModel}</code>
              <code dir="ltr">{id}</code>
            </div>
            <p>
              {text(
                "本次仅编辑此实例；同模型的其他实例保持原配置。",
                "Only this instance is edited; other instances of the model keep their configuration.",
                "يُحرر هذا المورد فقط؛ تحتفظ موارد النموذج الأخرى بإعداداتها.",
              )}
            </p>
          </div>
        )}
        {stale && (
          <p role="alert">
            {text(
              "服务器版本已变化，请关闭并重新打开编辑。",
              "The server revision changed. Close and reopen the editor.",
              "تغير إصدار الخادم. أغلق المحرر وأعد فتحه.",
            )}
          </p>
        )}
        {reviewStale && (
          <p role="alert">
            {text(
              "目录已变化，请返回编辑并重新审阅。",
              "The catalog changed. Return to editing and review again.",
              "تغير الدليل. عد إلى التحرير وراجع مجددًا.",
            )}
          </p>
        )}
        {unreadable && (
          <p
            role={
              groups.isError || models.isError || listings.isError
                ? "alert"
                : "status"
            }
          >
            {text(
              "正在核对服务器目录；读取失败时暂停编辑，请关闭后重试。",
              "Checking server catalogs. Editing pauses if loading fails; close and retry.",
              "جارٍ التحقق من أدلة الخادم. يتوقف التحرير عند فشل التحميل؛ أغلق وأعد المحاولة.",
            )}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {review !== undefined ? (
          <dl className="ri-placement-review">
            <dt>{text("标准模型", "Standard model", "النموذج القياسي")}</dt>
            <dd>
              <bdi>{draft.modelId || "—"}</bdi>
            </dd>
            <dt>
              {text("分组标识", "Group identifiers", "معرّفات المجموعات")}
            </dt>
            <dd>
              <bdi>{draft.groupIds.join(", ") || "—"}</bdi>
            </dd>
            <dt>{text("清单投放", "Inventory placement", "نشر المخزون")}</dt>
            <dd>
              {draft.enabled
                ? text("启用", "Enabled", "مفعل")
                : text("停用", "Disabled", "معطل")}
            </dd>
          </dl>
        ) : mode === "groups" ? (
          <>
            <div className="ri-placement-search">
              <label>
                <Search size={15} aria-hidden="true" />
                <input
                  aria-label={text(
                    "搜索分组名称或标识",
                    "Search group name or identifier",
                    "بحث اسم المجموعة أو معرفها",
                  )}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={text(
                    "搜索分组名称或标识",
                    "Search group name or identifier",
                    "بحث اسم المجموعة أو معرفها",
                  )}
                />
              </label>
              <span>
                {text(
                  `已选择 ${draft.groupIds.length} / ${options.length} 个分组`,
                  `${draft.groupIds.length} / ${options.length} groups selected`,
                  `تم تحديد ${draft.groupIds.length} / ${options.length} مجموعات`,
                )}
              </span>
            </div>
            <Button
              variant="ghost"
              disabled={!ready || eligible.length === 0}
              onClick={() => {
                const next = new Set(draft.groupIds);
                eligible.forEach((group) => {
                  if (next.size < 100) next.add(group.id);
                });
                setDraft({
                  ...draft,
                  groupIds: [...next],
                  enabled: next.size > 0,
                });
              }}
            >
              {text(
                "选择搜索结果中的可用分组",
                "Select available groups in search results",
                "اختيار المجموعات المتاحة في نتائج البحث",
              )}
            </Button>
            <div className="ri-placement-groups">
              {shown.map((group) => (
                <div
                  key={group.id}
                  className="ri-placement-group"
                  data-group-id={group.id}
                >
                  <div>
                    <label>
                      <input
                        type="checkbox"
                        checked={selected.has(group.id)}
                        disabled={
                          !ready ||
                          ((!!group.reason || selected.size >= 100) &&
                            !selected.has(group.id))
                        }
                        onChange={(event) =>
                          toggle(group.id, event.target.checked)
                        }
                      />
                      <bdi>{group.name}</bdi>
                    </label>
                    <span
                      className={group.reason ? "is-blocked" : "is-eligible"}
                    >
                      {group.reason
                        ? text(
                            "不可新增投放",
                            "Cannot add placement",
                            "لا يمكن إضافة نشر",
                          )
                        : text(
                            "满足配置条件",
                            "Configuration eligible",
                            "يستوفي شروط الإعداد",
                          )}
                    </span>
                  </div>
                  <p>
                    <bdi>{group.id}</bdi> ·{" "}
                    {group.policy?.price_tier !== null &&
                    group.policy?.price_tier !== undefined
                      ? `G${group.policy.price_tier}`
                      : text(
                          "不限路由档位",
                          "Any routing tier",
                          "أي فئة توجيه",
                        )}{" "}
                    · {group.policy?.minimum_quality ?? "S2"} ·{" "}
                    {group.visibility === "custom"
                      ? text("定制", "Custom", "مخصصة")
                      : text("通用", "Common", "عامة")}
                  </p>
                  {group.reason && (
                    <p className="ri-placement-warning">
                      {reason(group.reason)}
                      {selected.has(group.id) &&
                        group.reason === "scope" &&
                        text(
                          "；保存前须撤销此分组。",
                          "; remove this group before saving.",
                          "؛ أزل هذه المجموعة قبل الحفظ.",
                        )}
                      {selected.has(group.id) &&
                        group.reason !== "scope" &&
                        text(
                          "；已有投放可保留或撤销。",
                          "; existing placement may be retained or removed.",
                          "؛ يمكن الاحتفاظ بالنشر الحالي أو إزالته.",
                        )}
                    </p>
                  )}
                </div>
              ))}
              {ready && shown.length === 0 && (
                <p>
                  {text(
                    "没有匹配的分组。",
                    "No matching groups.",
                    "لا توجد مجموعات مطابقة.",
                  )}
                </p>
              )}
              {draft.groupIds
                .filter((id) => !options.some((group) => group.id === id))
                .map((id) => (
                  <label className="ri-placement-missing" key={id}>
                    <input
                      type="checkbox"
                      checked
                      onChange={() => toggle(id, false)}
                    />
                    <bdi>{id}</bdi>
                    {text(
                      "分组已不存在，可撤销",
                      "Group no longer exists; may be removed",
                      "لم تعد المجموعة موجودة؛ يمكن إزالتها",
                    )}
                  </label>
                ))}
            </div>
            <p className="ri-placement-help">
              {text(
                "保存会立即撤销失去有效映射或分组授权的已发布路线。来源证明缺失时，可能撤销该来源的全部路线。新增路线需通过网关发布审核。",
                "Saving immediately withdraws published routes that lose valid mapping or group access. A source with missing provenance may have all its routes withdrawn. New routes require publication review.",
                "يؤدي الحفظ فورًا إلى سحب المسارات المنشورة التي تفقد الربط أو صلاحية المجموعة. قد تُسحب جميع مسارات المصدر إذا غابت بيانات المنشأ. تتطلب المسارات الجديدة مراجعة النشر.",
              )}
            </p>
            <p className="ri-placement-draft">
              {text(
                `草稿：新增 ${added.length} 个 · 撤销 ${removed.length} 个。取消不会改变现有投放。`,
                `Draft: ${added.length} added · ${removed.length} removed. Cancel keeps existing placements.`,
                `المسودة: إضافة ${added.length} · إزالة ${removed.length}. الإلغاء يبقي النشر الحالي.`,
              )}
            </p>
          </>
        ) : (
          <>
            <label className="ri-mapping-select">
              {text(
                "映射到标准模型",
                "Map to standard model",
                "ربط بنموذج قياسي",
              )}
              <select
                aria-label={text(
                  "映射到标准模型",
                  "Map to standard model",
                  "ربط بنموذج قياسي",
                )}
                disabled={!ready}
                value={draft.modelId ?? ""}
                onChange={(event) => {
                  const modelId = event.target.value || null;
                  setDraft({
                    modelId,
                    groupIds:
                      modelId === initial.placement.modelId
                        ? [...initial.placement.groupIds]
                        : [],
                    enabled:
                      modelId === initial.placement.modelId
                        ? initial.placement.enabled
                        : false,
                  });
                }}
              >
                <option value="">
                  {text("取消映射", "Remove mapping", "إزالة الربط")}
                </option>
                {draft.modelId &&
                  !allowedModels.some(
                    (model) => model.model === draft.modelId,
                  ) && (
                    <option value={draft.modelId} disabled>
                      {draft.modelId} ·{" "}
                      {text(
                        "当前映射，暂不可重新选择",
                        "Current mapping; unavailable for reselection",
                        "الربط الحالي؛ غير متاح لإعادة الاختيار",
                      )}
                    </option>
                  )}
                {allowedModels.map((model) => (
                  <option key={model.model} value={model.model}>
                    {model.display_name || model.model}
                  </option>
                ))}
              </select>
            </label>
            <p className="ri-placement-help">
              {text(
                "仅可选择已上架且类型一致的具体模型。更换映射将清空此实例的旧分组，保存后须重新投放。",
                "Only listed concrete models of the same type can be selected. Changing mapping clears this instance's groups; configure placements again after saving.",
                "يمكن اختيار النماذج المحددة المتاحة من النوع نفسه فقط. تغيير الربط يمسح مجموعات هذا المورد؛ أعد إعداد النشر بعد الحفظ.",
              )}
            </p>
            <div className="ri-mapping-source">
              <div>
                <strong>
                  {text(
                    "资源启用",
                    "Source resource enabled",
                    "المورد المصدر مفعّل",
                  )}
                </strong>
                <p>
                  {text(
                    "同步快照模式中，资源启停由同步数据决定。",
                    "In snapshot mode, source data controls resource availability.",
                    "في وضع اللقطة، تتحكم بيانات المصدر في إتاحة المورد.",
                  )}
                </p>
              </div>
              <input
                type="checkbox"
                role="switch"
                disabled
                checked={available}
                aria-label={text(
                  "资源启用",
                  "Source resource enabled",
                  "المورد المصدر مفعّل",
                )}
              />
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
