import { usePlazaModels } from "../lib/api/plaza";
import { matchesProductPage, productSearchState } from "../lib/product-search";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useOutletContext,
} from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Command } from "cmdk";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowRight,
  ArrowUpRight,
  Globe,
  Menu,
  Search,
  Moon,
  Sun,
  X,
} from "lucide-react";
import { Button } from "./ui/button";
import { Select } from "./ui/primitives";
import { Modal } from "./ui/overlay";
import { BrandMark } from "./brand";
import { useRegionRuntime } from "../lib/region-runtime";
import { usePreferences } from "../lib/preferences";
import { apiPut } from "../lib/api/http";
import { toast } from "sonner";
import { useSessionRestore } from "../lib/session-restore";
import { CodeExample } from "../features/code-example";
import { type Language } from "../config/placeholders";
import { useFocusReturn } from "./ui/focus-return";
import "./public-header.css";
import {
  useSystemAccess,
  isAdmin,
  canReadFinance,
  sessionUsername,
} from "../lib/system-access";

export function ProductBrand({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const brand = useRegionRuntime((s) => s.policy);
  const location = useLocation();
  useEffect(() => {
    let link = document.querySelector<HTMLLinkElement>(
      "link[data-region-canonical]",
    );
    if (!brand?.canonical_origin) {
      link?.remove();
      return;
    }
    if (!link) {
      link = document.createElement("link");
      link.rel = "canonical";
      link.dataset.regionCanonical = "true";
      document.head.append(link);
    }
    link.href = brand.canonical_origin + location.pathname;
  }, [brand?.canonical_origin, location.pathname]);
  return (
    <Link
      to="/"
      className="product-brand"
      data-compact={compact}
      aria-label={t("pHome")}
    >
      <BrandMark />
      <span className="product-brand-lockup" dir="ltr">
        <span className="product-wordmark">
          {brand?.brand_name ?? t("pBrand")}
        </span>
        <small className="product-brand-byline">
          {brand?.brand_byline ?? "by Shine AI"}
        </small>
      </span>
    </Link>
  );
}
export function PublicHeader() {
  const layout = useOutletContext<{ inConsole?: boolean } | null>();
  return layout?.inConsole ? null : <SiteHeader />;
}

function SiteHeader() {
  const { t } = useTranslation();
  const { pathname, search, hash } = useLocation();
  const language = usePreferences((s) => s.language);
  const session = useSystemAccess((s) => s.session);
  const { status, retry } = useSessionRestore();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const headerRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const text = (zh: string, en: string, ar: string) =>
    language === "zh" ? zh : language === "ar" ? ar : en;
  const accountCenter = text("账号中心", "Account center", "مركز الحساب");
  const authenticated = session.accountId !== null;
  const accountName = authenticated
    ? (sessionUsername(session) ?? accountCenter)
    : t("navLogin");
  const accountLabel = authenticated
    ? `${accountName} · ${accountCenter}`
    : accountName;
  const accountEntry = (mobile = false) => {
    const className = [
      !mobile && "veyra-public-login",
      status === "ready" && authenticated && "veyra-public-account",
    ]
      .filter(Boolean)
      .join(" ");
    if (status === "checking") {
      return (
        <span
          className={className}
          role="status"
          aria-label={text(
            "正在确认登录状态",
            "Checking your session",
            "جارٍ التحقق من تسجيل الدخول",
          )}
        >
          …
        </span>
      );
    }
    const unavailable = status === "unavailable";
    const label = unavailable
      ? text(
          "暂时无法确认登录状态，点击重试",
          "Unable to check your session. Retry",
          "تعذر التحقق من تسجيل الدخول. حاول مجددًا",
        )
      : accountLabel;
    return (
      <Link
        className={className}
        to={
          unavailable
            ? `${pathname}${search}${hash}`
            : authenticated
              ? "/console/settings"
              : "/login"
        }
        aria-label={label}
        title={label}
        onClick={(event) => {
          if (unavailable) {
            event.preventDefault();
            retry();
          } else if (mobile) setMenuOpen(false);
        }}
      >
        {unavailable ? text("重试", "Retry", "إعادة المحاولة") : accountName}
      </Link>
    );
  };
  const links = [
    {
      to: "/models",
      label: t("navModels"),
      active: pathname.startsWith("/models"),
    },
    {
      to: "/docs",
      label: t("navDocs"),
      active: pathname === "/docs" || pathname.startsWith("/docs/"),
    },
    { to: "/status", label: t("navStatus"), active: pathname === "/status" },
  ];
  useEffect(() => setMenuOpen(false), [pathname, hash]);
  useEffect(() => {
    if (!menuOpen) return;
    navRef.current?.querySelector<HTMLAnchorElement>("a")?.focus();
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !headerRef.current?.contains(event.target)
      )
        setMenuOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [menuOpen]);
  return (
    <header
      ref={headerRef}
      className="veyra-public-header"
      onKeyDown={(event) => {
        if (event.key === "Escape" && menuOpen) {
          setMenuOpen(false);
          menuButton.current?.focus();
        }
      }}
    >
      <div className="veyra-public-header-inner">
        <ProductBrand compact />
        <nav
          ref={navRef}
          id={menuId}
          className={`veyra-public-nav${menuOpen ? " is-open" : ""}`}
          aria-label={t("pNavigation")}
        >
          {links.map(({ to, label, active }) => (
            <Link
              key={to}
              to={to}
              aria-current={active ? "page" : undefined}
              onClick={() => setMenuOpen(false)}
            >
              {label}
            </Link>
          ))}
          <div className="veyra-public-mobile-actions">
            {accountEntry(true)}
            <Link
              className="veyra-public-console"
              to="/console"
              onClick={() => setMenuOpen(false)}
            >
              {text("进入控制台", "Open console", "لوحة التحكم")}
              <ArrowUpRight size={15} className="directional" />
            </Link>
          </div>
        </nav>
        <div className="veyra-public-actions">
          <Preferences />
          {accountEntry()}
          <Link
            className="veyra-public-console veyra-public-desktop-console"
            to="/console"
          >
            {text("进入控制台", "Open console", "لوحة التحكم")}
            <ArrowUpRight size={15} className="directional" />
          </Link>
          <button
            ref={menuButton}
            type="button"
            className="veyra-public-menu"
            aria-controls={menuId}
            aria-expanded={menuOpen}
            aria-label={
              menuOpen
                ? text("收起导航", "Close navigation", "إغلاق التنقل")
                : text("展开导航", "Open navigation", "فتح التنقل")
            }
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>
    </header>
  );
}
export function Preferences() {
  const { t } = useTranslation();
  const { language, setLanguage, theme, setTheme } = usePreferences();
  const supported = usePreferences((state) => state.supportedLanguages);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const languageWrite = useRef(false);
  async function changeLanguage(value: string) {
    if (languageWrite.current) return;
    const owner = useSystemAccess.getState().session;
    if (owner.accountId === null) {
      setLanguage(value as Language);
      return;
    }
    languageWrite.current = true;
    setSavingLanguage(true);
    try {
      await apiPut("/api/user/self", { language: value });
      if (useSystemAccess.getState().session.epoch === owner.epoch)
        setLanguage(value as Language);
    } catch {
      if (useSystemAccess.getState().session.epoch === owner.epoch)
        toast.error(
          language === "zh"
            ? "无法保存语言偏好，请重试。"
            : language === "ar"
              ? "تعذر حفظ اللغة المفضلة. حاول مجددًا."
              : "Unable to save your language preference. Please retry.",
        );
    } finally {
      languageWrite.current = false;
      setSavingLanguage(false);
    }
  }
  return (
    <div className="product-preferences">
      <Globe className="preference-globe" size={16} aria-hidden="true" />
      <Select
        label={t("language")}
        value={language}
        onChange={changeLanguage}
        disabled={savingLanguage}
        options={[
          { value: "en", label: "English" },
          { value: "zh", label: "中文" },
          { value: "ar", label: "العربية" },
          { value: "ko", label: "한국어" },
        ].filter((option) => supported.includes(option.value as Language))}
      />
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setTheme(theme === "light" ? "dark" : "light")}
        aria-label={t("theme")}
      >
        {theme === "light" ? <Moon /> : <Sun />}
      </Button>
    </div>
  );
}
export function PreviewNote({ controls }: { controls?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="preview-note">
      <span>
        <i />
        {t("pPreview")}
      </span>
      <div className="preview-actions">
        {controls}
        <Link to="/design-system">
          {t("pSystem")}
          <ArrowRight className="directional" size={13} />
        </Link>
      </div>
    </div>
  );
}
export function Quickstart({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      size="wide"
      open={open}
      onOpenChange={onOpenChange}
      title={t("pQuickstartTitle")}
      description={t("pQuickstartBody")}
      footer={
        <Button variant="primary" asChild>
          <Link
            to="/preview/console/playground"
            onClick={() => onOpenChange(false)}
          >
            {t("pGoPlayground")}
            <ArrowRight className="directional" />
          </Link>
        </Button>
      }
    >
      <ol className="quickstart-steps">
        {["pGuideStep1", "pGuideStep2", "pGuideStep3"].map((k, i) => (
          <li key={k}>
            <span>{String(i + 1).padStart(2, "0")}</span>
            <b>{t(k)}</b>
          </li>
        ))}
      </ol>
      <CodeExample />
      <p className="product-fineprint">{t("pMockKey")}</p>
    </Modal>
  );
}
export function ProductSearch({
  shortcutDisabled = false,
}: {
  shortcutDisabled?: boolean;
}) {
  const { t } = useTranslation(),
    navigate = useNavigate();
  const role = useSystemAccess((s) => s.role);
  const language = usePreferences((s) => s.language);
  const text = (zh: string, en: string, ar: string) =>
    language === "zh" ? zh : language === "ar" ? ar : en;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [modelSearch, setModelSearch] = useState("");
  const query = search.trim();
  useEffect(() => {
    if (!open || !query) {
      setModelSearch("");
      return;
    }
    const timer = setTimeout(() => setModelSearch(query), 180);
    return () => clearTimeout(timer);
  }, [open, query]);
  const models = usePlazaModels(
    { q: modelSearch, page_size: 8 },
    open && !!modelSearch,
    true,
  );
  const searching = !!query && (query !== modelSearch || models.isPending);
  const modelResults =
    !query || searching || models.isError ? [] : (models.data?.items ?? []);
  const changeOpen = (value: boolean) => {
    setOpen(value);
    if (!value) setSearch("");
  };
  const focus = useFocusReturn();
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (e.defaultPrevented) return;
        e.preventDefault();
        if (
          shortcutDisabled ||
          (!open && document.querySelector('[aria-modal="true"]'))
        )
          return;
        changeOpen(!open);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, shortcutDisabled]);
  const go = (path: string) => {
    changeOpen(false);
    navigate(path, { state: productSearchState(path) });
  };
  return (
    <>
      <button
        className="product-search"
        aria-label={t("pSearch")}
        onClick={() => setOpen(true)}
      >
        <Search size={15} />
        <span>{t("pSearch")}</span>
        <kbd>
          {/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl+K"}
        </kbd>
      </button>
      <Dialog.Root open={open} onOpenChange={changeOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="command-modal" {...focus}>
            <Dialog.Title className="sr-only">{t("pSearch")}</Dialog.Title>
            <Dialog.Description className="sr-only">
              {t("pSearch")}
            </Dialog.Description>
            <Command label={t("pSearch")} shouldFilter={false}>
              <div className="command-input">
                <Search />
                <Command.Input
                  value={search}
                  onValueChange={setSearch}
                  placeholder={t("pSearch")}
                  aria-label={t("pSearch")}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("close")}
                  onClick={() => changeOpen(false)}
                >
                  <X />
                </Button>
              </div>
              <Command.List>
                {!searching && !models.isError && (
                  <Command.Empty>{t("pSearchEmpty")}</Command.Empty>
                )}
                <Command.Group heading={t("pWorkspaceSection")}>
                  {[
                    ["pOverview", "/console"],
                    ["navModels", "/models"],
                    ["navConnect", "/console/connect"],
                    ["navServiceQuality", "/console/quality"],

                    ["billingTitle", "/console/billing"],
                    ["pKeys", "/console/keys"],
                    ["pPlayground", "/console/playground"],
                    ["pUsage", "/console/usage/logs"],
                    ["pHome", "/"],
                  ]
                    .filter(([k, path]) =>
                      matchesProductPage(query, t(k), path),
                    )
                    .map(([k, path]) => (
                      <Command.Item
                        key={k}
                        value={`page:${path}`}
                        onSelect={() => go(path)}
                      >
                        {t(k)}
                        <ArrowRight className="directional" size={16} />
                      </Command.Item>
                    ))}
                </Command.Group>
                {isAdmin(role) && (
                  <Command.Group
                    heading={text(
                      "系统设置",
                      "System settings",
                      "إعدادات النظام",
                    )}
                  >
                    {[
                      [
                        text("标准模型", "Standard models", "النماذج القياسية"),
                        "/console/system/models",
                      ],
                      [
                        text("渠道管理", "Channels", "القنوات"),
                        "/console/system/channels",
                      ],
                      [
                        text("服务分组", "Service groups", "مجموعات الخدمة"),
                        "/console/system/groups",
                      ],
                    ]
                      .filter(([label, path]) =>
                        matchesProductPage(query, label, path),
                      )
                      .map(([label, path]) => (
                        <Command.Item
                          key={path}
                          value={`page:${path}`}
                          onSelect={() => go(path)}
                        >
                          {label}
                        </Command.Item>
                      ))}
                  </Command.Group>
                )}
                {canReadFinance(role) &&
                  matchesProductPage(
                    query,
                    text("财务概览", "Finance overview", "نظرة مالية"),
                    "/console/system/finance",
                  ) && (
                    <Command.Group heading={text("财务", "Finance", "المالية")}>
                      <Command.Item
                        value="page:finance"
                        onSelect={() => go("/console/system/finance")}
                      >
                        {text("财务概览", "Finance overview", "نظرة مالية")}
                      </Command.Item>
                    </Command.Group>
                  )}
                {searching && (
                  <p role="status" className="command-search-status">
                    {text(
                      "正在搜索模型…",
                      "Searching models…",
                      "جارٍ البحث عن النماذج…",
                    )}
                  </p>
                )}
                {!!query && !searching && models.isError && (
                  <div role="alert" className="command-search-status">
                    <p>
                      {text(
                        "暂时无法搜索模型，请重试。",
                        "Model search is unavailable. Retry.",
                        "تعذر البحث عن النماذج. حاول مجددًا.",
                      )}
                    </p>
                    <Button onClick={() => void models.refetch()}>
                      {text("重试", "Retry", "إعادة المحاولة")}
                    </Button>
                  </div>
                )}
                <Command.Group heading={t("pModels")}>
                  {modelResults.map((m) => (
                    <Command.Item
                      key={m.id}
                      value={`model:${m.id}`}
                      className="command-result"
                      onSelect={() => go(`/models/${encodeURIComponent(m.id)}`)}
                    >
                      <span>
                        <b>{m.name || m.id}</b>
                        {m.name && m.name !== m.id && <small>{m.id}</small>}
                      </span>
                    </Command.Item>
                  ))}
                  {!!query &&
                    !searching &&
                    !models.isError &&
                    (models.data?.total ?? 0) > modelResults.length && (
                      <Command.Item
                        value="models:all"
                        onSelect={() =>
                          go(`/models?q=${encodeURIComponent(query)}`)
                        }
                      >
                        {text(
                          "查看全部匹配模型",
                          "View all matching models",
                          "عرض جميع النماذج المطابقة",
                        )}
                      </Command.Item>
                    )}
                </Command.Group>
              </Command.List>
            </Command>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
