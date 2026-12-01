import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { safeAuthReturn } from "../../lib/auth-return";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Info, X } from "lucide-react";
import { BrandMark } from "../../components/brand";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/primitives";
import { usePreferences } from "../../lib/preferences";
import { useProductPreview } from "../../lib/product-preview";
import { useSystemAccess } from "../../lib/system-access";
import {
  authUserProfile,
  getSelf,
  loginUser,
  loginByPhone,
  requestPhoneLoginCode,
  registerUser,
  verifyLoginFactor,
} from "../../lib/api/auth";
import { ApiError } from "../../lib/api/http";
import {
  registrationCopy,
  registrationServerField,
  validateRegistration,
  type RegistrationErrors,
  type RegistrationField,
} from "../../lib/registration-validation";
import { useSessionRestore } from "../../lib/session-restore";
import "./auth-dialog.css";
import {
  getPublicRegionPolicy,
  type PublicRegionPolicy,
} from "../../lib/locale-policy";
import RegionalLegalDocument from "../../features/regional-legal-document";
import {
  PhoneCodeFields,
  usePhoneCode,
} from "../../features/phone-code-fields";

type AuthMode = "login" | "register" | "reset";
type Policy = "terms" | "privacy";
const modeFor = (path: string): AuthMode | null =>
  path === "/login"
    ? "login"
    : path === "/register"
      ? "register"
      : path === "/forgot-password"
        ? "reset"
        : null;

export default function AuthDialog() {
  const location = useLocation();
  const navigate = useNavigate();
  const { complete: completeSessionRestore } = useSessionRestore();
  const language = usePreferences((s) => s.language);
  const c = (zh: string, en: string, ar: string) =>
    language === "zh" ? zh : language === "ar" ? ar : en;
  const mode = modeFor(location.pathname);
  const documentParam = new URLSearchParams(location.search).get("document");
  const policy: Policy | null =
    documentParam === "terms" || documentParam === "privacy"
      ? documentParam
      : null;
  const method =
    new URLSearchParams(location.search).get("method") === "phone"
      ? "phone"
      : "password";
  const [factorUsername, setFactorUsername] = useState("");
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [factorRequired, setFactorRequired] = useState(false);
  const [factorCode, setFactorCode] = useState("");
  const [username, setUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<RegistrationErrors>({});
  const [fieldFocus, setFieldFocus] = useState<RegistrationField | null>(null);
  const registrationText = registrationCopy(language);
  const [agreed, setAgreed] = useState(false);
  const [visiblePasswords, setVisiblePasswords] = useState<
    Record<string, boolean>
  >({});
  const [error, setError] = useState("");
  const [registered, setRegistered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [regionPolicy, setRegionPolicy] = useState<PublicRegionPolicy | null>(
    null,
  );
  const phone = usePhoneCode(regionPolicy?.country_code);
  const [regionAttempt, setRegionAttempt] = useState(0);
  const [regionLoading, setRegionLoading] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const previousView = useRef("");
  const policyTrigger = useRef<Policy | null>(null);
  const formScroll = useRef(0);
  const operation = useRef(0);

  useEffect(() => {
    if (!mode) return;
    const abort = new AbortController();
    setRegionLoading(true);
    setRegionPolicy(null);
    getPublicRegionPolicy(abort.signal)
      .then((value) => {
        if (abort.signal.aborted) return;
        setRegionPolicy(value);
        setRegionLoading(false);
        if (value.legal_version) setAgreed(false);
      })
      .catch(() => {
        if (!abort.signal.aborted) setRegionLoading(false);
        if (!abort.signal.aborted && mode === "register")
          setError(
            c(
              "无法加载注册规则，请重试。",
              "Unable to load registration settings. Please retry.",
              "تعذر تحميل إعدادات التسجيل. حاول مجددًا.",
            ),
          );
      });
    return () => abort.abort();
  }, [mode, method, regionAttempt]);

  useEffect(() => {
    operation.current += 1;
    setBusy(false);
    setError("");
    setFieldErrors({});
    setFieldFocus(null);
    setVisiblePasswords({});
    setFactorRequired(false);
    setFactorCode("");
    setFactorUsername("");
    setPassword("");
    phone.reset();
  }, [mode, method]);
  useEffect(() => {
    const view = `${mode}/${policy}`;
    if (previousView.current !== view && mode) {
      const returning =
        previousView.current.endsWith("/terms") ||
        previousView.current.endsWith("/privacy");
      const frame = requestAnimationFrame(() => {
        if (!policy && returning) {
          if (bodyRef.current) bodyRef.current.scrollTop = formScroll.current;
          const returnTarget = policyTrigger.current
            ? document.querySelector<HTMLButtonElement>(
                `[data-auth-policy="${policyTrigger.current}"]`,
              )
            : heading.current;
          (returnTarget ?? heading.current)?.focus({ preventScroll: true });
        } else {
          bodyRef.current?.scrollTo(0, 0);
          heading.current?.focus({ preventScroll: true });
        }
      });
      previousView.current = view;
      return () => cancelAnimationFrame(frame);
    }
    previousView.current = view;
  }, [mode, policy]);
  useEffect(() => {
    if (error) errorRef.current?.focus({ preventScroll: false });
  }, [error]);
  useEffect(
    () => () => {
      operation.current += 1;
    },
    [],
  );

  function setMethod(next: "password" | "phone") {
    const params = new URLSearchParams(location.search);
    if (next === "phone") params.set("method", "phone");
    else params.delete("method");
    navigate(
      { pathname: "/login", search: params.toString() },
      { replace: true },
    );
  }
  function changeMode(next: AuthMode) {
    setRegistered(false);
    const returnTo = new URLSearchParams(location.search).get("returnTo");
    const search = returnTo
      ? `?${new URLSearchParams({ returnTo: safeAuthReturn(returnTo) })}`
      : "";
    navigate(
      (next === "register"
        ? "/register"
        : next === "reset"
          ? "/forgot-password"
          : "/login") + search,
      { replace: true },
    );
  }
  function showPolicy(next: Policy) {
    policyTrigger.current = next;
    formScroll.current = bodyRef.current?.scrollTop ?? 0;
    const params = new URLSearchParams(location.search);
    params.set("document", next);
    navigate(
      { pathname: location.pathname, search: params.toString() },
      { replace: true },
    );
  }
  function backToForm() {
    const params = new URLSearchParams(location.search);
    params.delete("document");
    navigate(
      { pathname: location.pathname, search: params.toString() },
      { replace: true },
    );
  }
  function close() {
    operation.current += 1;
    navigate("/", { replace: true });
  }
  function explain(caught: unknown): string {
    if (caught instanceof ApiError) {
      if (mode === "register") {
        if (caught.status === 429)
          return c(
            "注册尝试过于频繁，请稍后重试。",
            "Too many registration attempts. Try again later.",
            "محاولات تسجيل كثيرة. حاول لاحقًا.",
          );
        if (caught.status === 409)
          return c(
            "注册规则已更新，请重新阅读并确认协议后重试。",
            "Registration settings changed. Review and accept the current terms, then retry.",
            "تغيّرت إعدادات التسجيل. راجع الشروط الحالية ووافق عليها ثم حاول مجددًا.",
          );
        if (caught.status === 403)
          return c(
            "当前暂不开放注册，请稍后重试。",
            "Registration is currently unavailable. Try again later.",
            "التسجيل غير متاح حاليًا. حاول لاحقًا.",
          );
        return c(
          "注册未完成，请稍后重试。输入内容已保留。",
          "Registration could not be completed. Your inputs are preserved; please retry.",
          "تعذر إكمال التسجيل. تم الاحتفاظ بالمدخلات؛ حاول مجددًا.",
        );
      }
      if (mode === "login" && method === "phone") {
        if (caught.status === 429)
          return c(
            "尝试过于频繁，请稍后重试。",
            "Too many attempts. Try again later.",
            "محاولات كثيرة. حاول لاحقًا.",
          );
        if (factorRequired)
          return c(
            "二次验证未通过，请重新使用短信验证码登录。",
            "Second-factor verification failed. Restart SMS sign-in.",
            "فشل التحقق الثاني. أعد الدخول بالرسائل.",
          );
        if (caught.status === 400 || caught.status === 401)
          return c(
            "手机号或验证码无效，验证码可能已过期或使用。",
            "The phone or code is invalid. The code may be expired or already used.",
            "الهاتف أو الرمز غير صالح. قد يكون الرمز منتهيًا أو مستخدمًا.",
          );
        return c(
          "短信登录暂不可用，请刷新状态或使用密码登录。",
          "SMS sign-in is unavailable. Refresh or use password login.",
          "الدخول بالرسائل غير متاح. حدّث أو استخدم كلمة المرور.",
        );
      }
      if (caught.status === 401)
        return c(
          "账号或密码不正确，请检查后重试。",
          "The account or password is incorrect. Please try again.",
          "الحساب أو كلمة المرور غير صحيحة. حاول مجددًا.",
        );
      if (caught.status === 403)
        return c(
          "该账户已被禁用，请联系管理员。",
          "This account is disabled. Contact the administrator.",
          "هذا الحساب معطل. اتصل بالمسؤول.",
        );
      if (caught.status === 409)
        return c(
          "该用户名已被使用，请换一个。",
          "This username is already taken. Choose another.",
          "اسم المستخدم مستخدم بالفعل. اختر اسمًا آخر.",
        );
      return caught.message;
    }
    return c(
      "暂时无法完成，请重试。输入已保留。",
      "Unable to continue. Your inputs are preserved; please retry.",
      "تعذر المتابعة. تم الاحتفاظ بالمدخلات؛ حاول مجددًا.",
    );
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || phone.sending || (mode !== "register" && mode !== "login"))
      return;
    if (
      mode === "login" &&
      method === "phone" &&
      !factorRequired &&
      !regionPolicy?.phone_login_enabled
    )
      return;
    setError("");
    if (!agreed) {
      setError(
        c(
          "请阅读并勾选服务协议与隐私政策后继续。",
          "Read and accept the terms and privacy notice to continue.",
          "اقرأ اتفاقية الخدمة وسياسة الخصوصية ووافق عليهما للمتابعة.",
        ),
      );
      return;
    }
    if (mode === "register") {
      const errors = validateRegistration(
        username,
        newPassword,
        confirmPassword,
      );
      setFieldErrors(errors);
      if (Object.keys(errors).length) {
        focusRegistrationError(errors);
        return;
      }
    }
    const ticket = ++operation.current;
    setBusy(true);
    try {
      if (mode === "register") {
        if (!regionPolicy || !regionPolicy.registration_enabled) {
          setError(
            c(
              "当前暂不开放注册。",
              "Registration is currently unavailable.",
              "التسجيل غير متاح حاليًا.",
            ),
          );
          return;
        }
        const current = await getPublicRegionPolicy();
        if (ticket !== operation.current) return;
        if (
          current.id !== regionPolicy.id ||
          current.legal_version !== regionPolicy.legal_version ||
          !current.registration_enabled
        ) {
          setRegionPolicy(current);
          setAgreed(false);
          setError(
            c(
              "注册规则已更新，请重新阅读并确认。",
              "Registration settings changed. Review and accept the current terms.",
              "تغيّرت إعدادات التسجيل. راجع الشروط الحالية ووافق عليها.",
            ),
          );
          return;
        }
        const user = await registerUser(
          username.trim(),
          newPassword,
          "",
          regionPolicy.legal_version,
          language,
        );
        if (ticket !== operation.current) return;
        setAccount(user.username);
        setPassword("");
        setNewPassword("");
        setConfirmPassword("");
        setRegistered(true);
        // Registration creates an account but does not establish a server session.
        const returnTo = new URLSearchParams(location.search).get("returnTo");
        navigate(
          returnTo
            ? `/login?${new URLSearchParams({ returnTo: safeAuthReturn(returnTo) })}`
            : "/login",
          { replace: true },
        );
        return;
      } else {
        const result = factorRequired
          ? await verifyLoginFactor(factorUsername, factorCode)
          : method === "phone"
            ? await loginByPhone(phone.phone, phone.code)
            : await loginUser(account, password);
        if (ticket !== operation.current) return;
        setPassword("");
        if (result["2fa_required"]) {
          setFactorRequired(true);
          setFactorUsername(result.username);
          setFactorCode("");
          phone.setCode("");
          return;
        }
        const user = await getSelf({ handleUnauthorizedLocally: true });
        if (ticket !== operation.current) return;
        useProductPreview
          .getState()
          .login(user.email ?? "", user.username, authUserProfile(user));
        useSystemAccess.getState().setSession(user);
        usePreferences.getState().applyAccountLanguage(user.language);
        completeSessionRestore();
      }
      setPassword("");
      setNewPassword("");
      setConfirmPassword("");
      navigate(
        safeAuthReturn(new URLSearchParams(location.search).get("returnTo")),
        {
          replace: true,
        },
      );
    } catch (caught) {
      if (ticket === operation.current) {
        const fields =
          mode === "register" && caught instanceof ApiError
            ? registrationServerField(caught.status, caught.message)
            : null;
        if (fields) {
          setFieldErrors(fields);
          focusRegistrationError(fields);
        } else {
          if (
            mode === "register" &&
            caught instanceof ApiError &&
            caught.status === 409
          ) {
            setAgreed(false);
            setRegionAttempt((value) => value + 1);
          }
          setError(explain(caught));
        }
        if (factorRequired) {
          setFactorRequired(false);
          setFactorCode("");
        }
      }
    } finally {
      if (ticket === operation.current) {
        setBusy(false);
      }
    }
  }
  const title =
    policy === "terms"
      ? c("服务协议", "Terms of service", "اتفاقية الخدمة")
      : policy === "privacy"
        ? c("隐私政策", "Privacy notice", "سياسة الخصوصية")
        : mode === "register"
          ? c("创建你的账户", "Create your account", "أنشئ حسابك")
          : mode === "reset"
            ? c("重置密码", "Reset your password", "إعادة تعيين كلمة المرور")
            : c("欢迎回来", "Welcome back", "مرحبًا بعودتك");
  const description = policy
    ? regionPolicy?.legal_version
      ? c(
          "已发布的当前法律文本",
          "Current published legal document",
          "الوثيقة القانونية الحالية المنشورة",
        )
      : c(
          "演示草案 · 仅展示阅读与勾选流程",
          "Demo draft · for the reading and consent flow only",
          "مسودة تجريبية · لعرض القراءة والموافقة فقط",
        )
    : mode === "register"
      ? c(
          "一把密钥，开始你的多模型之旅。",
          "One key to start working with multiple models.",
          "مفتاح واحد لبدء العمل مع نماذج متعددة.",
        )
      : mode === "reset"
        ? c(
            "密码找回暂不可用，请联系管理员。",
            "Password recovery is unavailable. Contact the administrator.",
            "استعادة كلمة المرور غير متاحة. تواصل مع المسؤول.",
          )
        : c(
            "登录后，在熟悉的工具中自由切换模型。",
            "Sign in and switch models in the tools you know.",
            "سجّل الدخول وبدّل النماذج في أدواتك المفضلة.",
          );

  useEffect(() => {
    if (!fieldFocus || busy) return;
    const id =
      fieldFocus === "username"
        ? "auth-username"
        : fieldFocus === "password"
          ? "auth-new-password"
          : "auth-confirm-password";
    document.getElementById(id)?.focus();
    setFieldFocus(null);
  }, [fieldFocus, busy]);

  function focusRegistrationError(errors: RegistrationErrors) {
    setFieldFocus(
      (["username", "password", "confirm"] as const).find(
        (key) => errors[key],
      ) ?? null,
    );
  }
  function clearFieldError(field: RegistrationField) {
    setFieldErrors((current) => ({
      ...current,
      [field]: undefined,
      ...(field === "password" ? { confirm: undefined } : {}),
    }));
  }
  function fieldFeedback(field: RegistrationField, id: string) {
    const issue = fieldErrors[field];
    return issue ? (
      <p id={`${id}-error`} className="auth-field-error" role="alert">
        {registrationText[issue]}
      </p>
    ) : null;
  }
  function passwordField(
    id: string,
    label: string,
    value: string,
    update: (v: string) => void,
    isNew = false,
  ) {
    const field = id === "auth-confirm-password" ? "confirm" : "password";
    return (
      <div className="auth-field">
        <label htmlFor={id}>{label}</label>
        <div className="auth-password-input">
          <Input
            id={id}
            type={visiblePasswords[id] ? "text" : "password"}
            autoComplete={isNew ? "new-password" : "current-password"}
            value={value}
            onChange={(e) => {
              update(e.target.value);
              if (isNew) clearFieldError(field);
              setError("");
            }}
            aria-invalid={(isNew && Boolean(fieldErrors[field])) || undefined}
            aria-describedby={
              isNew
                ? [
                    field === "password" ? "auth-password-hint" : "",
                    fieldErrors[field] ? `${id}-error` : "",
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                : undefined
            }
            disabled={isNew && busy}
            required
            maxLength={64}
            placeholder={
              id === "auth-confirm-password"
                ? c(
                    "请再次输入密码",
                    "Enter your password again",
                    "أدخل كلمة المرور مجددًا",
                  )
                : isNew
                  ? registrationText.placeholder
                  : c("请输入密码", "Enter your password", "أدخل كلمة المرور")
            }
          />
          <button
            type="button"
            className="auth-password-toggle"
            aria-label={
              visiblePasswords[id]
                ? c("隐藏密码", "Hide password", "إخفاء كلمة المرور")
                : c("显示密码", "Show password", "إظهار كلمة المرور")
            }
            aria-pressed={Boolean(visiblePasswords[id])}
            onClick={() =>
              setVisiblePasswords((current) => ({
                ...current,
                [id]: !current[id],
              }))
            }
          >
            {visiblePasswords[id] ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
        {isNew && fieldFeedback(field, id)}
        {isNew && field === "password" && (
          <p id="auth-password-hint" className="auth-field-hint">
            {registrationText.password}
          </p>
        )}
      </div>
    );
  }
  const consent = (
    <div className="auth-consent">
      <input
        id="auth-consent"
        aria-label={c(
          "我已阅读并同意服务协议，并知悉隐私政策",
          "I have read and agree to the terms of service and acknowledge the privacy notice",
          "قرأت وأوافق على اتفاقية الخدمة وأقر بالاطلاع على سياسة الخصوصية",
        )}
        type="checkbox"
        checked={agreed}
        onChange={(e) => {
          setAgreed(e.target.checked);
          setError("");
        }}
      />
      <div className="auth-consent-text">
        <label htmlFor="auth-consent">
          {c("我已阅读并同意", "I have read and agree to ", "قرأت وأوافق على ")}
        </label>
        <button
          type="button"
          data-auth-policy="terms"
          onClick={() => showPolicy("terms")}
        >
          {c("《服务协议》", "Terms of service", "اتفاقية الخدمة")}
        </button>
        <label htmlFor="auth-consent">
          {c("，并知悉", ", and acknowledge ", "، وأقر بالاطلاع على ")}
        </label>
        <button
          type="button"
          data-auth-policy="privacy"
          onClick={() => showPolicy("privacy")}
        >
          {c("《隐私政策》", "Privacy notice", "سياسة الخصوصية")}
        </button>
      </div>
    </div>
  );

  return (
    <Dialog.Root
      open={Boolean(mode)}
      onOpenChange={(open) => {
        if (!open) {
          if (policy) backToForm();
          else close();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="auth-backdrop" />
        <Dialog.Content
          className={`auth-dialog ${policy ? "auth-dialog--policy" : mode === "register" ? "auth-dialog--register" : ""}`}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            heading.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            requestAnimationFrame(() => {
              const target = Array.from(
                document.querySelectorAll<HTMLElement>(
                  ".veyra-public-login, .veyra-public-menu",
                ),
              ).find((element) => element.getClientRects().length > 0);
              target?.focus({ preventScroll: true });
            });
          }}
          onPointerDownOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            if (policy) {
              event.preventDefault();
              backToForm();
            }
          }}
        >
          <div className="auth-dialog-header">
            <div className="auth-wordmark">
              <BrandMark />
              <span>MyAPIs</span>
            </div>
            <button
              type="button"
              className="auth-close"
              onClick={close}
              aria-label={c(
                "关闭并返回主页",
                "Close and return home",
                "إغلاق والعودة للرئيسية",
              )}
            >
              <X size={20} />
            </button>
            {policy && (
              <button type="button" className="auth-back" onClick={backToForm}>
                <ArrowLeft size={14} className="directional" />
                {c("返回表单", "Back to form", "العودة للنموذج")}
              </button>
            )}
            <Dialog.Title ref={heading} tabIndex={-1}>
              {title}
            </Dialog.Title>
            <Dialog.Description>{description}</Dialog.Description>
          </div>
          <div className="auth-dialog-body" ref={bodyRef}>
            {policy && regionPolicy?.legal_version ? (
              <RegionalLegalDocument
                policy={policy}
                expectedVersion={regionPolicy.legal_version}
              />
            ) : policy ? (
              <article className="auth-policy">
                <div className="auth-notice">
                  <Info size={16} />
                  <span>
                    {c(
                      "这不是正式法律文本，不代表已完成上线合规审核。",
                      "This is not a legal document or a production compliance review.",
                      "هذا ليس نصًا قانونيًا أو مراجعة امتثال للإنتاج.",
                    )}
                  </span>
                </div>
                {policy === "terms" ? (
                  <>
                    <h3>
                      {c("1. 当前范围", "1. Current scope", "1. النطاق الحالي")}
                    </h3>
                    <p>
                      {c(
                        "用户名注册与登录使用服务器接口。模型调用取决于上游渠道、权限和配额；充值收银台仍为模拟流程。短信登录需启用服务并先绑定手机号，验证邮件尚未接入。",
                        "Registration and login use server APIs. Model calls depend on upstream channels, permissions and quota; checkout remains simulated. SMS sign-in requires enabled SMS and a linked phone. Verification email is unavailable.",
                        "يستخدم التسجيل والدخول واجهات الخادم. تعتمد الطلبات على القنوات والصلاحيات والحصة والدفع محاكاة. يتطلب الدخول بالرسائل تفعيلها وربط الهاتف. التحقق بالبريد غير متاح.",
                      )}
                    </p>
                    <h3>
                      {c(
                        "2. 账户与预付费",
                        "2. Accounts and prepaid balance",
                        "2. الحساب والرصيد المسبق",
                      )}
                    </h3>
                    <p>
                      {c(
                        "注册成功后仍需登录。当前新账号 API 配额默认是零；支付钱包与 API 配额分别记账。创建充值订单不代表付款确认，模拟充值不能兑换真实 API 配额。",
                        "Registration must be followed by login. New accounts currently default to zero API quota; payment wallet and API quota are separate. Creating an order is not payment confirmation, and simulated recharge cannot be exchanged for live API quota.",
                        "يلزم تسجيل الدخول بعد إنشاء الحساب. تبدأ الحصة الافتراضية للحسابات الجديدة بصفر؛ المحفظة والحصة منفصلتان. إنشاء طلب ليس تأكيد دفع ولا يتحول الشحن التجريبي إلى حصة فعلية.",
                      )}
                    </p>
                    <h3>
                      {c("3. 数据范围", "3. Data scope", "3. نطاق البيانات")}
                    </h3>
                    <p>
                      {c(
                        "服务器账户数据与浏览器中的演示场景数据分开。注册不会替换现有账本、密钥或演示场景；登录后的实际权限由服务器校验。此说明仍为界面草案。",
                        "Server account data is separate from browser Demo scenarios. Registration does not replace existing ledgers, keys or scenarios. The server checks actual permissions after login. This notice remains a UI draft.",
                        "بيانات حساب الخادم منفصلة عن سيناريوهات المتصفح. التسجيل لا يستبدل السجلات أو المفاتيح أو السيناريوهات. يتحقق الخادم من الصلاحيات الفعلية. يظل هذا الإشعار مسودة واجهة.",
                      )}
                    </p>
                  </>
                ) : (
                  <>
                    <h3>
                      {c(
                        "1. 当前保存的内容",
                        "1. What is stored",
                        "1. ما يُحفظ",
                      )}
                    </h3>
                    <p>
                      {c(
                        "服务器保存用户名与口令哈希；登录使用 HttpOnly Cookie 和服务器会话，不将会话密钥写入浏览器本地存储。浏览器仍保存账号显示资料、偏好和其余演示数据。当前注册表单不收集手机号。",
                        "The server stores usernames and password hashes. Login uses an HttpOnly cookie and a server session; session keys are not saved to browser local storage. Display profiles, preferences and remaining Demo data are stored in the browser. This registration form collects no phone number.",
                        "يحفظ الخادم أسماء المستخدمين وتجزئات كلمات المرور. يستخدم الدخول ملف ارتباط HttpOnly وجلسة خادم، دون حفظ مفتاح الجلسة في التخزين المحلي. تُحفظ ملفات العرض والتفضيلات وبيانات العرض المتبقية في المتصفح. لا يجمع النموذج رقم هاتف.",
                      )}
                    </p>
                    <h3>
                      {c(
                        "2. 验证码与资料",
                        "2. Codes and details",
                        "2. الرموز والبيانات",
                      )}
                    </h3>
                    <p>
                      {c(
                        "启用短信服务后，可验证并绑定手机号，用于短信验证码登录。号码用于账号认证，验证码仅保存校验摘要。此处草案的阅读与勾选状态仅在界面处理。",
                        "When SMS is enabled, verified linked phones support code sign-in. Phone numbers are used for authentication; only verification hashes of codes are stored. Reading and consent for this draft are handled in the UI.",
                        "عند تفعيل الرسائل يمكن توثيق الهاتف وربطه للدخول برمز. تُستخدم الأرقام للمصادقة وتُحفظ تجزئات الرموز فقط. تعالج هذه المسودة الموافقة في الواجهة.",
                      )}
                    </p>
                    <h3>
                      {c("3. 清理方式", "3. Clearing data", "3. مسح البيانات")}
                    </h3>
                    <p>
                      {c(
                        "请使用退出登录来结束当前服务器会话；仅关闭标签页不会注销。清除浏览器网站数据不会删除服务器账户或账本。正式隐私政策仍需由部署方另行提供。",
                        "Use Sign out to end the current server session; closing a tab does not log out. Clearing browser data does not delete server accounts or ledgers. The deployment operator must provide the final privacy policy separately.",
                        "استخدم تسجيل الخروج لإنهاء جلسة الخادم؛ إغلاق التبويب لا ينهيها. مسح بيانات المتصفح لا يحذف حسابات الخادم أو السجلات. يقدّم مشغّل النشر سياسة الخصوصية النهائية بشكل منفصل.",
                      )}
                    </p>
                  </>
                )}
                <Button className="auth-submit" onClick={backToForm}>
                  {c(
                    "返回继续填写",
                    "Return to the form",
                    "العودة لإكمال النموذج",
                  )}
                </Button>
              </article>
            ) : (
              <>
                {mode === "login" && registered && (
                  <p className="auth-field-hint" role="status">
                    {c(
                      "账户已创建。请使用用户名和密码登录；尚未建立新会话。",
                      "Account created. Sign in with your username and password; no new session has been established.",
                      "أُنشئ الحساب. سجّل الدخول باسم المستخدم وكلمة المرور؛ لم تُنشأ جلسة جديدة بعد.",
                    )}
                  </p>
                )}
                {mode === "login" && (
                  <div
                    className="auth-methods"
                    role="group"
                    aria-label={c("登录方式", "Login method", "طريقة الدخول")}
                  >
                    <button
                      type="button"
                      aria-pressed={method === "password"}
                      data-state={method === "password" ? "active" : "inactive"}
                      onClick={() => setMethod("password")}
                    >
                      {c("账号密码", "Password", "كلمة المرور")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={method === "phone"}
                      data-state={method === "phone" ? "active" : "inactive"}
                      onClick={() => setMethod("phone")}
                    >
                      {c("手机号验证码", "Phone code", "رمز الهاتف")}
                    </button>
                  </div>
                )}
                {mode === "reset" ||
                (mode === "login" &&
                  method === "phone" &&
                  !factorRequired &&
                  !regionPolicy?.phone_login_enabled) ? (
                  <div className="auth-unavailable" role="status">
                    <span>
                      <Info size={24} />
                    </span>
                    <p>
                      {mode === "reset"
                        ? c(
                            "密码找回尚未接入，请联系管理员协助恢复。当前页面不会收集手机号、发送验证码或修改密码。",
                            "Password recovery is unavailable. Contact the administrator for help. This page does not collect phone numbers, send codes or change passwords.",
                            "استعادة كلمة المرور غير متاحة. تواصل مع المسؤول للمساعدة. لا تجمع هذه الصفحة أرقام هواتف ولا ترسل رموزًا ولا تغيّر كلمات المرور.",
                          )
                        : regionLoading
                          ? c(
                              "正在读取短信登录状态…",
                              "Loading SMS sign-in availability…",
                              "جارٍ تحميل حالة الدخول بالرسائل…",
                            )
                          : !regionPolicy
                            ? c(
                                "无法读取短信登录状态，请刷新重试。",
                                "SMS sign-in availability could not be loaded. Refresh to retry.",
                                "تعذر تحميل حالة الدخول بالرسائل. حدّث للمحاولة.",
                              )
                            : c(
                                "管理员尚未启用当前地区的短信登录，请使用账号密码登录。",
                                "SMS sign-in is not enabled for this region. Use password login.",
                                "الدخول بالرسائل غير مفعل لهذه المنطقة. استخدم كلمة المرور.",
                              )}
                    </p>
                    {mode === "login" && (
                      <Button
                        variant="secondary"
                        disabled={regionLoading}
                        onClick={() => setRegionAttempt((value) => value + 1)}
                      >
                        {c("刷新状态", "Refresh availability", "تحديث الحالة")}
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      onClick={() => changeMode("login")}
                    >
                      {c(
                        "使用账号密码登录",
                        "Use password login",
                        "الدخول بكلمة المرور",
                      )}
                    </Button>
                  </div>
                ) : (
                  <form
                    onSubmit={submit}
                    className="auth-form"
                    noValidate={mode === "register"}
                  >
                    {error && (
                      <div
                        className="auth-error"
                        role="alert"
                        tabIndex={-1}
                        ref={errorRef}
                      >
                        {error}
                      </div>
                    )}
                    {mode === "login" && (
                      <>
                        {factorRequired ? (
                          <div className="auth-field">
                            <label htmlFor="auth-factor">
                              {c(
                                "身份验证器动态码",
                                "Authenticator code",
                                "رمز تطبيق المصادقة",
                              )}
                            </label>
                            <Input
                              id="auth-factor"
                              dir="ltr"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              pattern="[0-9]{6}"
                              maxLength={6}
                              value={factorCode}
                              onChange={(e) => setFactorCode(e.target.value)}
                              required
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => {
                                setFactorRequired(false);
                                setFactorCode("");
                              }}
                            >
                              {c(
                                "重新登录验证",
                                "Restart sign-in",
                                "إعادة التحقق من الدخول",
                              )}
                            </button>
                          </div>
                        ) : method === "phone" ? (
                          <PhoneCodeFields
                            id="auth-phone"
                            purpose="login"
                            country={regionPolicy?.country_code ?? ""}
                            state={phone}
                            disabled={busy}
                            onSend={() => {
                              if (!busy && regionPolicy?.phone_login_enabled)
                                void phone.send(requestPhoneLoginCode);
                            }}
                          />
                        ) : (
                          <>
                            <div className="auth-field">
                              <label htmlFor="auth-account">
                                {c("账号", "Account", "الحساب")}
                              </label>
                              <Input
                                id="auth-account"
                                type="text"
                                autoComplete="username"
                                value={account}
                                onChange={(e) => {
                                  setAccount(e.target.value);
                                  setError("");
                                }}
                                required
                                maxLength={254}
                                placeholder={c(
                                  "用户名",
                                  "Username",
                                  "اسم المستخدم",
                                )}
                                dir="ltr"
                              />
                            </div>
                            {passwordField(
                              "auth-password",
                              c("密码", "Password", "كلمة المرور"),
                              password,
                              setPassword,
                            )}
                            <div className="auth-helper-row">
                              <button
                                type="button"
                                onClick={() => {
                                  setAccount("root");
                                  setPassword("123456");
                                  setError("");
                                }}
                              >
                                {c(
                                  "填入管理员账号",
                                  "Use admin account",
                                  "استخدم حساب المسؤول",
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  changeMode("reset");
                                }}
                              >
                                {c(
                                  "忘记密码？",
                                  "Forgot password?",
                                  "نسيت كلمة المرور؟",
                                )}
                              </button>
                            </div>
                          </>
                        )}
                      </>
                    )}
                    {mode === "register" && (
                      <>
                        <div className="auth-field">
                          <label htmlFor="auth-username">
                            {c("用户名", "Username", "اسم المستخدم")}
                          </label>
                          <Input
                            id="auth-username"
                            dir="ltr"
                            value={username}
                            onChange={(e) => {
                              setUsername(e.target.value);
                              clearFieldError("username");
                              setError("");
                            }}
                            required
                            minLength={2}
                            maxLength={24}
                            pattern="[a-zA-Z0-9_.\-]{2,24}"
                            disabled={busy}
                            aria-invalid={
                              Boolean(fieldErrors.username) || undefined
                            }
                            autoComplete="username"
                            placeholder={c(
                              "请输入用户名",
                              "Choose a username",
                              "اختر اسم مستخدم",
                            )}
                            aria-describedby={`auth-username-hint${fieldErrors.username ? " auth-username-error" : ""}`}
                          />
                          {fieldFeedback("username", "auth-username")}
                          <p
                            id="auth-username-hint"
                            className="auth-field-hint"
                          >
                            {registrationText.username}
                          </p>
                        </div>
                        {passwordField(
                          "auth-new-password",
                          c("设置密码", "Create password", "إنشاء كلمة مرور"),
                          newPassword,
                          setNewPassword,
                          true,
                        )}
                        {passwordField(
                          "auth-confirm-password",
                          c(
                            "确认密码",
                            "Confirm password",
                            "تأكيد كلمة المرور",
                          ),
                          confirmPassword,
                          setConfirmPassword,
                          true,
                        )}
                        <p className="auth-field-hint">
                          {c(
                            "当前使用用户名与密码注册，登录后可在账号中心验证并绑定手机号。",
                            "Register with a username and password, then verify and link your phone in account settings.",
                            "سجّل باسم مستخدم وكلمة مرور، ثم وثّق واربط الهاتف في إعدادات الحساب.",
                          )}
                        </p>
                      </>
                    )}
                    {mode === "register" &&
                      regionPolicy &&
                      !regionPolicy.registration_enabled && (
                        <p role="status">
                          {c(
                            "当前暂不开放注册。",
                            "Registration is currently unavailable.",
                            "التسجيل غير متاح حاليًا.",
                          )}
                        </p>
                      )}
                    {consent}
                    {mode === "register" && (
                      <p className="auth-registration-note">
                        {c(
                          "创建账号不会清空当前演示数据；注册成功后需要登录。新账号 API 配额默认是零。",
                          "Creating an account does not clear current Demo data. Sign in after registration; new accounts default to zero API quota.",
                          "إنشاء الحساب لا يمسح بيانات العرض الحالية. سجّل الدخول بعد التسجيل؛ تبدأ حصة الحساب الجديد بصفر.",
                        )}
                      </p>
                    )}
                    <Button
                      variant="primary"
                      type="submit"
                      className="auth-submit"
                      loading={busy}
                      disabled={
                        phone.sending ||
                        (mode === "register" &&
                          (regionLoading ||
                            !regionPolicy ||
                            !regionPolicy.registration_enabled))
                      }
                    >
                      {mode === "register"
                        ? c("创建账户", "Create account", "إنشاء حساب")
                        : c("登录", "Log in", "تسجيل الدخول")}
                      <ArrowRight size={16} className="directional" />
                    </Button>
                    {mode === "register" && regionLoading && (
                      <p role="status">
                        {c(
                          "正在加载注册规则…",
                          "Loading registration settings…",
                          "جارٍ تحميل إعدادات التسجيل…",
                        )}
                      </p>
                    )}
                    {mode === "register" && !regionPolicy && !regionLoading && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setRegionAttempt((value) => value + 1)}
                      >
                        {c(
                          "重试加载注册规则",
                          "Retry registration settings",
                          "إعادة تحميل إعدادات التسجيل",
                        )}
                      </Button>
                    )}
                  </form>
                )}
                {mode !== "reset" && (
                  <div className="auth-switch">
                    {mode === "login" ? (
                      <>
                        {c("还没有账户？", "New to MyAPIs?", "ليس لديك حساب؟")}
                        <button
                          type="button"
                          onClick={() => changeMode("register")}
                        >
                          {c("立即注册", "Sign up", "إنشاء حساب")}
                        </button>
                      </>
                    ) : (
                      <>
                        {mode === "register" &&
                          c(
                            "已有账户？",
                            "Already have an account?",
                            "لديك حساب؟",
                          )}
                        <button
                          type="button"
                          onClick={() => changeMode("login")}
                        >
                          {c("返回登录", "Back to login", "العودة للدخول")}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
          <div className="auth-dialog-footer">
            <Info size={14} />
            <span>
              {c(
                "账户由服务器保存，登录会话使用 Cookie。短信登录需启用服务并先绑定手机号。",
                "Accounts are saved on the server; sessions use cookies. SMS sign-in requires enabled SMS and a linked phone.",
                "تُحفظ الحسابات على الخادم وتستخدم الجلسات ملفات الارتباط. يتطلب الدخول بالرسائل تفعيلها وربط الهاتف.",
              )}
            </span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
