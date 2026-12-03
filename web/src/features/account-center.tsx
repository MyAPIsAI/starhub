import { Link, useSearchParams } from "react-router-dom";
import { PageTabs } from "../components/page-tabs";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  KeyRound,
  Mail,
  ShieldCheck,
  Smartphone,
  Copy,
  Info,
  LogOut,
  Monitor,
  UserRound,
  RefreshCw,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/primitives";
import { AccountSecurity } from "./account-security";
import { AccountSecurityHistory } from "./account-security-history";
import { AccountClosurePreview } from "./account-closure-preview";
import { useProductPreview } from "../lib/product-preview";
import {
  useSystemAccess,
  useSessionQueryIdentity,
  sessionUsername,
  sessionQueryIdentity,
} from "../lib/system-access";
import {
  useSessions,
  useUserProfile,
  useTerminateOtherSessions,
  useLogoutCurrent,
} from "../lib/api/user";
import { ApiError } from "../lib/api/http";
import { usePreferences } from "../lib/preferences";
import "./account-center.css";
import { copyToClipboard } from "../lib/clipboard";
import { getPhoneBinding } from "../lib/api/phone";

export default function AccountCenter(props: { onDeactivate: () => void }) {
  const identity = useSessionQueryIdentity();
  return <AccountWorkspace key={JSON.stringify(identity)} {...props} />;
}

function AccountWorkspace({ onDeactivate }: { onDeactivate: () => void }) {
  const sessionsQuery = useSessions();
  const logoutCurrent = useLogoutCurrent();
  const scope = useSessionQueryIdentity();
  const phoneQuery = useQuery({
    queryKey: ["phone-binding", ...scope],
    enabled: scope[1] !== null,
    queryFn: ({ signal }) => getPhoneBinding(scope[1]!, signal),
    retry: false,
  });
  const signingOut = useRef(false);
  const profileQuery = useUserProfile();
  const profile = profileQuery.isError ? undefined : profileQuery.data;
  const profileOwnerChanged =
    profileQuery.error instanceof ApiError && profileQuery.error.status === 409;
  const deviceOwnerChanged =
    sessionsQuery.error instanceof ApiError &&
    sessionsQuery.error.status === 409;
  const terminateOthersMut = useTerminateOtherSessions();
  const backendSessions = sessionsQuery.isError
    ? []
    : (sessionsQuery.data ?? []);
  const logout = useProductPreview((state) => state.logout);
  const queryClient = useQueryClient();
  const session = useSystemAccess((state) => state.session);
  const language = usePreferences((state) => state.language);
  const navigate = useNavigate();
  const c = (zh: string, en: string, ar: string) =>
    language === "zh" ? zh : language === "ar" ? ar : en;
  const [params] = useSearchParams();
  const selected = params.get("tab");
  const tab =
    selected === "security" || selected === "devices" || selected === "close"
      ? selected
      : "profile";
  const tabs = [
    ["profile", c("个人资料", "Profile", "الملف الشخصي")],
    ["security", c("账号安全", "Security", "الأمان")],
    ["devices", c("登录设备", "Devices", "الأجهزة")],
    ["close", c("注销账号", "Close account", "إغلاق الحساب")],
  ];
  const [notice, setNotice] = useState("");
  const [logoutError, setLogoutError] = useState("");
  const [copied, setCopied] = useState(false);
  const profileName =
    sessionUsername(session) ?? c("账号中心", "Account center", "مركز الحساب");
  const accountId =
    session.accountId === null ? null : String(session.accountId);
  const otherSessions = backendSessions.some((item) => !item.is_current);
  const formatDate = (value: string) =>
    new Intl.DateTimeFormat(
      language === "zh" ? "zh-CN" : language === "ar" ? "ar" : "en",
      {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      },
    ).format(new Date(value));
  const roleLabel =
    profile?.role === 100
      ? c("超级管理员", "Root", "المسؤول الأعلى")
      : profile?.role === 10
        ? c("平台管理员", "Administrator", "مدير المنصة")
        : profile?.role === 5
          ? c("财务", "Finance", "المالية")
          : profile?.role === 1
            ? c("普通用户", "User", "مستخدم")
            : c("未确认", "Unconfirmed", "غير مؤكد");
  const createdLabel = profile?.created_at
    ? formatDate(new Date(profile.created_at * 1000).toISOString())
    : profile
      ? c(
          "历史账号，时间未记录",
          "Existing account; date not recorded",
          "حساب سابق؛ التاريخ غير مسجل",
        )
      : c("未确认", "Unconfirmed", "غير مؤكد");
  const statusLabel =
    profile?.status === 1
      ? c("正常", "Active", "نشط")
      : profile?.status === 2
        ? c("已停用", "Disabled", "معطل")
        : c("未确认", "Unconfirmed", "غير مؤكد");
  const statusBadge = (
    <span
      className={`ac-badge ${profile?.status === 1 ? "ac-badge--success" : "ac-badge--warning"}`}
    >
      {statusLabel}
    </span>
  );
  const phone =
    !phoneQuery.isError && phoneQuery.data?.user_id === scope[1]
      ? phoneQuery.data
      : undefined;
  const phoneLabel = phone
    ? phone.bound && typeof phone.masked_phone === "string"
      ? phone.masked_phone
      : c("未绑定", "Not linked", "غير مرتبط")
    : c("未确认", "Unconfirmed", "غير مؤكد");
  const emailLabel = profile
    ? profile.email.replace(/^(.{0,2}).*(@.*)$/, "$1***$2") ||
      c("未填写", "Not provided", "غير محدد")
    : c("未确认", "Unconfirmed", "غير مؤكد");
  const tabLink = (nextTab: string) => {
    const next = new URLSearchParams(params);
    next.set("tab", nextTab);
    return { search: next.toString() };
  };
  async function copyId() {
    if (accountId === null) return;
    try {
      await copyToClipboard(accountId);
      setCopied(true);
      setNotice(
        c("用户 ID（标识）已复制。", "User ID copied.", "نُسخ معرّف المستخدم."),
      );
    } catch {
      setNotice(
        c(
          "未能自动复制，请在用户 ID（标识）输入框中选中并复制。",
          "Copy failed. Select and copy the user ID from its field.",
          "تعذر النسخ. حدد معرّف المستخدم وانسخه من الحقل.",
        ),
      );
    }
  }
  async function signOut() {
    if (signingOut.current) return;
    signingOut.current = true;
    setNotice("");
    setLogoutError("");
    const isCurrent = () =>
      JSON.stringify(scope) ===
      JSON.stringify(sessionQueryIdentity(useSystemAccess.getState()));
    try {
      await logoutCurrent.mutateAsync();
      if (!isCurrent()) return;
      useSystemAccess.getState().setSession(null);
      logout();
      queryClient.clear();
      navigate("/login");
    } catch {
      if (isCurrent())
        setLogoutError(
          c(
            "未能确认退出结果，请重新读取登录设备或确认当前账号后核对。",
            "Sign-out could not be confirmed. Reload devices or confirm the current account to check.",
            "تعذر تأكيد تسجيل الخروج. أعد تحميل الأجهزة أو أكّد الحساب الحالي للتحقق.",
          ),
        );
    } finally {
      signingOut.current = false;
    }
  }
  return (
    <div className="account-center">
      <header className="ac-heading">
        <h1>{c("账号中心", "Account center", "مركز الحساب")}</h1>
        {!profileQuery.isError && (
          <Button
            variant="ghost"
            size="icon"
            disabled={profileQuery.isFetching || session.accountId === null}
            aria-label={c(
              "刷新账号资料",
              "Refresh account profile",
              "تحديث بيانات الحساب",
            )}
            onClick={() => void profileQuery.refetch()}
          >
            <RefreshCw size={17} />
          </Button>
        )}
      </header>
      <section
        className="ac-card ac-account-header"
        aria-label={c("账号概况", "Account overview", "نظرة عامة على الحساب")}
      >
        <div className="ac-account-cover" aria-hidden="true" />
        <div className="ac-account-identity">
          <div className="ac-account-avatar" aria-hidden="true">
            {sessionUsername(session)?.slice(0, 2).toUpperCase() || (
              <UserRound size={28} />
            )}
          </div>
          <div className="ac-account-details">
            <div className="ac-account-name">
              <h2>{profileName}</h2>
              {statusBadge}
              <span className="ac-role-badge">{roleLabel}</span>
            </div>
            <div className="ac-account-meta">
              <bdi dir="ltr">{accountId ?? "—"}</bdi>
              <span>
                {c("注册于", "Joined", "انضم في")} {createdLabel}
              </span>
            </div>
          </div>
          <Button asChild size="small">
            <Link to={tabLink("security")}>
              <KeyRound size={14} />
              {c("登录与安全", "Sign-in & security", "الدخول والأمان")}
            </Link>
          </Button>
        </div>
        <PageTabs
          label={c("账号中心分类", "Account sections", "أقسام الحساب")}
          items={tabs.map(([id, label]) => ({
            id,
            label,
            to: tabLink(id),
            active: tab === id,
          }))}
        />
      </section>
      {notice && (
        <div role="status" className="ac-notice">
          <Info size={16} />
          <span>{notice}</span>
        </div>
      )}
      <div className="ac-workspace-grid">
        <div className="ac-main-panels">
          <div data-account-panel="profile" hidden={tab !== "profile"}>
            <section
              className="ac-card ac-profile"
              aria-labelledby="ac-profile-title"
            >
              <div className="ac-profile-heading">
                <div>
                  <h2 id="ac-profile-title">
                    {c("账号资料", "Account profile", "بيانات الحساب")}
                  </h2>
                  <p>
                    {c(
                      "用户标识保持不变，联系方式修改不影响密钥、余额与历史记录的归属。",
                      "Your user ID stays unchanged. Updating contact details does not change ownership of keys, funds or history.",
                      "يبقى معرّفك ثابتًا. لا يغيّر تحديث بيانات الاتصال ملكية المفاتيح أو الرصيد أو السجل.",
                    )}
                  </p>
                </div>
              </div>
              <div className="ac-identity-grid">
                <div className="ac-field">
                  <label htmlFor="account-id">
                    {c("用户 ID（标识）", "User ID", "معرّف المستخدم")}
                  </label>
                  <div className="ac-id">
                    <Input
                      id="account-id"
                      value={accountId ?? "—"}
                      readOnly
                      dir="ltr"
                    />
                    <Button
                      size="icon"
                      aria-label={c(
                        "复制用户 ID（标识）",
                        "Copy user ID",
                        "نسخ معرّف المستخدم",
                      )}
                      onClick={copyId}
                      disabled={accountId === null}
                    >
                      {copied ? <Check size={16} /> : <Copy size={16} />}
                    </Button>
                  </div>
                  <small>
                    {c(
                      "联系支持时请提供此标识。",
                      "Provide this identifier when contacting support.",
                      "قدّم هذا المعرّف عند التواصل مع الدعم.",
                    )}
                  </small>
                </div>
                <div className="ac-field">
                  <label htmlFor="account-username">
                    {sessionUsername(session)
                      ? c("用户名", "Username", "اسم المستخدم")
                      : c("登录账号", "Login account", "حساب الدخول")}
                  </label>
                  <Input id="account-username" value={profileName} readOnly />
                  <small>
                    {c(
                      "用于登录，当前版本不可修改。",
                      "Your sign-in name; editing is unavailable in this version.",
                      "اسم الدخول؛ لا يمكن تعديله في هذا الإصدار.",
                    )}
                  </small>
                </div>
                <div className="ac-field">
                  <label htmlFor="profile-phone">
                    {c("手机号", "Phone", "الهاتف")}
                  </label>
                  <Input
                    id="profile-phone"
                    value={phoneLabel}
                    readOnly
                    dir={phone?.bound ? "ltr" : undefined}
                  />
                  <small>
                    {c(
                      "绑定与登录方式请在登录与安全中查看。",
                      "Manage linking and sign-in options in security settings.",
                      "أدر الربط وطرق الدخول في إعدادات الأمان.",
                    )}
                  </small>
                </div>
                <div className="ac-field">
                  <label htmlFor="profile-email">
                    {c("资料邮箱", "Profile email", "بريد الحساب")}
                  </label>
                  <Input
                    id="profile-email"
                    value={emailLabel}
                    readOnly
                    dir={profile?.email ? "ltr" : undefined}
                  />
                  <small>
                    {c(
                      "仅作为账号资料，不用于邮箱登录。",
                      "Profile information only; email sign-in is unavailable.",
                      "من بيانات الحساب فقط؛ الدخول بالبريد غير متاح.",
                    )}
                  </small>
                </div>
                <div className="ac-meta">
                  <span>{c("账号身份", "Account role", "دور الحساب")}</span>
                  <strong>{roleLabel}</strong>
                  <small>
                    {c(
                      "平台权限与服务分组授权分别管理。",
                      "Platform permissions and service-group access are separate.",
                      "تُدار أذونات المنصة والوصول إلى مجموعات الخدمة بشكل منفصل.",
                    )}
                  </small>
                </div>
                <div className="ac-meta ac-meta-brief">
                  <span>{c("账号状态", "Account status", "حالة الحساب")}</span>
                  <div>{statusBadge}</div>
                </div>
                <div className="ac-meta ac-meta-brief">
                  <span>{c("注册时间", "Created", "تاريخ الإنشاء")}</span>
                  <strong>{createdLabel}</strong>
                </div>
              </div>
              {profileQuery.isLoading && (
                <p role="status" className="ac-empty-hint">
                  {c(
                    "正在读取账号资料…",
                    "Loading account profile…",
                    "جارٍ تحميل بيانات الحساب…",
                  )}
                </p>
              )}
              {profileQuery.isError && (
                <p role="alert" className="ac-empty-hint">
                  {profileOwnerChanged
                    ? c(
                        "登录账号可能已变化，请重新确认当前账号。",
                        "The signed-in account may have changed. Confirm the current account.",
                        "ربما تغير الحساب المسجل. أكّد الحساب الحالي.",
                      )
                    : c(
                        "暂时无法读取账号资料，旧资料已隐藏。",
                        "The account profile is unavailable. Previous details are hidden.",
                        "بيانات الحساب غير متاحة. أُخفيت التفاصيل السابقة.",
                      )}
                </p>
              )}
              {(profileQuery.isError || profileOwnerChanged) && (
                <div className="ac-device-actions">
                  <Button
                    size="small"
                    variant="ghost"
                    disabled={
                      profileQuery.isFetching || session.accountId === null
                    }
                    onClick={() =>
                      profileOwnerChanged
                        ? window.location.reload()
                        : void profileQuery.refetch()
                    }
                  >
                    {profileOwnerChanged
                      ? c(
                          "确认当前账号",
                          "Confirm current account",
                          "تأكيد الحساب الحالي",
                        )
                      : c(
                          "重新读取资料",
                          "Reload profile",
                          "إعادة تحميل البيانات",
                        )}
                  </Button>
                </div>
              )}
            </section>
          </div>
          <div data-account-panel="security" hidden={tab !== "security"}>
            <AccountSecurity profile={profile} />
          </div>
          <div data-account-panel="devices" hidden={tab !== "devices"}>
            <section
              className="ac-card ac-devices-card"
              aria-labelledby="ac-devices-title"
            >
              <div className="ac-section-heading ac-devices-heading">
                <div>
                  <h2 id="ac-devices-title">
                    {c("登录设备", "Signed-in devices", "أجهزة الدخول")}
                  </h2>
                  <p>
                    {c(
                      "活跃会话列表。",
                      "Active sessions for your account.",
                      "الجلسات النشطة لحسابك.",
                    )}
                  </p>
                </div>
                <Button
                  size="small"
                  variant="secondary"
                  disabled={!otherSessions || terminateOthersMut.isPending}
                  onClick={() => {
                    terminateOthersMut.mutate(undefined, {
                      onSuccess: () => {
                        setNotice(
                          c(
                            "其他设备已下线。",
                            "Other devices were signed out.",
                            "سُجل خروج الأجهزة الأخرى.",
                          ),
                        );
                      },
                      onError: () =>
                        setNotice(
                          c(
                            "未能确认设备操作结果，请重新读取列表后核对。",
                            "The device operation could not be confirmed. Reload the list to check.",
                            "تعذر تأكيد عملية الأجهزة. أعد تحميل القائمة للتحقق.",
                          ),
                        ),
                    });
                  }}
                >
                  {c(
                    "退出其他所有设备",
                    "Sign out all other devices",
                    "خروج جميع الأجهزة الأخرى",
                  )}
                </Button>
              </div>
              <div className="ac-devices">
                {backendSessions.map((session, i) => (
                  <div
                    className={`ac-device${session.is_current ? " ac-device--current" : ""}`}
                    key={i}
                  >
                    <Monitor size={18} />
                    <div>
                      <div className="ac-device-title">
                        <strong>
                          {session.is_current
                            ? c("当前会话", "Current session", "الجلسة الحالية")
                            : c("其他会话", "Other session", "جلسة أخرى")}
                        </strong>
                        {session.is_current && (
                          <span className="ac-badge ac-badge--success">
                            {c("当前设备", "Current device", "الجهاز الحالي")}
                          </span>
                        )}
                      </div>
                      <p dir="ltr">
                        {c("创建于", "Created", "أُنشئت")}{" "}
                        {new Date(session.created_at * 1000).toLocaleString(
                          language === "zh" ? "zh-CN" : "en-GB",
                        )}
                      </p>
                    </div>
                    <small className="ac-device-expiry">
                      {c("过期于", "Expires", "تنتهي")}{" "}
                      <bdi dir="ltr">
                        {new Date(session.expires_at * 1000).toLocaleString(
                          language === "zh" ? "zh-CN" : "en-GB",
                        )}
                      </bdi>
                    </small>
                  </div>
                ))}
                {sessionsQuery.isLoading && (
                  <p role="status" className="ac-empty-hint">
                    {c(
                      "正在读取登录设备…",
                      "Loading account devices…",
                      "جارٍ تحميل أجهزة الحساب…",
                    )}
                  </p>
                )}
                {sessionsQuery.isError && (
                  <div role="alert">
                    <p className="ac-empty-hint">
                      {deviceOwnerChanged
                        ? c(
                            "登录账号可能已变化，请重新确认当前账号。",
                            "The signed-in account may have changed. Confirm the current account.",
                            "ربما تغير الحساب المسجل. أكّد الحساب الحالي.",
                          )
                        : c(
                            "暂时无法读取设备列表，旧记录已隐藏。",
                            "The device list is unavailable. Previous records are hidden.",
                            "قائمة الأجهزة غير متاحة. أُخفيت السجلات السابقة.",
                          )}
                    </p>
                  </div>
                )}
                {!backendSessions.length &&
                  !sessionsQuery.isLoading &&
                  !sessionsQuery.isError &&
                  session.accountId !== null && (
                    <p className="ac-empty-hint">
                      {c(
                        "暂无活跃会话。",
                        "No active sessions.",
                        "لا توجد جلسات نشطة.",
                      )}
                    </p>
                  )}
              </div>
              {logoutError && (
                <div className="ac-devices">
                  <p role="alert" className="ac-empty-hint">
                    {logoutError}
                  </p>
                </div>
              )}
              <div className="ac-device-actions">
                <Button
                  size="small"
                  variant="ghost"
                  onClick={() =>
                    deviceOwnerChanged
                      ? window.location.reload()
                      : void sessionsQuery.refetch()
                  }
                  disabled={
                    sessionsQuery.isFetching ||
                    terminateOthersMut.isPending ||
                    session.accountId === null
                  }
                >
                  {deviceOwnerChanged
                    ? c(
                        "确认当前账号",
                        "Confirm current account",
                        "تأكيد الحساب الحالي",
                      )
                    : c(
                        "重新读取设备",
                        "Reload devices",
                        "إعادة تحميل الأجهزة",
                      )}
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={
                    logoutCurrent.isPending || session.accountId === null
                  }
                  loading={logoutCurrent.isPending}
                  onClick={() => signOut()}
                >
                  <LogOut size={14} />
                  {c("退出当前账号", "Sign out", "تسجيل الخروج")}
                </Button>
              </div>
            </section>
          </div>
          {tab === "close" && (
            <AccountClosurePreview onDeactivate={onDeactivate} />
          )}
        </div>
        <aside
          className="ac-sidebar"
          aria-label={c(
            "账号安全概况",
            "Account security overview",
            "نظرة عامة على أمان الحساب",
          )}
        >
          <section className="ac-card ac-security-summary">
            <div className="ac-summary-heading">
              <span>
                <ShieldCheck size={28} />
              </span>
              <div>
                <h2>
                  {c("登录与安全", "Sign-in & security", "الدخول والأمان")}
                </h2>
                <p>
                  {c(
                    "管理密码与联系方式",
                    "Manage password and contacts",
                    "إدارة كلمة المرور وبيانات الاتصال",
                  )}
                </p>
              </div>
            </div>
            <p className="ac-summary-note">
              {c(
                "联系方式状态不代表完整安全保障；邮箱当前仅作为资料保存。",
                "Contact details do not represent complete account protection. Email is currently profile data only.",
                "لا تمثل بيانات الاتصال حماية كاملة للحساب. البريد حاليًا من بيانات الملف فقط.",
              )}
            </p>
            {[
              {
                icon: KeyRound,
                title: c("登录密码", "Password", "كلمة المرور"),
                value: c(
                  "在安全设置中管理",
                  "Manage in security settings",
                  "الإدارة في إعدادات الأمان",
                ),
                direction: undefined,
              },
              {
                icon: Smartphone,
                title: c("手机号", "Phone", "الهاتف"),
                value: phoneLabel,
                direction: phone?.bound ? "ltr" : undefined,
              },
              {
                icon: Mail,
                title: c("资料邮箱", "Profile email", "بريد الحساب"),
                value: emailLabel,
                direction: profile?.email ? "ltr" : undefined,
              },
            ].map(({ icon: Icon, title, value, direction }) => (
              <Link
                className="ac-security-shortcut"
                to={tabLink("security")}
                key={title}
              >
                <Icon size={17} />
                <span>
                  <strong>{title}</strong>
                  <small>
                    <bdi dir={direction}>{value}</bdi>
                  </small>
                </span>
                <ArrowRight size={14} />
              </Link>
            ))}
            <Link className="ac-device-shortcut" to={tabLink("devices")}>
              <Monitor size={15} />
              <span>
                {sessionsQuery.isSuccess
                  ? c(
                      `${backendSessions.filter((item) => !item.is_current).length} 个其他活跃会话`,
                      `${backendSessions.filter((item) => !item.is_current).length} other active sessions`,
                      `${backendSessions.filter((item) => !item.is_current).length} جلسات نشطة أخرى`,
                    )
                  : c(
                      "设备状态未确认",
                      "Device status unconfirmed",
                      "حالة الأجهزة غير مؤكدة",
                    )}
              </span>
              <ArrowRight size={14} />
            </Link>
          </section>
          <AccountSecurityHistory />
        </aside>
      </div>
    </div>
  );
}
