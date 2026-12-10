import { SidebarCollapsedContext, useDesktopSidebar } from "./sidebar-context";
import { ConsoleTimeZone } from "./console-time";
import "./console-time.css";
import { useSidebarPreferences } from "../lib/sidebar-preferences";
import { ManagementSectionNavigation } from "./management-section-navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Menu, X, Wallet, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { ProductBrand, ProductSearch, Preferences } from "./product-shell";
import { usePreferences } from "../lib/preferences";
import { useSystemAccess, sessionUsername } from "../lib/system-access";
import { useSpendableWallet } from "../lib/api/money-wallet";
import { formatMoney } from "../lib/money";
import "./console-redesign.css";
import "./workspace-layout.css";

export function WorkspaceLayout({
  title,
  navigation,
  children,
  management = false,
}: {
  title: ReactNode;
  navigation: ReactNode;
  children: ReactNode;
  management?: boolean;
}) {
  const language = usePreferences((s) => s.language);
  const text = (zh: string, en: string, ar: string, ko: string) =>
    language === "zh"
      ? zh
      : language === "ar"
        ? ar
        : language === "ko"
          ? ko
          : en;
  const session = useSystemAccess((s) => s.session);
  const username =
    sessionUsername(session) ?? text("账号中心", "Account", "الحساب", "계정");
  const wallet = useSpendableWallet();
  const [open, setOpen] = useState(false);
  const desktop = useDesktopSidebar();
  const preference = useSidebarPreferences((s) => s.collapsed);
  const setCollapsed = useSidebarPreferences((s) => s.setCollapsed);
  const collapsed = desktop && preference;
  useEffect(() => {
    if (desktop) setOpen(false);
  }, [desktop]);
  const toggle = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const changeCollapsed = (value: boolean) => {
    setCollapsed(value);
    requestAnimationFrame(() =>
      sidebar.current
        ?.querySelector<HTMLButtonElement>(
          value ? ".xy-sidebar-expand" : ".xy-sidebar-collapse",
        )
        ?.focus(),
    );
  };
  const location = useLocation();
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => toggle.current?.focus());
  };
  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);
  useEffect(() => {
    if (body.current) body.current.inert = open;
    const previousOverflow = document.body.style.overflow;
    if (open) document.body.style.overflow = "hidden";
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        requestAnimationFrame(() => toggle.current?.focus());
      }
    };
    if (open) document.addEventListener("keydown", escape);
    if (open) sidebar.current?.querySelector<HTMLElement>("a, button")?.focus();
    return () => {
      document.removeEventListener("keydown", escape);
      if (body.current) body.current.inert = false;
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);
  return (
    <SidebarCollapsedContext.Provider value={collapsed}>
      <div
        className="console-preview xy-console myapis-workspace"
        data-management={management}
        data-sidebar-collapsed={collapsed}
      >
        {open && (
          <button
            className="xy-sidebar-shade"
            aria-label={text(
              "关闭导航",
              "Close navigation",
              "إغلاق التنقل",
              "탐색 닫기",
            )}
            onClick={close}
          />
        )}
        <aside
          ref={sidebar}
          role={open ? "dialog" : undefined}
          aria-modal={open ? true : undefined}
          aria-label={text(
            "工作台导航",
            "Workspace navigation",
            "تنقل مساحة العمل",
            "작업 공간 탐색",
          )}
          className={`xy-sidebar ${open ? "is-open" : ""}`}
          onKeyDown={(event) => {
            if (!open) return;
            if (event.key === "Escape") {
              event.preventDefault();
              close();
            }
            if (event.key === "Tab") {
              const items = Array.from(
                sidebar.current?.querySelectorAll<HTMLElement>(
                  'a[href], button:not([disabled]), [tabindex="0"]',
                ) ?? [],
              ).filter((el) => el.getClientRects().length);
              const first = items[0],
                last = items.at(-1);
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
              }
            }
          }}
        >
          <div className="xy-sidebar-brand">
            <ProductBrand compact />
            <button
              className="xy-sidebar-collapse"
              aria-label={text(
                "收起侧栏",
                "Collapse sidebar",
                "طي الشريط الجانبي",
                "사이드바 접기",
              )}
              onClick={() => changeCollapsed(true)}
            >
              <PanelLeftClose size={16} />
            </button>
            <button
              className="xy-mobile-close"
              aria-label={text(
                "关闭导航",
                "Close navigation",
                "إغلاق التنقل",
                "탐색 닫기",
              )}
              onClick={close}
            >
              <X size={18} />
            </button>
          </div>
          <nav
            className="xy-sidebar-nav"
            aria-label={text(
              "工作台导航",
              "Workspace navigation",
              "تنقل مساحة العمل",
              "작업 공간 탐색",
            )}
          >
            {navigation}
          </nav>
          <button
            className="xy-sidebar-expand"
            aria-label={text(
              "展开侧栏",
              "Expand sidebar",
              "توسيع الشريط الجانبي",
              "사이드바 펼치기",
            )}
            onClick={() => changeCollapsed(false)}
          >
            <PanelLeftOpen size={16} />
          </button>
          <div className="xy-sidebar-bottom">
            <Link
              className="xy-profile"
              to="/console/account"
              aria-label={collapsed ? username : undefined}
              title={collapsed ? username : undefined}
            >
              <span className="xy-profile-avatar" aria-hidden="true">
                {Array.from(username).slice(0, 2).join("").toUpperCase()}
              </span>
              <div>
                <strong>{username}</strong>
                <small>
                  {text(
                    management ? "平台管理员" : "账号中心",
                    management ? "Platform administrator" : "Account center",
                    management ? "مسؤول المنصة" : "مركز الحساب",
                    management ? "플랫폼 관리자" : "계정 센터",
                  )}
                </small>
              </div>
            </Link>
          </div>
        </aside>
        <div ref={body} className="xy-workspace-body">
          <header className="xy-topbar">
            <div className="workspace-topbar-leading">
              <div className="xy-breadcrumb">
                <button
                  ref={toggle}
                  className="xy-menu-toggle"
                  aria-expanded={open}
                  aria-label={text(
                    "打开导航",
                    "Open navigation",
                    "افتح التنقل",
                    "탐색 열기",
                  )}
                  onClick={() => setOpen(true)}
                >
                  <Menu size={20} />
                </button>
                <Link to={management ? "/console/system" : "/console"}>
                  {management
                    ? text(
                        "平台管理",
                        "Administration",
                        "إدارة المنصة",
                        "플랫폼 관리",
                      )
                    : text("工作空间", "Workspace", "مساحة العمل", "작업 공간")}
                </Link>
                <span
                  className="workspace-breadcrumb-separator"
                  aria-hidden="true"
                >
                  /
                </span>
                <strong>{title}</strong>
              </div>
              <ProductSearch />
            </div>
            <div className="xy-topbar-actions">
              {!management && (
                <Link className="workspace-wallet" to="/console/billing">
                  <Wallet size={15} />
                  <span>
                    {wallet.data && !wallet.error
                      ? formatMoney(wallet.data.balance_nano, "total")
                      : "—"}
                  </span>
                  <b>{text("充值", "Top up", "شحن", "충전")}</b>
                </Link>
              )}
              <Preferences />
            </div>
          </header>
          <ManagementSectionNavigation />
          <div className="console-time-context">
            <ConsoleTimeZone />
          </div>
          {children}
        </div>
      </div>
    </SidebarCollapsedContext.Provider>
  );
}
