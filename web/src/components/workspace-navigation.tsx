import { SidebarCollapsedContext } from "./sidebar-context";
import { useContext, useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { Scale } from "lucide-react";
import { usePreferences } from "../lib/preferences";
import {
  canReadFinance,
  isAdmin,
  ROLE_ROOT,
  useSystemAccess,
} from "../lib/system-access";
import { usePublicStatus } from "../lib/api/status";
import {
  navigationItemActive,
  navigationText,
  resourceItems,
  systemItems,
  visibleManagementGroups,
  workspaceItems,
  type NavigationItem,
} from "../lib/workspace-navigation";

export function WorkspaceNavigation({
  keyWarningCount = 0,
}: {
  keyWarningCount?: number;
}) {
  const collapsed = useContext(SidebarCollapsedContext);
  const language = usePreferences((s) => s.language);
  const role = useSystemAccess((s) => s.role);
  const account = useSystemAccess((s) => s.session.accountId);
  const location = useLocation();
  const status = usePublicStatus();
  const root = useRef<HTMLDivElement>(null);
  const text = (zh: string, en: string, ar: string, ko: string) =>
    navigationText([zh, en, ar, ko], language);
  const administrator = account !== null && isAdmin(role);
  const extras = visibleManagementGroups(role)
    .flatMap((g) => g.items)
    .filter((item) => !systemItems.some((primary) => primary.id === item.id));
  useEffect(() => {
    const nav = root.current?.closest("nav");
    const current = root.current?.querySelector<HTMLElement>(
      '[data-nav-item][aria-current="page"]',
    );
    if (!nav || !current) return;
    const bounds = nav.getBoundingClientRect(),
      item = current.getBoundingClientRect();
    if (item.top < bounds.top) nav.scrollTop -= bounds.top - item.top;
    else if (item.bottom > bounds.bottom)
      nav.scrollTop += item.bottom - bounds.bottom;
  }, [location.pathname, collapsed]);
  const renderItem = (item: NavigationItem) => {
    const label = navigationText(item.label, language);
    const Icon = item.icon;
    return (
      <Link
        key={item.id}
        data-nav-item={item.id}
        className={`xy-nav-link ${navigationItemActive(item, location.pathname) ? "is-active" : ""}`}
        to={item.to}
        state={resourceItems.includes(item) ? { inConsole: true } : undefined}
        title={collapsed ? label : undefined}
        aria-label={collapsed ? label : undefined}
        aria-current={
          navigationItemActive(item, location.pathname) ? "page" : undefined
        }
      >
        <Icon size={16} />
        <span className="workspace-nav-text">{label}</span>
        {item.id === "keys" && keyWarningCount > 0 && (
          <span className="xy-nav-badge">{keyWarningCount}</span>
        )}
        {item.id === "status" && (
          <span
            className="workspace-status-dot"
            role="img"
            data-state={
              status.isError ? "unknown" : (status.data?.state ?? "unknown")
            }
            aria-label={
              status.isError || !status.data || status.data.state === "unknown"
                ? text(
                    "状态未知",
                    "Status unknown",
                    "الحالة غير معروفة",
                    "상태 알 수 없음",
                  )
                : status.data.state === "operational"
                  ? text("服务正常", "Operational", "الخدمة تعمل", "정상 운영")
                  : text(
                      "服务受影响",
                      "Service affected",
                      "الخدمة متأثرة",
                      "서비스 영향 있음",
                    )
            }
          />
        )}
      </Link>
    );
  };
  return (
    <div ref={root} className="workspace-navigation-tree">
      <section
        className="workspace-nav-section"
        aria-label={text("工作空间", "Workspace", "مساحة العمل", "작업 공간")}
      >
        <span className="xy-nav-label">
          {text("工作空间", "Workspace", "مساحة العمل", "작업 공간")}
        </span>
        {workspaceItems.map(renderItem)}
      </section>
      {administrator && (
        <section
          className="workspace-nav-section"
          data-system-navigation
          aria-label={text(
            "系统管理",
            "System administration",
            "إدارة النظام",
            "시스템 관리",
          )}
        >
          <div className="workspace-system-label">
            <span className="xy-nav-label">
              {text(
                "系统管理",
                "System administration",
                "إدارة النظام",
                "시스템 관리",
              )}
            </span>
            <small className="workspace-admin-badge">
              {role === ROLE_ROOT
                ? text(
                    "超级管理员",
                    "Super admin",
                    "المسؤول الرئيسي",
                    "최고 관리자",
                  )
                : text("管理员", "Admin", "مسؤول", "관리자")}
            </small>
          </div>
          {systemItems.map(renderItem)}
        </section>
      )}
      <section
        className="workspace-nav-section"
        aria-label={text("资源", "Resources", "الموارد", "리소스")}
      >
        <span className="xy-nav-label">
          {text("资源", "Resources", "الموارد", "리소스")}
        </span>
        {resourceItems.map(renderItem)}
        {account !== null && canReadFinance(role) && !isAdmin(role) && (
          <Link
            className="xy-nav-link"
            to="/finance"
            title={
              collapsed
                ? text(
                    "财务概览",
                    "Finance overview",
                    "نظرة مالية",
                    "재무 개요",
                  )
                : undefined
            }
          >
            <Scale size={16} />
            <span className="workspace-nav-text">
              {text("财务概览", "Finance overview", "نظرة مالية", "재무 개요")}
            </span>
          </Link>
        )}
      </section>
      {administrator && (
        <section
          className="workspace-nav-section"
          data-management-extras
          aria-label={text(
            "扩展管理",
            "Additional administration",
            "إدارة إضافية",
            "추가 관리",
          )}
        >
          <span className="xy-nav-label">
            {text(
              "扩展管理",
              "Additional administration",
              "إدارة إضافية",
              "추가 관리",
            )}
          </span>
          {extras.map(renderItem)}
        </section>
      )}
    </div>
  );
}
