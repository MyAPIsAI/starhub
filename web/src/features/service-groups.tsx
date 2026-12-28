import "./system-alignment.css";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../components/ui/button";
import { ConfirmDialog, Modal } from "../components/ui/overlay";
import { ApiError } from "../lib/api/http";
import {
  useServiceGroupCatalog,
  useUpsertServiceGroup,
  useDeleteServiceGroup,
} from "../lib/api/service-group";
import {
  configuredGroupRatio,
  validGroupDefinitionID,
  validGroupMultiplier,
  parseGroupAccountIDs,
  type ManagedServiceGroup,
} from "../lib/service-group-config";
import { isAdmin, useSystemAccess } from "../lib/system-access";
import { useSettingsText } from "./settings-text";
import { ServiceGroupTable } from "./service-group-table";
import { ServiceGroupRoutingControl } from "./service-group-routing-control";
import { readServiceLevel, successPercent } from "../lib/service-level";
import "../components/catalog-management.css";
import "./service-groups.css";

type Draft = {
  original: ManagedServiceGroup | null;
  id: string;
  locked: boolean;
  name: string;
  description: string;
  multiplier: string;
  enabled: boolean;
  statusPublic: boolean;
  visibility: "common" | "custom";
  accountText: string;
  replaceAccounts: boolean;
  optionVersion: number;
  ratios: Readonly<Record<string, number>>;
  remove: boolean;
};

const draftSignature = (draft: Draft) =>
  JSON.stringify({
    id: draft.id,
    name: draft.name,
    description: draft.description,
    multiplier: draft.multiplier,
    enabled: draft.enabled,
    statusPublic: draft.statusPublic,
    visibility: draft.visibility,
    accountText: draft.accountText,
    replaceAccounts: draft.replaceAccounts,
  });

export function ServiceGroups({ role: _role }: { role: number }) {
  const { text } = useSettingsText();
  const role = useSystemAccess((s) => s.role);
  const authenticated = useSystemAccess((s) => s.session.accountId !== null);
  const allowed = authenticated && isAdmin(role);
  const query = useServiceGroupCatalog(allowed);
  const upsert = useUpsertServiceGroup();
  const remove = useDeleteServiceGroup();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [page, setPage] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [discard, setDiscard] = useState(false);
  const initialDraft = useRef("");
  const opener = useRef<HTMLElement | null>(null);
  const client = useQueryClient();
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
  const data = query.isError ? undefined : query.data;
  const groups = new Map(data?.groups.map((g) => [g.group_id, g]));
  const ids = [
    ...new Set([...groups.keys(), ...Object.keys(data?.group_ratios ?? {})]),
  ].sort();
  const pages = Math.max(1, Math.ceil(ids.length / 20));
  const currentPage = Math.min(page, pages - 1);
  const pending = upsert.isPending || remove.isPending;
  const versionWritable =
    !!data && data.option_version < Number.MAX_SAFE_INTEGER;
  const current = draft && groups.get(draft.id.trim());
  const conflict =
    !!draft &&
    (!data ||
      data.option_version !== draft.optionVersion ||
      (draft.original
        ? current?.id !== draft.original.id ||
          current?.revision !== draft.original.revision
        : !!current));
  const draftAccounts =
    draft?.visibility === "custom"
      ? draft.original?.visibility === "custom" && !draft.replaceAccounts
        ? draft.original.account_ids
        : parseGroupAccountIDs(draft.accountText)
      : [];
  const valid =
    !!draft &&
    (draft.remove ||
      (validGroupDefinitionID(draft.id.trim()) &&
        draft.name.trim().length > 0 &&
        draft.name.trim().length <= 128 &&
        draft.description.length <= 512 &&
        validGroupMultiplier(draft.multiplier) &&
        draftAccounts !== null));
  const begin = (id = "", deleting = false, toggling = false) => {
    if (!data) return;
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const original = groups.get(id) ?? null;
    const ratio = configuredGroupRatio(data, id);
    upsert.reset();
    remove.reset();
    setError("");
    setNotice("");
    setReview(deleting || toggling);
    const next: Draft = {
      original,
      id,
      locked: !!id,
      name: original?.name ?? id,
      description: original?.description ?? "",
      multiplier:
        original?.multiplier ??
        (ratio !== undefined && ratio > 0 && ratio <= 100
          ? String(ratio)
          : id
            ? ""
            : "1"),
      enabled:
        toggling && original ? !original.enabled : (original?.enabled ?? true),
      visibility: original?.visibility ?? "common",
      statusPublic: original?.status_public === true,
      accountText: original?.account_ids.join("\n") ?? "",
      replaceAccounts: false,
      optionVersion: data.option_version,
      ratios: data.group_ratios,
      remove: deleting,
    };
    initialDraft.current = draftSignature(next);
    setDiscard(false);
    setDraft(next);
  };
  const finishClose = () => {
    setDraft(null);
    setDiscard(false);
    setError("");
  };
  const restoreOpener = () => {
    if (opener.current?.isConnected)
      opener.current.focus({ preventScroll: true });
  };
  const close = () => {
    if (pending) return;
    if (draft && initialDraft.current !== draftSignature(draft))
      setDiscard(true);
    else finishClose();
  };
  const refresh = async () => {
    setRefreshing(true);
    setNotice("");
    try {
      await Promise.allSettled([
        query.refetch(),
        client.invalidateQueries({
          queryKey: ["resource-catalog"],
          refetchType: "active",
        }),
        client.invalidateQueries({
          queryKey: ["group-routing-policy"],
          refetchType: "active",
        }),
      ]);
    } finally {
      setRefreshing(false);
    }
  };
  const save = async () => {
    if (
      !draft ||
      !data ||
      !review ||
      !valid ||
      conflict ||
      !versionWritable ||
      pending
    )
      return;
    const identity = {
      expected_group_id: draft.original?.id ?? 0,
      expected_revision: draft.original?.revision ?? 0,
      expected_option_version: draft.optionVersion,
    };
    try {
      if (draft.remove) {
        const result = await remove.mutateAsync({
          group_id: draft.id,
          ...identity,
        });
        if (result != null) throw new Error("Invalid deletion acknowledgement");
      } else {
        const result = await upsert.mutateAsync({
          group_id: draft.id.trim(),
          name: draft.name.trim(),
          description: draft.description.trim(),
          enabled: draft.enabled,
          multiplier: draft.multiplier.trim(),
          visibility: draft.visibility,
          ...(data?.status_visibility_guard
            ? {
                status_public:
                  draft.visibility === "common" && draft.statusPublic,
              }
            : {}),
          account_ids: draftAccounts ?? [],
          ...identity,
        });
        if (
          result.group_id !== draft.id.trim() ||
          result.revision !== identity.expected_revision + 1 ||
          (draft.original && result.id !== draft.original.id)
        )
          throw new Error("Invalid group update acknowledgement");
      }
      setDraft(null);
      setNotice(
        draft.remove
          ? text(
              "分组定义与对应倍率已删除。",
              "Group definition and its ratio were deleted.",
              "حُذف تعريف المجموعة ومعاملها.",
            )
          : text(
              "分组配置已保存，响应进程已完成设置重载。其他进程状态请查看配置同步。",
              "Group configuration saved; the response process reloaded its settings. Check configuration sync for other processes.",
              "حُفظت المجموعة وأعادت العملية المستجيبة تحميل الإعدادات. راجع المزامنة لبقية العمليات.",
            ),
      );
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.status === 409
          ? text(
              "分组或配置版本已变化，本次操作未覆盖。请刷新并重新打开编辑。",
              "The group or configuration version changed. This operation did not overwrite it. Refresh and reopen the editor.",
              "تغيّرت المجموعة أو إصدار الإعدادات. لم تستبدل هذه العملية التغيير. حدّث وأعد فتح المحرر.",
            )
          : caught instanceof ApiError && caught.status === 400
            ? text(
                "服务器拒绝了此配置，草稿已保留。请检查账号 ID 是否真实存在、名单格式与数量是否正确。",
                "The server rejected this configuration; the draft is retained. Check that account IDs exist and that the list format and size are valid.",
                "رفض الخادم هذا الإعداد واحتُفظ بالمسودة. تحقق من وجود معرّفات الحسابات وصحة تنسيق القائمة وحجمها.",
              )
            : text(
                "无法确认保存或重载结果。请刷新核对配置与同步状态；版本变化后须重新打开编辑。",
                "The save or reload outcome is unconfirmed. Refresh and check configuration sync; reopen after a version change.",
                "تعذر تأكيد الحفظ أو إعادة التحميل. حدّث وتحقق من المزامنة وأعد فتح المحرر عند تغير الإصدار.",
              ),
      );
    }
  };
  const oldRatio =
    draft && Object.prototype.hasOwnProperty.call(draft.ratios, draft.id.trim())
      ? draft.ratios[draft.id.trim()]
      : undefined;
  const unknown = text("未配置", "Unconfigured", "غير مهيّأ");
  return (
    <div
      className="catalog-management service-group-management system-aligned"
      data-system-page="groups"
    >
      <header className="cm-heading">
        <div>
          <h1>{text("服务分组", "Service groups", "مجموعات الخدمة")}</h1>
        </div>
        <div className="cm-actions">
          <Button
            variant="primary"
            disabled={!versionWritable || pending}
            onClick={() => begin()}
          >
            {text("新增服务分组", "Add service group", "إضافة مجموعة خدمة")}
          </Button>
        </div>
      </header>
      {query.isLoading && (
        <p role="status">
          {text(
            "正在读取分组配置…",
            "Loading group configuration…",
            "جارٍ تحميل إعدادات المجموعات…",
          )}
        </p>
      )}
      {query.isError && (
        <p role="alert">
          {text(
            "无法确认服务器配置、版本保护或账号权限校验能力，已隐藏旧数据并暂停编辑。请刷新重试。",
            "Cannot verify server configuration, version guards or account access checks. Cached data is hidden and editing is paused. Refresh to retry.",
            "تعذر التحقق من الإعدادات أو حماية الإصدار أو فحص صلاحيات الحساب. أُخفيت البيانات السابقة وأُوقف التحرير. حدّث للمحاولة.",
          )}
        </p>
      )}
      {notice && (
        <p className="pricing-notice" role="status">
          {notice}
        </p>
      )}
      <section className="sgm-list-card">
        <div className="sgm-list-toolbar">
          <strong>
            {data
              ? text(
                  `共 ${ids.length} 个服务分组`,
                  `${ids.length} service groups`,
                  `${ids.length} مجموعات خدمة`,
                )
              : text(
                  "分组数据未确认",
                  "Group data unconfirmed",
                  "بيانات المجموعة غير مؤكدة",
                )}
          </strong>
          <Button
            size="small"
            variant="secondary"
            className="sgm-refresh"
            disabled={refreshing || query.isFetching}
            onClick={() => void refresh()}
          >
            {refreshing
              ? text("刷新中…", "Refreshing…", "جارٍ التحديث…")
              : text("刷新", "Refresh", "تحديث")}
          </Button>
        </div>
        <ServiceGroupTable
          data={data}
          ids={ids.slice(currentPage * 20, (currentPage + 1) * 20)}
          writable={versionWritable && !pending}
          loading={query.isLoading}
          onEdit={(id) => begin(id)}
          onToggle={(id) => begin(id, false, true)}
        />
        {data && pages > 1 && (
          <div className="cm-actions sgm-pagination">
            <span>
              {text(
                `第 ${currentPage * 20 + 1}–${Math.min((currentPage + 1) * 20, ids.length)} 条，共 ${ids.length} 条`,
                `${currentPage * 20 + 1}–${Math.min((currentPage + 1) * 20, ids.length)} of ${ids.length}`,
                `${currentPage * 20 + 1}–${Math.min((currentPage + 1) * 20, ids.length)} من ${ids.length}`,
              )}
            </span>
            <Button
              disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)}
            >
              {text("上一页", "Previous", "السابق")}
            </Button>
            <Button
              disabled={currentPage >= pages - 1}
              onClick={() => setPage(currentPage + 1)}
            >
              {text("下一页", "Next", "التالي")}
            </Button>
          </div>
        )}
      </section>
      <details className="system-more">
        <summary>{text("分组说明", "Group notes", "ملاحظات المجموعة")}</summary>{" "}
        <p className="sgm-footnote">
          {text(
            "分组定义倍率大于 0 且不超过 100；已有零倍率选项原样保留。公开指标为运营目标，资源档位/质量独立约束评分路由，不修改客户计费。可用模型数按渠道目录覆盖统计，不保证已满足评分策略。",
            "Definition multipliers are above 0 and at most 100; existing zero-valued options remain. Published values are operator targets. Resource tier and quality constrain scored routing without changing customer billing. Model counts describe channel coverage, not policy eligibility.",
            "معامل التعريف أكبر من صفر ولا يتجاوز 100، وتبقى الخيارات الصفرية الحالية. القيم المنشورة أهداف تشغيلية. يقيد مستوى المورد وجودته التوجيه المسجل دون تغيير الفوترة. عدد النماذج يصف تغطية القنوات وليس أهلية السياسة.",
          )}
        </p>
      </details>
      <Modal
        className={`service-group-dialog ${review ? "is-review" : ""}`}
        preventOutsideClose
        open={!!draft}
        onAfterClose={restoreOpener}
        onOpenChange={(open) => !open && close()}
        title={
          draft?.remove
            ? text(
                "删除分组定义",
                "Delete group definition",
                "حذف تعريف المجموعة",
              )
            : draft?.original || draft?.locked
              ? text(
                  "编辑服务分组",
                  "Edit service group",
                  "تحرير مجموعة الخدمة",
                )
              : text("新增服务分组", "Add service group", "إضافة مجموعة خدمة")
        }
        description={text(
          "设置服务分组的计费倍率、可见性和启用状态。",
          "Set the service group's billing multiplier, visibility and enabled state.",
          "اضبط معامل فوترة مجموعة الخدمة ونطاقها وحالة تفعيلها.",
        )}
        footer={
          <>
            <Button disabled={pending} onClick={close}>
              {text("取消", "Cancel", "إلغاء")}
            </Button>
            {review ? (
              <Button
                variant="primary"
                disabled={pending || conflict || !valid || !versionWritable}
                onClick={() => void save()}
              >
                {text(
                  "确认分组变更",
                  "Confirm group changes",
                  "تأكيد تغييرات المجموعة",
                )}
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={!valid || conflict || !versionWritable}
                onClick={() => setReview(true)}
              >
                {text("保存", "Save", "حفظ")}
              </Button>
            )}
          </>
        }
      >
        {draft && (
          <>
            {review ? (
              <div className="sgm-review">
                <h3>
                  {draft.remove
                    ? text(
                        "删除定义及对应倍率",
                        "Delete definition and its ratio",
                        "حذف التعريف ومعامله",
                      )
                    : draft.name.trim()}
                </h3>
                <p>
                  {text(
                    "选项倍率变更",
                    "Option ratio change",
                    "تغيير معامل الخيار",
                  )}
                  :{" "}
                  <bdi>
                    {oldRatio ?? unknown} →{" "}
                    {draft.remove || !draft.enabled
                      ? unknown
                      : draft.multiplier.trim()}
                  </bdi>
                </p>
                <p>
                  {draft.remove || !draft.enabled
                    ? text(
                        "移除倍率后，该分组不再通过网关分组准入。此操作不修改账本。",
                        "After removing the ratio, this group no longer passes gateway group admission. Ledgers are unchanged.",
                        "بعد إزالة المعامل لا تجتاز المجموعة تحقق الدخول في البوابة. لا تتغير السجلات المالية.",
                      )
                    : draft.visibility === "custom"
                      ? text(
                          "保存会发布该倍率与下方账号范围。名单中匹配的服务器用户 ID 仍需通过模型、渠道与额度检查。",
                          "Saving publishes this ratio and the account scope below. Matching server user IDs still require model, channel and quota checks.",
                          "ينشر الحفظ المعامل ونطاق الحسابات أدناه. تظل معرّفات المستخدمين المطابقة خاضعة لفحوص النموذج والقناة والحصة.",
                        )
                      : text(
                          "公共账号范围：保存会发布该倍率，所有账号仍需通过密钥、模型、渠道与额度检查。",
                          "Common account scope: saving publishes this ratio. All accounts still require key, model, channel and quota checks.",
                          "نطاق حسابات عام: ينشر الحفظ هذا المعامل. تظل كل الحسابات خاضعة لفحوص المفتاح والنموذج والقناة والحصة.",
                        )}
                </p>
                {!draft.remove && draft.visibility === "custom" && (
                  <div className="sgm-legacy">
                    <strong>
                      {text(
                        "确认账号名单",
                        "Confirm account list",
                        "تأكيد قائمة الحسابات",
                      )}
                    </strong>
                    <p
                      dir="ltr"
                      role="region"
                      tabIndex={0}
                      aria-label={text(
                        "待保存账号标识",
                        "Account identifiers to save",
                        "معرّفات الحسابات للحفظ",
                      )}
                    >
                      {draftAccounts?.join(", ")}
                    </p>
                  </div>
                )}
                {
                  <Button
                    disabled={pending}
                    onClick={() => {
                      setReview(false);
                      setDraft({ ...draft, remove: false });
                      setError("");
                    }}
                  >
                    {text("返回编辑", "Back to edit", "العودة للتحرير")}
                  </Button>
                }
              </div>
            ) : (
              <div className="sgm-fields">
                {!draft.locked && (
                  <label className="cm-wide">
                    {text("分组标识", "Group identifier", "معرّف المجموعة")}
                    <input
                      dir="ltr"
                      maxLength={64}
                      value={draft.id}
                      onChange={(e) =>
                        setDraft({ ...draft, id: e.target.value })
                      }
                    />
                    <small>
                      {text(
                        "使用 2–64 位小写字母、数字、连字符或下划线，创建后不可修改。",
                        "Use 2–64 lowercase letters, digits, hyphens or underscores. It cannot change after creation.",
                        "استخدم 2–64 حرفًا صغيرًا أو رقمًا أو شرطة. لا يمكن تغييره بعد الإنشاء.",
                      )}
                    </small>
                  </label>
                )}
                <label>
                  {text("分组名称", "Group name", "اسم المجموعة")}
                  <input
                    maxLength={128}
                    value={draft.name}
                    onChange={(e) =>
                      setDraft({ ...draft, name: e.target.value })
                    }
                  />
                </label>
                <label>
                  {text("倍率", "Multiplier", "المعامل")}
                  <input
                    dir="ltr"
                    inputMode="decimal"
                    aria-label={text(
                      "分组倍率",
                      "Group ratio",
                      "معامل المجموعة",
                    )}
                    aria-describedby="group-ratio-help"
                    maxLength={32}
                    value={draft.multiplier}
                    onChange={(e) =>
                      setDraft({ ...draft, multiplier: e.target.value })
                    }
                  />
                  <small id="group-ratio-help">
                    {text(
                      "大于 0，不超过 100。",
                      "Greater than 0 and at most 100.",
                      "أكبر من 0 وحتى 100.",
                    )}
                  </small>
                </label>
                <label>
                  {text("分组类型", "Group type", "نوع المجموعة")}
                  <select
                    value={draft.visibility}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        visibility: e.target.value as "common" | "custom",
                      })
                    }
                  >
                    <option value="common">
                      {text("通用", "Common", "عام")}
                    </option>
                    <option value="custom">
                      {text(
                        "指定账号（自定义）",
                        "Selected accounts (custom)",
                        "حسابات محددة (مخصص)",
                      )}
                    </option>
                  </select>
                </label>
                {draft.visibility === "custom" &&
                  draft.original?.visibility === "custom" && (
                    <label className="cm-wide cm-check">
                      <input
                        type="checkbox"
                        checked={draft.replaceAccounts}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            replaceAccounts: e.target.checked,
                          })
                        }
                      />
                      {text(
                        "替换账号名单",
                        "Replace account list",
                        "استبدال قائمة الحسابات",
                      )}
                    </label>
                  )}
                {draft.visibility === "custom" &&
                  (draft.original?.visibility !== "custom" ||
                    draft.replaceAccounts) && (
                    <label className="cm-wide">
                      {text(
                        "服务器用户 ID",
                        "Server user IDs",
                        "معرّفات مستخدمي الخادم",
                      )}
                      <textarea
                        dir="ltr"
                        aria-label={text(
                          "服务器用户 ID",
                          "Server user IDs",
                          "معرّفات مستخدمي الخادم",
                        )}
                        maxLength={4096}
                        value={draft.accountText}
                        onChange={(e) =>
                          setDraft({ ...draft, accountText: e.target.value })
                        }
                        aria-describedby="group-account-help"
                      />
                      <small id="group-account-help">
                        {text(
                          "填写 1–100 个不同的正整数 ID，以空格、逗号或换行分隔。保存时验证账号存在；名单总长度不超过 1024 字符。",
                          "Enter 1–100 distinct positive integer IDs, separated by spaces, commas or newlines. The server verifies that accounts exist. The joined list must fit 1024 characters.",
                          "أدخل من 1 إلى 100 معرّف صحيح موجب ومختلف، وافصل بمسافات أو فواصل أو أسطر. يتحقق الخادم من وجود الحسابات. الحد الأقصى للقائمة الموصولة 1024 حرفًا.",
                        )}
                      </small>
                      {draft.accountText.trim() && !draftAccounts && (
                        <small role="alert">
                          {text(
                            "名单格式或数量无效，请使用真实服务器用户 ID。",
                            "Invalid list format or size. Use server user IDs.",
                            "تنسيق القائمة أو حجمها غير صالح. استخدم معرّفات مستخدمي الخادم.",
                          )}
                        </small>
                      )}
                    </label>
                  )}
                {draft.visibility === "custom" &&
                  draft.original?.visibility === "custom" &&
                  !draft.replaceAccounts && (
                    <div className="cm-wide sgm-legacy">
                      <strong>
                        {text(
                          "保留的定制元数据",
                          "Retained custom metadata",
                          "البيانات المخصصة المحفوظة",
                        )}
                      </strong>
                      <p
                        dir="ltr"
                        tabIndex={0}
                        role="region"
                        aria-label={text(
                          "保留的账号标识",
                          "Retained account identifiers",
                          "معرّفات الحسابات المحفوظة",
                        )}
                      >
                        {draft.original.account_ids.join(", ")}
                      </p>
                      <small>
                        {text(
                          "本次保留原账号名单。网关只接受名单中匹配的服务器用户 ID，仍需满足模型、渠道及额度限制。",
                          "This edit retains the stored account list. The gateway requires a matching server user ID, with model, channel and quota checks still applying.",
                          "يُحفظ كشف الحسابات السابق. تشترط البوابة معرّف مستخدم خادم مطابقًا، وتظل قيود النموذج والقناة والحصة سارية.",
                        )}
                      </small>
                    </div>
                  )}

                <label className="cm-wide">
                  {text("描述", "Description", "الوصف")}
                  <textarea
                    maxLength={512}
                    value={draft.description}
                    onChange={(e) =>
                      setDraft({ ...draft, description: e.target.value })
                    }
                  />
                </label>
                <label className="cm-wide cm-check">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(e) =>
                      setDraft({ ...draft, enabled: e.target.checked })
                    }
                  />
                  {text("启用", "Enabled", "مفعلة")}
                </label>
                <div className="cm-wide sgm-editor-tools">
                  {draft.original && (
                    <div className="sgm-editor-delete">
                      <Button
                        variant="ghost"
                        size="small"
                        disabled={pending || conflict || !versionWritable}
                        onClick={() => {
                          setDraft({ ...draft, remove: true });
                          setReview(true);
                        }}
                      >
                        {text("删除", "Delete", "حذف")}
                      </Button>
                    </div>
                  )}
                  {data?.status_visibility_guard &&
                    draft.visibility === "common" && (
                      <label className="cm-wide cm-check">
                        <input
                          type="checkbox"
                          checked={draft.statusPublic}
                          disabled={pending || conflict || !versionWritable}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              statusPublic: event.target.checked,
                            })
                          }
                        />
                        {text(
                          "在公开状态页展示匿名统计",
                          "Publish anonymous statistics on the public status page",
                          "عرض الإحصاءات المجهّلة في صفحة الحالة العامة",
                        )}
                      </label>
                    )}
                  <details className="sgm-editor-metadata">
                    <summary>
                      {text("更多设置", "More settings", "إعدادات أخرى")}
                    </summary>
                    <p>
                      <bdi>{draft.id || "—"}</bdi> ·{" "}
                      {text("元数据", "Metadata", "البيانات")}: v
                      {draft.original?.revision ?? 0} ·{" "}
                      {text("配置", "Configuration", "الإعدادات")}: v
                      {draft.optionVersion}
                    </p>
                    <p>
                      {text(
                        "通用面向所有账号；指定账号范围仍需通过密钥、模型、渠道和额度检查。",
                        "Common scope covers all accounts; selected accounts still require key, model, channel and quota checks.",
                        "يشمل النطاق العام كل الحسابات؛ وتظل الحسابات المحددة خاضعة لفحوص المفتاح والنموذج والقناة والحصة.",
                      )}
                    </p>
                    {draft.original && (
                      <>
                        <ServiceGroupRoutingControl
                          group={draft.id}
                          id={draft.original.id}
                          writable={versionWritable && !conflict && !pending}
                          policy={data?.overview?.[draft.id]?.routing_policy}
                        />
                        <dl className="sgm-editor-facts">
                          <div>
                            <dt>
                              {text(
                                "可用模型",
                                "Available models",
                                "النماذج المتاحة",
                              )}
                            </dt>
                            <dd>
                              {data?.overview?.[draft.id]?.available_models ??
                                "—"}
                            </dd>
                          </div>
                          <div>
                            <dt>
                              {text(
                                "绑定密钥",
                                "Bound keys",
                                "المفاتيح المرتبطة",
                              )}
                            </dt>
                            <dd>
                              {data?.overview?.[draft.id]?.bound_keys ?? "—"}
                            </dd>
                          </div>
                          <div>
                            <dt>
                              {text(
                                "计入服务状态",
                                "Included in service status",
                                "ضمن حالة الخدمة",
                              )}
                            </dt>
                            <dd>
                              {data?.overview?.[draft.id]
                                ? data.overview[draft.id].status_included
                                  ? text("计入", "Included", "مدرجة")
                                  : text("不计入", "Excluded", "غير مدرجة")
                                : "—"}
                            </dd>
                          </div>
                          <div>
                            <dt>
                              {text(
                                "公开目标",
                                "Published targets",
                                "الأهداف المنشورة",
                              )}
                            </dt>
                            <dd>
                              {(() => {
                                const targets = readServiceLevel(
                                  draft.original.sla,
                                )?.targets;
                                return targets ? (
                                  <bdi>
                                    {targets.success_rate_ppm !== null
                                      ? `≥${successPercent(targets.success_rate_ppm)}%`
                                      : "—"}{" "}
                                    ·{" "}
                                    {targets.p95_latency_ms !== null
                                      ? `≤${targets.p95_latency_ms} ms`
                                      : "—"}
                                  </bdi>
                                ) : (
                                  "—"
                                );
                              })()}
                            </dd>
                          </div>
                        </dl>
                      </>
                    )}
                  </details>
                </div>
              </div>
            )}
            {conflict && (
              <p role="alert">
                {text(
                  "分组或配置版本已变化，或读取暂不可用。请刷新后重新打开编辑。",
                  "The group or configuration version changed, or the read is unavailable. Refresh and reopen the editor.",
                  "تغيّرت المجموعة أو إصدار الإعدادات أو تعذرت القراءة. حدّث وأعد فتح المحرر.",
                )}
              </p>
            )}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </Modal>
      <ConfirmDialog
        open={discard}
        onOpenChange={setDiscard}
        onConfirm={finishClose}
        onAfterClose={() => {
          if (!draft) restoreOpener();
        }}
        title={text(
          "放弃未保存的分组修改？",
          "Discard unsaved group changes?",
          "تجاهل تغييرات المجموعة غير المحفوظة؟",
        )}
        description={text(
          "当前草稿尚未保存，关闭后将丢失本次修改。",
          "This draft is not saved. Closing discards these changes.",
          "لم تُحفظ المسودة. يؤدي الإغلاق إلى فقد التغييرات.",
        )}
        confirmLabel={text("放弃修改", "Discard changes", "تجاهل التغييرات")}
        cancelLabel={text("继续编辑", "Keep editing", "متابعة التحرير")}
      />
    </div>
  );
}
