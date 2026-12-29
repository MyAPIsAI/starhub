import { usePlazaFilters } from "../lib/api/plaza";
import "./native-key-form.css";
import { useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Drawer } from "../components/ui/overlay";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/primitives";
import { useTokenChoices, type TokenChoices } from "../lib/api/token-choices";
import {
  useCreateToken,
  useUpdateToken,
  readOwnedKeyReceipt,
  useTokenQuotaRegions,
  type Token,
} from "../lib/api/tokens";
import { useBackendKeys } from "../lib/api/key-adapter";
import { useSessionQueryIdentity } from "../lib/system-access";
import type { PreviewKey } from "../lib/product-preview";
import { isSmartModelId } from "../lib/smart-model";
import {
  keySpendingLimitValue,
  remainingNanoForLifetimeLimit,
  nanoForPeriodLimit,
} from "../lib/key-spending-limit";
import { copyText } from "./code-example";
import { useCopyOwner } from "../lib/use-copy-owner";
export function NativeKeyForm({
  item,
  onClose,
  onCreated,
  initialModel,
  initialGroup,
}: {
  item?: PreviewKey;
  onClose: () => void;
  onCreated?: (token: Token) => void;
  initialModel?: string;
  initialGroup?: string;
}) {
  const { i18n } = useTranslation(),
    navigate = useNavigate(),
    scope = useSessionQueryIdentity(),
    query = useTokenChoices(),
    quotaRegions = useTokenQuotaRegions(),
    create = useCreateToken(),
    update = useUpdateToken(),
    { keys } = useBackendKeys();
  const c = (zh: string, en: string, ar: string) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const [reviewedChoices, setReviewedChoices] = useState<
    TokenChoices | undefined
  >(query.data);
  if (!reviewedChoices && query.data && !query.isError)
    setReviewedChoices(query.data);
  const choices = query.isError ? undefined : reviewedChoices;
  const choicesChanged =
    !!choices && !!query.data && choices.revision !== query.data.revision;
  const [name, setName] = useState(item?.name ?? ""),
    [group, setGroup] = useState(item?.tier ?? initialGroup ?? ""),
    [models, setModels] = useState<string[] | null>(
      item ? (item.allowedModels ?? []) : null,
    ),
    [quota, setQuota] = useState(() => keySpendingLimitValue(item)),
    [period, setPeriod] = useState<"never" | "daily" | "monthly">(
      item?.quotaPeriod ?? "never",
    ),
    [region, setRegion] = useState(item?.quotaRegion ?? ""),
    [ips, setIps] = useState(item?.ipWhitelist?.join("\n") ?? ""),
    [error, setError] = useState(""),
    [modelSearch, setModelSearch] = useState(""),
    [submitted, setSubmitted] = useState(false),
    [operation, setOperation] = useState(""),
    [receipt, setReceipt] = useState(""),
    [created, setCreated] = useState<Token | null>(null),
    [busy, setBusy] = useState(false);
  const originalExpiry = item?.validUntil?.slice(0, 19) ?? "";
  const [expiry, setExpiry] = useState(originalExpiry);
  const [permanent, setPermanent] = useState(!originalExpiry);
  const [compareGroups, setCompareGroups] = useState(false);
  const expirySeconds = permanent ? -1 : Date.parse(expiry + "Z") / 1000;
  const expiryChanged = permanent
    ? !!originalExpiry
    : !originalExpiry ||
      expirySeconds !== Date.parse(originalExpiry + "Z") / 1000;
  const quotaPanel = useRef<HTMLDetailsElement>(null);
  const accessPanel = useRef<HTMLDetailsElement>(null);
  const pending = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const modelField = useRef<HTMLDetailsElement>(null);
  const nameId = item ? "edit-key-name" : "new-key-name";
  const invalidName = submitted && !name.trim();
  const copyOwner = useCopyOwner(created);
  const groups = [...new Set(choices?.choices.map((c) => c.group) ?? [])];
  const visibleGroups = usePlazaFilters();
  const groupLabel = (id: string) =>
    visibleGroups.isError
      ? id
      : visibleGroups.data?.groups?.find((g) => g.id === id)?.name || id;
  const effectiveGroup = groups.includes(group)
    ? group
    : !item
      ? (groups.find((g) =>
          choices?.choices.some(
            (c) => c.group === g && c.model === initialModel,
          ),
        ) ??
        groups[0] ??
        "")
      : group;
  const available = [
    ...new Set(
      choices?.choices
        .filter((c) => c.group === effectiveGroup)
        .map((c) => c.model) ?? [],
    ),
  ];
  const preservingAutoGroup =
    item?.tier === "auto" && effectiveGroup === "auto";
  const selected = preservingAutoGroup
    ? (item.allowedModels ?? [])
    : (models ?? available);
  const modelSummary =
    !preservingAutoGroup &&
    available.length > 0 &&
    selected.length === available.length &&
    available.every((model) => selected.includes(model))
      ? c(
          "保存时的全部模型",
          "All models available at save time",
          "جميع النماذج المتاحة عند الحفظ",
        )
      : c(
          `已选 ${selected.length} 个模型`,
          `${selected.length} models selected`,
          `تم اختيار ${selected.length} نموذجًا`,
        );
  const quotaSummary = quota
    ? `$${quota}${period === "daily" ? c(" / 日", " / day", " / يوم") : period === "monthly" ? c(" / 月", " / month", " / شهر") : ""}`
    : period === "never"
      ? c("不限额", "Unlimited", "بلا حد")
      : c("待设置周期额度", "Set a period limit", "حدد حد الفترة");
  const policyChanged =
    !item ||
    effectiveGroup !== item.tier ||
    (!preservingAutoGroup &&
      models !== null &&
      models.join(",") !== (item.allowedModels ?? []).join(","));
  const quotaChanged =
    !item ||
    quota !== keySpendingLimitValue(item) ||
    period !== (item.quotaPeriod ?? "never") ||
    region !== (item.quotaRegion ?? "");
  const reusable = initialModel
    ? keys.find(
        (k) =>
          k.active &&
          choices?.choices.some(
            (c) =>
              c.group === k.tier &&
              (isSmartModelId(initialModel)
                ? k.smartAccess === true
                : c.model === initialModel &&
                  (k.modelAccess === "all" ||
                    k.allowedModels?.includes(initialModel))),
          ),
      )
    : undefined;
  async function submit() {
    setSubmitted(true);
    if (
      pending.current ||
      operation ||
      !choices ||
      choicesChanged ||
      query.isFetching ||
      query.isError
    )
      return;
    if (!name.trim()) {
      setError("");
      nameInput.current?.scrollIntoView({ block: "center" });
      nameInput.current?.focus({ preventScroll: true });
      return;
    }
    if (
      policyChanged &&
      (!selected.length || selected.some((m) => !available.includes(m)))
    ) {
      setError("");
      if (modelField.current) modelField.current.open = true;
      modelField.current?.scrollIntoView({ block: "center" });
      modelField.current?.focus({ preventScroll: true });
      return;
    }
    if (quotaChanged && quotaPanel.current) quotaPanel.current.open = true;
    if (
      !permanent &&
      expiryChanged &&
      (!Number.isSafeInteger(expirySeconds) ||
        expirySeconds * 1000 <= Date.now())
    ) {
      if (accessPanel.current) accessPanel.current.open = true;
      setError(
        c(
          "请指定未来的到期时间（UTC）。",
          "Choose a future expiry time in UTC.",
          "اختر وقت انتهاء مستقبليًا بتوقيت UTC.",
        ),
      );
      return;
    }
    let remain: string | undefined;
    let periodLimit: string | undefined;
    if (
      quotaChanged &&
      period !== "never" &&
      (!quotaRegions.data || quotaRegions.isError || quota === "")
    ) {
      setError(
        c(
          "请选择可用的额度地区并填写周期上限。",
          "Choose an available quota region and enter a period limit.",
          "اختر منطقة حصة متاحة وأدخل حد الفترة.",
        ),
      );
      return;
    }
    if (quotaChanged && quota !== "") {
      try {
        if (period === "never")
          remain = remainingNanoForLifetimeLimit(quota, item);
        else periodLimit = nanoForPeriodLimit(quota, item);
      } catch (e) {
        const reason = e instanceof Error ? e.message : "invalid_amount";
        setError(
          reason === "below_used"
            ? c(
                "额度不能低于已消费及在途预扣金额。",
                "The limit cannot be below spending and pending reservations.",
                "لا يمكن أن يقل الحد عن الإنفاق والحجوزات المعلقة.",
              )
            : reason === "too_large"
              ? c(
                  "额度过大。",
                  "Spending limit is too large.",
                  "حد الإنفاق كبير جدًا.",
                )
              : c(
                  "请输入非负美元金额，最多九位小数。",
                  "Enter a nonnegative USD amount with at most nine decimals.",
                  "أدخل مبلغًا غير سالب بتسع منازل عشرية كحد أقصى.",
                ),
        );
        return;
      }
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const policy = {
        group: effectiveGroup,
        model_limits: selected.join(","),
      };
      const payload = {
        name: name.trim(),
        ...(expiryChanged ? { expired_time: expirySeconds } : {}),
        allow_ips: ips
          .split("\n")
          .map((x) => x.trim())
          .filter(Boolean)
          .join(","),
        ...(quotaChanged
          ? {
              quota_period: period,
              quota_region: period === "never" ? "" : region,
              unlimited_quota: period === "never" && quota === "",
            }
          : {}),
        ...(periodLimit === undefined
          ? {}
          : { period_quota_limit_nano: periodLimit }),
        ...(remain === undefined ? {} : { remain_quota_nano: remain }),
        choices_revision: choices.revision,
      };
      if (item) {
        await update.mutateAsync({
          ...payload,
          ...(policyChanged ? policy : {}),
          id: Number(item.id),
          expected_revision: item.managementRevision,
          expected_quota: item.quota,
        });
        onClose();
      } else {
        const token = await create.mutateAsync({ ...payload, ...policy });
        setCreated(token);
        onCreated?.(token);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      if (!(
        e instanceof Object &&
        "status" in e &&
        [400, 409].includes(Number(e.status))
      ))
        setOperation((e as { operationId?: string })?.operationId ?? "");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function checkReceipt() {
    if (!operation || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const result = await readOwnedKeyReceipt(operation, scope);
      setReceipt(
        c(
          `操作已确认，密钥 ID：${result.token_id}。请重新读取列表，验证当前密码后查看完整密钥。`,
          `Operation confirmed for key ${result.token_id}. Reload keys and verify your current password to view the full key.`,
          `تأكدت العملية للمفتاح ${result.token_id}. أعد تحميل المفاتيح وتحقق بكلمة مرورك الحالية لعرض المفتاح الكامل.`,
        ),
      );
    } catch {
      setReceipt(
        c(
          "未查到可确认的收据，不能据此判断写入失败。",
          "No confirmed receipt was found; this does not prove the write failed.",
          "لم يُعثر على إيصال مؤكد؛ لا يثبت ذلك فشل الكتابة.",
        ),
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Drawer
      className="native-key-editor"
      open
      onOpenChange={(open) => {
        if (!open && !pending.current) onClose();
      }}
      preventOutsideClose
      title={
        created
          ? c("密钥已创建", "Key created", "أُنشئ المفتاح")
          : item
            ? c("编辑密钥", "Edit key", "تعديل المفتاح")
            : c("创建访问密钥", "Create access key", "إنشاء مفتاح وصول")
      }
      description={c(
        "选择服务分组与授权范围，创建后获取对应模型的接入配置。",
        "Choose a service group and model permissions, then get connection settings after creation.",
        "اختر مجموعة الخدمة وأذونات النماذج، ثم احصل على إعدادات الاتصال بعد الإنشاء.",
      )}
      footer={
        <>
          {!created && (
            <div className="key-recap">
              <span>{groupLabel(effectiveGroup) || "—"}</span>
              <span>{modelSummary}</span>
              <span>{quotaSummary}</span>
            </div>
          )}
          {error && (
            <p role="alert" className="native-key-form-error">
              {error}
            </p>
          )}
          <Button disabled={busy} onClick={onClose}>
            {created
              ? c("关闭", "Close", "إغلاق")
              : c("取消", "Cancel", "إلغاء")}
          </Button>
          {!created && !receipt && (
            <Button
              variant="primary"
              disabled={
                busy ||
                !choices ||
                query.isError ||
                query.isFetching ||
                choicesChanged ||
                !!operation
              }
              onClick={() => void submit()}
            >
              {item
                ? c("保存", "Save", "حفظ")
                : c("创建密钥", "Create key", "إنشاء مفتاح")}
            </Button>
          )}
        </>
      }
    >
      {created ? (
        <div className="key-success">
          <div className="created-secret">
            <code dir="ltr">{created.key}</code>
            <Button
              onClick={() =>
                void copyText(
                  created.key,
                  c("已复制", "Copied", "نُسخ"),
                  c("复制失败", "Copy failed", "فشل النسخ"),
                  { owner: copyOwner, expiresAt: Date.now() + 300_000 },
                )
              }
            >
              {c("复制", "Copy", "نسخ")}
            </Button>
          </div>
          <p>
            {c(
              "请妥善保存。关闭后可在已登录账号的密钥列表再次查看完整密钥。",
              "Store this key securely. After closing, view it again from the key list while signed in.",
              "احفظ المفتاح بأمان. بعد الإغلاق يمكنك عرضه مجددًا من قائمة المفاتيح أثناء تسجيل الدخول.",
            )}
          </p>
        </div>
      ) : (
        <div className="native-key-form-content">
          {choicesChanged && (
            <div role="alert">
              <p>
                {c(
                  "服务器分组或模型选项已变化，提交已暂停。确认使用最新选项后，仅保留当前分组中仍可用的已选模型，不自动授权新增模型。请重新检查分组与模型后提交。",
                  "Server groups or model choices changed. Submission is paused. Confirm the latest choices to retain only selected models still available in this group; new models are not added. Review the group and models before submitting.",
                  "تغيرت مجموعات الخادم أو النماذج، وأُوقف الإرسال. أكد الخيارات الأحدث للاحتفاظ بالنماذج المحددة والمتاحة في المجموعة فقط، دون إضافة نماذج جديدة. راجع المجموعة والنماذج قبل الإرسال.",
                )}
              </p>
              <Button
                disabled={busy || query.isFetching || !!operation}
                onClick={() => {
                  if (!query.data || query.isError || pending.current) return;
                  const latest = query.data;
                  setModels(
                    selected.filter((model) =>
                      latest.choices.some(
                        (choice) =>
                          choice.group === effectiveGroup &&
                          choice.model === model,
                      ),
                    ),
                  );
                  setGroup(effectiveGroup);
                  setReviewedChoices(latest);
                  setError("");
                  setSubmitted(false);
                }}
              >
                {c(
                  "确认使用最新分组与模型选项",
                  "Confirm latest group and model choices",
                  "تأكيد أحدث خيارات المجموعة والنماذج",
                )}
              </Button>
            </div>
          )}
          {initialModel && (
            <p>
              {c("接入示例模型：", "Example model: ", "نموذج المثال: ")}
              <code>{initialModel}</code>
            </p>
          )}
          {reusable && (
            <div className="key-reuse">
              <p>{reusable.name}</p>
              <Button
                onClick={() => {
                  onClose();
                  navigate(
                    `/console/connect?key=${reusable.id}&model=${encodeURIComponent(initialModel!)}`,
                  );
                }}
              >
                {c(
                  "复用已有密钥",
                  "Reuse existing key",
                  "إعادة استخدام المفتاح",
                )}
              </Button>
            </div>
          )}
          <form
            id={item ? "edit-key-form" : "new-key-form"}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <fieldset disabled={busy || !!operation}>
              <section className="native-key-section native-key-name">
                <h3>
                  <span className="native-key-step">1</span>
                  {c("名称", "Name", "الاسم")}
                </h3>
                <div className="native-key-name-field">
                  <label htmlFor={nameId}>
                    {c("密钥名称", "Key name", "اسم المفتاح")}
                  </label>
                  <Input
                    id={nameId}
                    ref={nameInput}
                    aria-required="true"
                    aria-invalid={invalidName}
                    aria-describedby={
                      invalidName ? `${nameId}-error` : undefined
                    }
                    placeholder={c("密钥名称", "Key name", "اسم المفتاح")}
                    value={name}
                    maxLength={64}
                    onChange={(e) => setName(e.target.value)}
                  />
                  {invalidName && (
                    <p
                      id={`${nameId}-error`}
                      role="alert"
                      className="native-key-field-error"
                    >
                      {c(
                        "请输入密钥名称。",
                        "Enter a key name.",
                        "أدخل اسم المفتاح.",
                      )}
                    </p>
                  )}
                </div>
              </section>
              <section className="native-key-section native-key-group">
                <h3>
                  <span className="native-key-step">2</span>
                  {c("服务分组", "Service group", "مجموعة الخدمة")}
                </h3>
                <label>
                  <span className="native-key-sr-only">
                    {c("服务分组", "Service group", "مجموعة الخدمة")}
                  </span>
                  <select
                    id="native-key-group"
                    className="select-trigger"
                    value={effectiveGroup}
                    onChange={(e) => {
                      setGroup(e.target.value);
                      setModelSearch("");
                      setModels(
                        item
                          ? (item.allowedModels ?? []).filter((model) =>
                              choices?.choices.some(
                                (choice) =>
                                  choice.group === e.target.value &&
                                  choice.model === model,
                              ),
                            )
                          : null,
                      );
                    }}
                  >
                    {!groups.includes(effectiveGroup) && (
                      <option value={effectiveGroup}>
                        {groupLabel(effectiveGroup) || "—"}
                      </option>
                    )}
                    {groups.map((g) => (
                      <option key={g} value={g}>
                        {groupLabel(g)}
                        {choices?.groups?.find((entry) => entry.group === g)
                          ? ` · ${choices.groups.find((entry) => entry.group === g)!.ratio}×`
                          : ""}
                      </option>
                    ))}
                    {choices?.groups
                      ?.filter((entry) => entry.state !== "available")
                      .map((entry) => (
                        <option key={entry.group} value={entry.group} disabled>
                          {groupLabel(entry.group)} · {entry.ratio}× ·{" "}
                          {c("暂不可用", "Unavailable", "غير متاح")}
                        </option>
                      ))}
                  </select>
                </label>
                <div className="native-key-group-meta">
                  <span>
                    {c(
                      `${available.length} 个可用模型`,
                      `${available.length} available models`,
                      `${available.length} نماذج متاحة`,
                    )}
                  </span>
                  {groups.length > 0 && (
                    <Button
                      variant="ghost"
                      size="small"
                      aria-expanded={compareGroups}
                      aria-controls="native-key-group-comparison"
                      onClick={() => setCompareGroups(!compareGroups)}
                    >
                      {c("查看分组对比", "Compare groups", "مقارنة المجموعات")}
                    </Button>
                  )}
                </div>
                <details className="native-key-available-models">
                  <summary>
                    {c(
                      `${available.length} 个可用模型`,
                      `${available.length} available models`,
                      `${available.length} نماذج متاحة`,
                    )}
                  </summary>
                  <ul>
                    {available.map((model) => (
                      <li key={model}>
                        <bdi>{model}</bdi>
                      </li>
                    ))}
                  </ul>
                </details>
                {groups.length > 0 && (
                  <div
                    className="native-key-group-comparison"
                    id="native-key-group-comparison"
                    hidden={!compareGroups}
                  >
                    {groups.map((id) => {
                      const names = [
                        ...new Set(
                          choices?.choices
                            .filter((x) => x.group === id)
                            .map((x) => x.model),
                        ),
                      ];
                      const rate = choices?.groups?.find(
                        (x) => x.group === id,
                      )?.ratio;
                      return (
                        <details
                          key={id}
                          style={{
                            paddingBlock: 10,
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          <summary>
                            <bdi>{groupLabel(id)}</bdi> ·{" "}
                            {rate == null ? "—" : rate + "×"} ·{" "}
                            {c(
                              "可用模型",
                              "Available models",
                              "النماذج المتاحة",
                            )}{" "}
                            ({names.length})
                          </summary>
                          <p dir="ltr" style={{ overflowWrap: "anywhere" }}>
                            {names.join(" · ")}
                          </p>
                        </details>
                      );
                    })}
                  </div>
                )}
                {!!choices?.groups?.some(
                  (entry) => entry.state !== "available",
                ) && (
                  <details>
                    <summary>
                      {c(
                        "为什么有些分组不可选？",
                        "Why are some groups unavailable?",
                        "لماذا بعض المجموعات غير متاحة؟",
                      )}
                    </summary>
                    <ul>
                      {choices.groups
                        .filter((entry) => entry.state !== "available")
                        .map((entry) => (
                          <li key={entry.group}>
                            <bdi>{groupLabel(entry.group)}</bdi>：
                            {entry.state === "not_authorized"
                              ? c(
                                  "当前账号未获此专用分组授权，请管理员添加账号 ID。",
                                  "Your account is not assigned to this private group. Ask an administrator to add your user ID.",
                                  "الحساب غير مخول لهذه المجموعة الخاصة. اطلب من المسؤول إضافة معرّفك.",
                                )
                              : entry.state === "disabled"
                                ? c(
                                    "分组已停用。",
                                    "Group is disabled.",
                                    "المجموعة معطلة.",
                                  )
                                : entry.state === "no_ratio"
                                  ? c(
                                      "尚未配置分组倍率。",
                                      "Group multiplier is not configured.",
                                      "لم يُضبط معامل المجموعة.",
                                    )
                                  : c(
                                      "此分组没有启用的渠道模型，请先配置渠道或发布资源。",
                                      "No enabled channel models in this group. Configure a channel or publish resources first.",
                                      "لا توجد نماذج قنوات مفعلة. اضبط قناة أو انشر الموارد أولاً.",
                                    )}
                          </li>
                        ))}
                    </ul>
                  </details>
                )}
              </section>
              <details
                className="native-key-section native-key-models"
                ref={modelField}
                tabIndex={-1}
                aria-describedby="native-model-help"
              >
                <summary>
                  <span className="native-key-section-heading">
                    <span className="native-key-step">3</span>
                    {c("模型权限", "Model permissions", "صلاحيات النماذج")}
                  </span>
                  <span className="native-key-expand">
                    <span className="native-key-expand-open">
                      {c("展开", "Expand", "توسيع")}
                    </span>
                    <span className="native-key-expand-close">
                      {c("收起", "Collapse", "طي")}
                    </span>
                    <ChevronDown size={14} />
                  </span>
                  <span className="native-key-collapsed-summary">
                    {modelSummary}
                  </span>
                </summary>
                <p>
                  {c(
                    "明确授权的模型",
                    "Explicitly allowed models",
                    "النماذج المسموحة صراحةً",
                  )}
                </p>
                <p id="native-model-help">
                  {c(
                    `已选 ${selected.length} 个。全选仅授权当前模型，不自动授权未来新增模型。`,
                    `${selected.length} selected. Select all authorizes current models only, not future additions.`,
                    `تم اختيار ${selected.length}. اختيار الكل يسمح بالنماذج الحالية فقط، دون الإضافات المستقبلية.`,
                  )}
                </p>
                {!preservingAutoGroup && (
                  <>
                    <Input
                      aria-label={c(
                        "搜索授权模型",
                        "Search authorized models",
                        "البحث في النماذج المسموحة",
                      )}
                      placeholder={c(
                        "搜索模型名称",
                        "Search model name",
                        "ابحث عن اسم النموذج",
                      )}
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                    />
                    <div className="cm-actions">
                      <Button
                        size="small"
                        onClick={() => setModels([...available])}
                      >
                        {c(
                          "选择当前全部模型",
                          "Select all current models",
                          "اختيار كل النماذج الحالية",
                        )}
                      </Button>
                      <Button size="small" onClick={() => setModels([])}>
                        {c("清空选择", "Clear selection", "مسح الاختيار")}
                      </Button>
                    </div>
                  </>
                )}
                {submitted &&
                  policyChanged &&
                  (!selected.length ||
                    selected.some((m) => !available.includes(m))) && (
                    <p role="alert" style={{ color: "var(--danger, #b42318)" }}>
                      {c(
                        "请至少选择一个当前分组可用的模型。",
                        "Select at least one available model in this group.",
                        "اختر نموذجًا متاحًا واحدًا على الأقل في هذه المجموعة.",
                      )}
                    </p>
                  )}
                {preservingAutoGroup && (
                  <p role="status">
                    {c(
                      "保留现有自动分组及模型授权。可直接修改名称、额度和 IP 限制；选择具体分组才会更改路由授权。",
                      "Existing automatic groups and model permissions are preserved. Edit the name, limit or IP restrictions directly; selecting a specific group changes routing permissions.",
                      "تُحفظ المجموعات التلقائية وأذونات النماذج الحالية. يمكنك تعديل الاسم أو الحد أو قيود IP؛ اختيار مجموعة محددة يغيّر أذونات التوجيه.",
                    )}
                  </p>
                )}
                {(preservingAutoGroup ? (item.allowedModels ?? []) : available)
                  .filter((m) =>
                    m.toLowerCase().includes(modelSearch.trim().toLowerCase()),
                  )
                  .map((m) => (
                    <label
                      key={m}
                      style={{
                        display: "flex",
                        gap: ".5rem",
                        overflowWrap: "anywhere",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={selected.includes(m)}
                        disabled={preservingAutoGroup}
                        onChange={(e) =>
                          setModels(
                            e.target.checked
                              ? [...selected, m]
                              : selected.filter((x) => x !== m),
                          )
                        }
                      />
                      <span>{m}</span>
                    </label>
                  ))}
              </details>
              <details
                className="native-key-section native-key-models"
                ref={quotaPanel}
              >
                <summary>
                  <span className="native-key-section-heading">
                    <span className="native-key-step">4</span>
                    {c("额度", "Spending limit", "حد الإنفاق")}
                  </span>
                  <span className="native-key-expand">
                    <span className="native-key-expand-open">
                      {c("展开", "Expand", "توسيع")}
                    </span>
                    <span className="native-key-expand-close">
                      {c("收起", "Collapse", "طي")}
                    </span>
                    <ChevronDown size={14} />
                  </span>
                  <span className="native-key-collapsed-summary">
                    {quotaSummary}
                  </span>
                </summary>
                <label>
                  {period === "never"
                    ? c(
                        "消费额度（美元，留空不限额）",
                        "Spending limit (USD, empty for unlimited)",
                        "حد الإنفاق بالدولار، فارغ بلا حد",
                      )
                    : c(
                        "周期额度（美元，必填）",
                        "Period limit (USD, required)",
                        "حد الفترة بالدولار، مطلوب",
                      )}
                  <Input
                    id="new-key-quota"
                    inputMode="decimal"
                    value={quota}
                    onChange={(e) => setQuota(e.target.value)}
                  />
                </label>
                <label>
                  {c("额度周期", "Quota period", "فترة الحصة")}
                  <select
                    id="native-key-period"
                    className="select-trigger"
                    value={period}
                    onChange={(e) => setPeriod(e.target.value as typeof period)}
                  >
                    <option value="never">
                      {c(
                        "累计，不重置",
                        "Lifetime, no reset",
                        "تراكمي دون إعادة",
                      )}
                    </option>
                    <option value="daily">
                      {c("每日重置", "Resets daily", "إعادة يومية")}
                    </option>
                    <option value="monthly">
                      {c("每月重置", "Resets monthly", "إعادة شهرية")}
                    </option>
                  </select>
                </label>
                {period !== "never" && (
                  <label>
                    {c(
                      "额度地区与时区",
                      "Quota region and timezone",
                      "منطقة الحصة والمنطقة الزمنية",
                    )}
                    <select
                      id="native-key-quota-region"
                      className="select-trigger"
                      value={region}
                      onChange={(e) => setRegion(e.target.value)}
                    >
                      {quotaRegions.data?.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.name} · {option.timezone}
                        </option>
                      ))}
                      {item &&
                        region &&
                        !quotaRegions.data?.some(
                          (option) => option.id === region,
                        ) && (
                          <option value={region}>
                            {region} · {item.quotaTimezone}
                          </option>
                        )}
                    </select>
                  </label>
                )}
                <p>
                  {period === "never"
                    ? c(
                        "额度为累计上限，不会按日或按月重置。",
                        "The spending limit is lifetime; it does not reset daily or monthly.",
                        "حد الإنفاق تراكمي ولا يُعاد يوميًا أو شهريًا.",
                      )
                    : c(
                        "周期上限按所选地区的零点重置，累计消费保留。更改周期或地区前需等待在途请求结算。",
                        "The limit resets at midnight in the selected region. Lifetime spending is retained. Pending requests must settle before changing the period or region.",
                        "يُعاد الحد عند منتصف الليل في المنطقة المحددة مع الاحتفاظ بإجمالي الإنفاق. يجب تسوية الطلبات المعلقة قبل تغيير الفترة أو المنطقة.",
                      )}
                </p>
              </details>
              <section className="native-key-section native-key-holder">
                <h3>
                  <span className="native-key-step">5</span>
                  {c(
                    "持钥人查询权限",
                    "Key holder query permissions",
                    "أذونات استعلام حامل المفتاح",
                  )}
                </h3>
                <div className="native-key-holder-row">
                  <span>
                    {c(
                      "允许查询此密钥的用量和近期消费",
                      "Query this key’s usage and recent spend",
                      "الاستعلام عن استخدام المفتاح وإنفاقه الأخير",
                    )}
                  </span>
                  <span className="native-key-unsupported">
                    {c("未提供", "Unavailable", "غير متاح")}
                  </span>
                </div>
                <div className="native-key-holder-row">
                  <span>
                    {c(
                      "同时允许查看整个账户的余额",
                      "Also view the account balance",
                      "عرض رصيد الحساب أيضًا",
                    )}
                  </span>
                  <span className="native-key-unsupported">
                    {c("未提供", "Unavailable", "غير متاح")}
                  </span>
                </div>
                <p>
                  {c(
                    "当前服务未提供独立权限配置，现有查询权限保持不变。",
                    "Separate permission settings are not available on this service. Existing query permissions are unchanged.",
                    "لا توفر الخدمة إعدادات منفصلة لهذه الأذونات. تظل أذونات الاستعلام الحالية دون تغيير.",
                  )}
                </p>
              </section>
              <details
                className="native-key-section native-key-models native-key-access"
                ref={accessPanel}
              >
                <summary>
                  {c("访问控制", "Access controls", "ضوابط الوصول")}
                  <ChevronDown size={14} />
                </summary>
                <label>
                  {c("有效期", "Validity", "الصلاحية")}
                  <select
                    className="select-trigger"
                    value={permanent ? "never" : "until"}
                    onChange={(e) => setPermanent(e.target.value === "never")}
                  >
                    <option value="never">
                      {c("永久有效", "No expiry", "بلا انتهاء")}
                    </option>
                    <option value="until">
                      {c("指定到期日", "Expires at", "ينتهي في")}
                    </option>
                  </select>
                </label>
                {!permanent && (
                  <label>
                    {c(
                      "到期时间（UTC，精确到秒）",
                      "Expiry (UTC, seconds)",
                      "وقت الانتهاء (UTC بالثواني)",
                    )}
                    <Input
                      type="datetime-local"
                      required
                      step={1}
                      value={expiry}
                      onChange={(e) => setExpiry(e.target.value)}
                    />
                  </label>
                )}
                <label className="native-key-full">
                  {c(
                    "允许的 IP 地址（每行一个，留空不限）",
                    "Allowed IP addresses (one per line, empty for unrestricted)",
                    "عناوين IP المسموحة، عنوان لكل سطر، فارغ دون قيد",
                  )}
                  <textarea
                    className="input"
                    value={ips}
                    onChange={(e) => setIps(e.target.value)}
                  />
                </label>
              </details>
            </fieldset>
          </form>
          {!choices && (
            <p role="alert">
              {c(
                "尚未确认服务器密钥选项，请重新读取。",
                "Server key choices are unconfirmed. Reload to retry.",
                "خيارات مفاتيح الخادم غير مؤكدة. أعد التحميل.",
              )}
            </p>
          )}
          {operation && (
            <>
              <p>
                {c(
                  "结果未确认，请核对收据；不要重复提交。",
                  "The result is unconfirmed. Check the receipt before another action.",
                  "النتيجة غير مؤكدة. تحقق من الإيصال قبل إجراء آخر.",
                )}
              </p>
              <Button disabled={busy} onClick={() => void checkReceipt()}>
                {c(
                  "查询操作收据",
                  "Check operation receipt",
                  "التحقق من إيصال العملية",
                )}
              </Button>
            </>
          )}
          {receipt && <p role="status">{receipt}</p>}
          <details className="native-key-reload">
            <summary>
              {c(
                "密钥选项读取与刷新",
                "Key choices and refresh",
                "خيارات المفتاح والتحديث",
              )}
            </summary>
            <Button
              disabled={busy || query.isFetching || !!operation}
              onClick={() => void query.refetch()}
            >
              {c(
                "重新读取密钥选项",
                "Reload key choices",
                "إعادة تحميل خيارات المفاتيح",
              )}
            </Button>
          </details>
        </div>
      )}
    </Drawer>
  );
}
