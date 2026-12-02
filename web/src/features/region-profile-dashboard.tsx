import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { History, Info, Pencil, RefreshCw } from "lucide-react";
import { Button } from "../components/ui/button";
import { ConfirmDialog } from "../components/ui/overlay";
import { Switch } from "../components/ui/primitives";
import { ResourceRegions } from "./resource-regions";
import { useSettingsText } from "./settings-text";
import {
  useRegionProfileOverview,
  useSaveRegionFeatures,
} from "../lib/api/region-profile";
import {
  featureChanges,
  parseRegionFlags,
  regionFeatureKeys,
  type RegionFeatureKey,
} from "../lib/region-profile";
import {
  ROLE_ROOT,
  isAdmin,
  useSessionQueryIdentity,
  useSystemAccess,
} from "../lib/system-access";
import { readServiceGroupCatalog } from "../lib/service-group-config";
import { apiGet, ApiError } from "../lib/api/http";
import "./region-profile-dashboard.css";
import { useRegionRuntime } from "../lib/region-runtime";
import { RegionRuntimeControl } from "./region-runtime-control";

type Draft = {
  id: string;
  revision: number;
  original: Record<string, boolean>;
  flags: Record<string, boolean>;
};
const list = (value: string) =>
  value
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
const date = (value: number) => {
  const date = new Date(value * 1000);
  return value > 0 && Number.isFinite(date.getTime())
    ? date.toISOString().replace("T", " ").slice(0, 19) + " UTC"
    : "—";
};
export function RegionProfileDashboard() {
  const identity = useSessionQueryIdentity();
  return <RegionProfileView key={JSON.stringify(identity)} />;
}
function RegionProfileView() {
  const runtime = useRegionRuntime((s) => s.policy);
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity(),
    role = useSystemAccess((s) => s.role),
    account = useSystemAccess((s) => s.session.accountId);
  const query = useRegionProfileOverview(),
    save = useSaveRegionFeatures();
  const groups = useQuery({
    queryKey: ["region-profile-groups", ...identity],
    enabled: isAdmin(role) && account !== null,
    retry: false,
    queryFn: async ({ signal }) =>
      readServiceGroupCatalog(
        await apiGet<unknown>("/api/service-group/configuration", signal),
      ),
  });
  const [draft, setDraft] = useState<Draft | null>(null),
    [confirm, setConfirm] = useState(false),
    [discard, setDiscard] = useState(false),
    [notice, setNotice] = useState(""),
    [inventoryVisited, setInventoryVisited] = useState(false);
  const busy = useRef(false);
  if (!isAdmin(role)) return null;
  const data = query.error ? undefined : query.data,
    profile = data?.profile;
  const groupData = groups.error ? undefined : groups.data;
  const flags = profile ? parseRegionFlags(profile.feature_flags) : {};
  const changes = draft ? featureChanges(draft.original, draft.flags) : {};
  const writable =
    role === ROLE_ROOT &&
    data?.persisted &&
    data.policy_available &&
    profile?.enabled;
  const conflict = Boolean(
    draft &&
    data &&
    (draft.id !== data.active_id || draft.revision !== profile?.revision),
  );
  const names: Record<RegionFeatureKey, string> = {
    registration: text("账号注册", "Account registration", "تسجيل الحساب"),
    password_login: text(
      "密码登录",
      "Password login",
      "تسجيل الدخول بكلمة مرور",
    ),
    sms: text("短信验证", "SMS verification", "التحقق بالرسائل القصيرة"),
    email: text("邮件验证", "Email verification", "التحقق بالبريد الإلكتروني"),
    payments: text("支付入口", "Payments", "المدفوعات"),
    relay: text("网关调用", "Gateway requests", "طلبات البوابة"),
    smart_routing: text(
      "智能路由入口（myapis-auto）",
      "Smart routing (myapis-auto)",
      "التوجيه الذكي (myapis-auto)",
    ),
  };
  const begin = () => {
    if (!writable || !profile || !data) return;
    save.reset();
    setNotice("");
    setDraft({
      id: data.active_id,
      revision: profile.revision,
      original: { ...flags },
      flags: { ...flags },
    });
  };
  const cancel = () => {
    if (save.isPending || busy.current) return;
    if (Object.keys(changes).length) setDiscard(true);
    else {
      setDraft(null);
      save.reset();
    }
  };
  const groupIDs = [
    ...new Set([
      ...(groupData?.groups.map((group) => group.group_id) ?? []),
      ...Object.keys(groupData?.group_ratios ?? {}),
    ]),
  ];
  const rows = (entries: [string, React.ReactNode][]) => (
    <dl className="rpd-rows">
      {entries.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div className="region-profile-dashboard">
      <div className="rpd-context">
        <span>
          {text(
            "系统 · 部署地区",
            "System · Deployment region",
            "النظام · منطقة النشر",
          )}
        </span>
        <span>
          {text(
            "管理员会话 · 真实配置",
            "Administrator session · Live configuration",
            "جلسة مسؤول · إعدادات فعلية",
          )}
        </span>
      </div>
      <small className="rpd-scope">
        {text(
          "管理范围：服务器当前选定的地区档案",
          "Scope: deployment-selected region profile",
          "النطاق: ملف المنطقة المحدد للنشر",
        )}
      </small>
      <header className="rpd-heading">
        <div>
          <h1>{text("地区档案", "Region profile", "ملف المنطقة")}</h1>
          <p>
            {text(
              "查看当前地区的实际配置；超级管理员可修改已接入服务端的功能开关，保存后生成新修订。",
              "View the current region configuration. Root administrators can revise features enforced by the server.",
              "عرض إعدادات المنطقة الحالية. يمكن للمسؤول الأعلى تعديل الميزات التي يطبقها الخادم.",
            )}
          </p>
        </div>
        <div className="rpd-actions">
          <Button
            variant="ghost"
            disabled={query.isFetching || save.isPending}
            onClick={() => {
              void query.refetch();
              void groups.refetch();
            }}
          >
            <RefreshCw size={14} />
            {text("刷新", "Refresh", "تحديث")}
          </Button>
          {draft ? (
            <>
              <Button disabled={save.isPending} onClick={cancel}>
                {text("取消", "Cancel", "إلغاء")}
              </Button>
              <Button
                variant="primary"
                loading={save.isPending}
                disabled={
                  !Object.keys(changes).length || conflict || !data || !writable
                }
                onClick={() => setConfirm(true)}
              >
                {text("保存为新版本", "Save new revision", "حفظ مراجعة جديدة")}
              </Button>
            </>
          ) : (
            <Button variant="secondary" disabled={!writable} onClick={begin}>
              <Pencil size={14} />
              {role === ROLE_ROOT
                ? text("编辑功能开关", "Edit feature flags", "تعديل الميزات")
                : text("只读", "Read only", "للقراءة فقط")}
            </Button>
          )}
        </div>
      </header>
      <div className="rpd-callout">
        <Info size={15} aria-hidden="true" />
        <p>
          {text(
            "这里展示部署策略，功能开关会影响真实服务端准入；资源区域标签与部署地区分别管理，修改标签不会切换部署。",
            "These are deployment policies and affect server admission. Inventory region labels are managed separately and cannot switch the deployment.",
            "هذه سياسات نشر تؤثر على قبول الطلبات في الخادم. تُدار تسميات مناطق الموارد بشكل منفصل ولا تبدل النشر.",
          )}
        </p>
      </div>
      {query.isPending && (
        <p role="status">
          {text(
            "正在读取地区档案…",
            "Loading region profile…",
            "جارٍ تحميل ملف المنطقة…",
          )}
        </p>
      )}
      {query.error && (
        <p role="alert">
          {text(
            "地区档案读取失败，请刷新重试。",
            "Region profile unavailable. Refresh to retry.",
            "تعذرت قراءة ملف المنطقة. حدّث لإعادة المحاولة.",
          )}
        </p>
      )}
      {data && !data.policy_available && (
        <p role="alert">
          {text(
            "当前所选地区策略不可用；显示已保存配置，不能据此判断功能已启用。",
            "The selected region policy is unavailable. Saved configuration does not confirm active features.",
            "سياسة المنطقة المحددة غير متاحة. لا تثبت الإعدادات المحفوظة أن الميزات فعالة.",
          )}
        </p>
      )}
      {notice && (
        <p className="rpd-notice" role="status">
          {notice}
        </p>
      )}
      {conflict && (
        <p role="alert">
          {text(
            "地区修订已变化，草稿已保留。请取消后重新读取再编辑。",
            "The region revision changed; your draft is preserved. Cancel and reopen after refreshing.",
            "تغيرت مراجعة المنطقة؛ تم الاحتفاظ بالمسودة. ألغِ التعديل وأعد فتحه بعد التحديث.",
          )}
        </p>
      )}
      {save.error && (
        <p role="alert">
          {save.error instanceof ApiError && save.error.status === 409
            ? text(
                "保存发生版本冲突，草稿仍保留。请刷新核对。",
                "Revision conflict; your draft is preserved. Refresh to check.",
                "تعارض في المراجعة؛ المسودة محفوظة. حدّث للتحقق.",
              )
            : text(
                "无法确认保存结果，草稿已保留。请先刷新核对版本与开关。",
                "Save result unconfirmed; your draft is preserved. Refresh to verify the revision and flags.",
                "تعذر تأكيد الحفظ؛ المسودة محفوظة. حدّث للتحقق من المراجعة والميزات.",
              )}
        </p>
      )}
      {profile && data && (
        <div className="rpd-layout">
          <div className="rpd-main">
            <section className="rpd-card">
              <header>
                <h2>
                  {text("基本信息", "Basic information", "المعلومات الأساسية")}
                </h2>
                <span className="rpd-badge">
                  v{profile.revision} ·{" "}
                  {data.persisted
                    ? text("当前", "Current", "الحالي")
                    : text(
                        "兼容默认",
                        "Legacy defaults",
                        "الإعدادات الافتراضية",
                      )}
                </span>
              </header>
              {rows([
                [
                  text("地区标识", "Region ID", "معرف المنطقة"),
                  <bdi>
                    {data.active_id}
                    {profile.name ? ` · ${profile.name}` : ""}
                  </bdi>,
                ],
                [
                  text("品牌名 / 域名", "Brand / domain", "العلامة / النطاق"),
                  runtime && runtime.profile_id === data.active_id ? (
                    <span>
                      {runtime.brand_name} / {runtime.canonical_origin || "—"}
                    </span>
                  ) : (
                    "—"
                  ),
                ],
                [
                  text(
                    "默认 / 可选语言",
                    "Default / available languages",
                    "اللغة الافتراضية / المتاحة",
                  ),
                  <bdi>
                    {profile.default_language} ·{" "}
                    {list(profile.supported_languages).join(" / ")}
                  </bdi>,
                ],
                [
                  text("时区", "Timezone", "المنطقة الزمنية"),
                  <bdi>{profile.timezone}</bdi>,
                ],
                [
                  text(
                    "展示 / 账务币种",
                    "Display / accounting currency",
                    "عملة العرض / المحاسبة",
                  ),
                  <bdi>
                    {profile.currency} / {data.accounting_currency}
                  </bdi>,
                ],
                [
                  text("服务分组", "Service groups", "مجموعات الخدمة"),
                  groups.error
                    ? text(
                        "分组读取失败",
                        "Groups unavailable",
                        "المجموعات غير متاحة",
                      )
                    : groupIDs
                        .map(
                          (id) =>
                            groupData?.groups.find(
                              (group) => group.group_id === id,
                            )?.name ?? id,
                        )
                        .join(" / ") ||
                      text("未配置", "Not configured", "غير مضبوط"),
                ],
              ])}
              <RegionRuntimeControl writable={Boolean(writable)} />
              <p className="rpd-caption">
                {text(
                  "分组为平台当前配置，不代表地区专属绑定；时区不改写已有账务周期。",
                  "Groups reflect platform configuration, not region-specific bindings; saved accounting periods keep their timezone.",
                  "المجموعات من إعدادات المنصة وليست ارتباطات خاصة بالمنطقة؛ تحتفظ الفترات المحاسبية بمنطقتها الزمنية.",
                )}
              </p>
            </section>
            <section className="rpd-card">
              <h2>
                {text("可售厂商", "Allowed vendors", "المزودون المسموحون")}
              </h2>
              <p className="rpd-caption">
                {text(
                  "地区白名单仅为准入条件；模型还须满足可用资源、分组和密钥授权。",
                  "Region allowlists are admission conditions; models also require available routes, groups and key authorization.",
                  "قوائم المنطقة شرط قبول؛ وتتطلب النماذج مسارات متاحة ومجموعات وتصريح المفتاح.",
                )}
              </p>
              <div className="rpd-vendors">
                {profile.allowed_vendors ? (
                  list(profile.allowed_vendors).map((vendor) => (
                    <span key={vendor}>
                      <bdi>{vendor}</bdi>
                    </span>
                  ))
                ) : (
                  <span>
                    {text(
                      "厂商未限制",
                      "Vendors unrestricted",
                      "لا قيود على المزودين",
                    )}
                  </span>
                )}
              </div>
              {profile.allowed_models && (
                <p className="rpd-caption">
                  {text("模型限制", "Allowed models", "النماذج المسموحة")}:{" "}
                  <bdi>{list(profile.allowed_models).join(" / ")}</bdi>
                </p>
              )}
            </section>
            <section className="rpd-card">
              <h2>
                {text(
                  "登录、支付与法律",
                  "Authentication, payments and legal",
                  "الدخول والمدفوعات والقانون",
                )}
              </h2>
              {rows([
                [
                  text(
                    "密码登录策略",
                    "Password login policy",
                    "سياسة الدخول بكلمة مرور",
                  ),
                  data.password_login_allowed
                    ? text(
                        "地区策略允许",
                        "Allowed by region policy",
                        "تسمح سياسة المنطقة",
                      )
                    : text(
                        "地区策略禁止",
                        "Blocked by region policy",
                        "تحظر سياسة المنطقة",
                      ),
                ],
                [
                  text(
                    "短信登录可用性",
                    "SMS login availability",
                    "توفر الدخول بالرسائل القصيرة",
                  ),
                  data.phone_login_available
                    ? text("当前可用", "Currently available", "متاح حاليًا")
                    : text(
                        "未启用或服务不可用",
                        "Disabled or service unavailable",
                        "معطل أو الخدمة غير متاحة",
                      ),
                ],
                [
                  text(
                    "手机号国家码",
                    "Phone country code",
                    "رمز الدولة للهاتف",
                  ),
                  <bdi>
                    {profile.country_code || "—"}
                    {data.country_calling_code
                      ? ` · +${data.country_calling_code}`
                      : ""}
                  </bdi>,
                ],
                [
                  text(
                    "支付插件限制",
                    "Payment plugin policy",
                    "سياسة إضافات الدفع",
                  ),
                  profile.payment_plugins ||
                    text(
                      "未限制；以实际收银配置为准",
                      "Unrestricted; availability depends on checkout configuration",
                      "لا قيود؛ يتوقف التوفر على إعدادات الدفع",
                    ),
                ],
                [
                  text("法律文本", "Legal documents", "المستندات القانونية"),
                  <span className="rpd-legal">
                    <Link to="/terms">
                      {text("服务条款", "Terms", "الشروط")}
                    </Link>{" "}
                    /{" "}
                    <Link to="/privacy">
                      {text("隐私政策", "Privacy", "الخصوصية")}
                    </Link>{" "}
                    ·{" "}
                    {profile.legal_version ||
                      text(
                        "未指定版本",
                        "No version specified",
                        "لم تُحدد نسخة",
                      )}
                  </span>,
                ],
                [
                  text(
                    "Cookie（浏览器数据）",
                    "Cookie policy",
                    "سياسة ملفات الارتباط",
                  ),
                  runtime ? (
                    <bdi>
                      HttpOnly · host-only · {runtime.cookie_same_site} ·{" "}
                      {runtime.session_ttl_seconds}s{" "}
                      {runtime.cookie_secure_only ? "· Secure" : ""}
                    </bdi>
                  ) : (
                    "—"
                  ),
                ],
                [
                  text(
                    "请求内容存储",
                    "Request content storage",
                    "تخزين محتوى الطلبات",
                  ),
                  runtime ? (
                    <span>
                      {text(
                        "浏览器 / Responses / 异步任务",
                        "Browser / Responses / async tasks",
                        "المتصفح / Responses / مهام",
                      )}
                      :{" "}
                      {[
                        runtime.browser_content_allowed,
                        runtime.responses_storage_allowed,
                        runtime.async_content_allowed,
                      ]
                        .map((v) =>
                          v
                            ? text("允许", "Allowed", "مسموح")
                            : text(
                                "禁止新存储",
                                "New storage blocked",
                                "التخزين الجديد محظور",
                              ),
                        )
                        .join(" / ")}{" "}
                      · {runtime.browser_retention_seconds}s
                    </span>
                  ) : (
                    "—"
                  ),
                ],
              ])}
            </section>
            <section className="rpd-card">
              <h2>{text("功能开关", "Feature flags", "الميزات")}</h2>
              <p className="rpd-caption">
                {draft
                  ? text(
                      `正在编辑 · ${Object.keys(changes).length} 项待保存`,
                      `Editing · ${Object.keys(changes).length} changes`,
                      `${Object.keys(changes).length} تغييرات قيد التعديل`,
                    )
                  : text(
                      "仅展示已接入服务端校验的开关；未显式配置时按服务端默认允许。",
                      "Only server-enforced features are shown; absent flags follow the server's default allow policy.",
                      "تُعرض الميزات التي يطبقها الخادم فقط؛ تتبع القيم غير المحددة سياسة السماح الافتراضية.",
                    )}
              </p>
              {!data.persisted && (
                <p className="rpd-caption">
                  {text(
                    "当前为未落库的兼容默认配置，无法在此修改功能开关。",
                    "These legacy defaults have no saved profile; feature editing is unavailable.",
                    "هذه إعدادات افتراضية دون ملف محفوظ؛ تعديل الميزات غير متاح.",
                  )}
                </p>
              )}
              <div className="rpd-features">
                {regionFeatureKeys.map((key) => (
                  <div key={key} data-region-feature={key}>
                    <span>{names[key]}</span>
                    <Switch
                      id={`region-feature-${key}`}
                      label={names[key]}
                      checked={(draft?.flags ?? flags)[key] ?? true}
                      disabled={!draft || !writable || save.isPending || !data}
                      onChange={(checked) =>
                        setDraft((current) =>
                          current
                            ? {
                                ...current,
                                flags: { ...current.flags, [key]: checked },
                              }
                            : null,
                        )
                      }
                    />
                  </div>
                ))}
              </div>
            </section>
          </div>
          <aside className="rpd-card rpd-history">
            <h2>{text("版本历史", "Revision history", "سجل المراجعات")}</h2>
            <p className="rpd-caption">
              {text(
                "保留最近 20 条功能修订；此前未留存的版本不补造。",
                "Up to 20 retained feature revisions; older unrecorded versions are not reconstructed.",
                "حتى 20 مراجعة محفوظة للميزات؛ لا تُختلق نسخ سابقة غير مسجلة.",
              )}
            </p>
            <ol>
              <li className="rpd-current">
                <History size={15} aria-hidden="true" />
                <div>
                  <strong>
                    v{profile.revision}{" "}
                    <span className="rpd-badge">
                      {text("当前", "Current", "الحالي")}
                    </span>
                  </strong>
                  <small>{date(profile.updated_at)}</small>
                  <p>
                    {data.persisted
                      ? text(
                          "当前已保存档案",
                          "Current saved profile",
                          "الملف المحفوظ الحالي",
                        )
                      : text(
                          "兼容默认配置，尚未保存",
                          "Unsaved legacy defaults",
                          "إعدادات افتراضية غير محفوظة",
                        )}
                  </p>
                </div>
              </li>
              {(data.history ?? [])
                .filter((row) => row.revision !== profile.revision)
                .map((row) => (
                  <li key={row.revision}>
                    <History size={15} aria-hidden="true" />
                    <div>
                      <strong>v{row.revision}</strong>
                      <small>
                        {date(row.created_at)}
                        {row.actor_id !== "0" ? ` · #${row.actor_id}` : ""}
                      </small>
                      <p>
                        {row.kind === "profile"
                          ? text(
                              "已保存地区档案修订",
                              "Saved region profile revision",
                              "مراجعة ملف المنطقة محفوظة",
                            )
                          : row.kind === "observed"
                            ? text(
                                "保存前观察到的配置",
                                "Configuration observed before saving",
                                "الإعدادات المرصودة قبل الحفظ",
                              )
                            : text(
                                "已保存功能开关修订",
                                "Saved feature revision",
                                "مراجعة ميزات محفوظة",
                              )}
                      </p>
                    </div>
                  </li>
                ))}
            </ol>
            {!data.history?.length && (
              <p className="rpd-caption">
                {text(
                  "尚无已留存的功能变更记录。",
                  "No retained feature changes yet.",
                  "لا توجد تغييرات ميزات محفوظة بعد.",
                )}
              </p>
            )}
          </aside>
        </div>
      )}
      <details
        className="rpd-inventory"
        onToggle={(event) => {
          if (event.currentTarget.open) setInventoryVisited(true);
        }}
      >
        <summary>
          {text(
            "资源区域目录管理",
            "Inventory region labels",
            "تسميات مناطق الموارد",
          )}
        </summary>
        {inventoryVisited && <ResourceRegions />}
      </details>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        variant="primary"
        title={text(
          "保存地区功能开关？",
          "Save region feature changes?",
          "حفظ تغييرات ميزات المنطقة؟",
        )}
        description={text(
          `这将修改真实服务器策略：${Object.keys(changes)
            .map((key) => names[key as RegionFeatureKey])
            .join("、")}。关闭登录、支付或调用能力会影响用户。`,
          `This changes live server policies: ${Object.keys(changes)
            .map((key) => names[key as RegionFeatureKey])
            .join(
              ", ",
            )}. Disabling authentication, payments or requests affects users.`,
          `يغير هذا سياسات الخادم الفعلية: ${Object.keys(changes)
            .map((key) => names[key as RegionFeatureKey])
            .join(
              "، ",
            )}. تعطيل الدخول أو الدفع أو الطلبات يؤثر على المستخدمين.`,
        )}
        confirmLabel={text("确认保存", "Confirm save", "تأكيد الحفظ")}
        onConfirm={async () => {
          if (!draft || !data || conflict || busy.current || !writable) return;
          busy.current = true;
          try {
            const result = await save.mutateAsync({
              id: draft.id,
              expected_revision: draft.revision,
              features: changes,
            });
            setDraft(null);
            setNotice(
              text(
                `已保存为 v${result.revision}。`,
                `Saved as v${result.revision}.`,
                `حُفظت المراجعة v${result.revision}.`,
              ),
            );
          } catch {
          } finally {
            busy.current = false;
          }
        }}
      />
      <ConfirmDialog
        open={discard}
        onOpenChange={setDiscard}
        confirmLabel={text("放弃草稿", "Discard draft", "تجاهل المسودة")}
        title={text(
          "放弃功能开关草稿？",
          "Discard feature draft?",
          "تجاهل مسودة الميزات؟",
        )}
        description={text(
          "将恢复当前服务器配置，未保存的修改会丢失。",
          "Unsaved changes will be discarded in favor of server configuration.",
          "ستُهمل التغييرات غير المحفوظة لصالح إعدادات الخادم.",
        )}
        onConfirm={() => {
          setDraft(null);
          save.reset();
          setDiscard(false);
        }}
      />
    </div>
  );
}
