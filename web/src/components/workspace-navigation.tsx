import { SidebarCollapsedContext } from "./sidebar-context";
import { useContext, useEffect, useId, useRef } from "react";
import { useSidebarPreferences } from "../lib/sidebar-preferences";
import { Link, useLocation } from "react-router-dom";
import { ChevronDown, Settings2, Scale } from "lucide-react";
import { usePreferences } from "../lib/preferences";
import { canReadFinance, isAdmin, useSystemAccess } from "../lib/system-access";
import { usePublicStatus } from "../lib/api/status";
import {
  navigationItemActive,
  navigationText,
  resourceItems,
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
  const text = (zh: string, en: string, ar: string, ko: string) =>
    navigationText([zh, en, ar, ko], language);
  const management =
    location.pathname === "/console/system" ||
    location.pathname.startsWith("/console/system/");
  const { workspaceOpen, expandedGroups, setWorkspaceOpen, setGroupOpen } =
    useSidebarPreferences();
  const prefix = useId();
  const root = useRef<HTMLDivElement>(null);
  const groups = account !== null ? visibleManagementGroups(role) : [];
  const activeGroup = groups.find((group) =>
    group.items.some((item) => navigationItemActive(item, location.pathname)),
  )?.id;
  useEffect(() => {
    if (activeGroup) setGroupOpen(activeGroup, true);
  }, [location.pathname, activeGroup, setGroupOpen]);
  const workspaceExpanded = workspaceOpen ?? !management;
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const nav = root.current?.closest("nav");
      const current = root.current?.querySelector<HTMLElement>(
        '[data-nav-item][aria-current="page"]',
      );
      if (!nav || !current || !current.getClientRects().length) return;
      const bounds = nav.getBoundingClientRect(),
        item = current.getBoundingClientRect();
      if (item.top < bounds.top + 8) nav.scrollTop -= bounds.top + 8 - item.top;
      else if (item.bottom > bounds.bottom - 8)
        nav.scrollTop += item.bottom - bounds.bottom + 8;
    });
    return () => cancelAnimationFrame(frame);
  }, [location.pathname, expandedGroups, workspaceExpanded, collapsed]);
  const label = (item: NavigationItem) => navigationText(item.label, language);
  const renderItem = (item: NavigationItem, nested = false) => {
    const active = navigationItemActive(item, location.pathname);
    const Icon = item.icon;
    return (
      <Link
        key={item.id}
        data-nav-item={item.id}
        className={`xy-nav-link ${nested ? "is-nested" : ""} ${active ? "is-active" : ""}`}
        to={item.to}
        title={collapsed ? label(item) : undefined}
        aria-label={collapsed ? label(item) : undefined}
        aria-current={active ? "page" : undefined}
      >
        <Icon size={16} />
        <span className="workspace-nav-text">{label(item)}</span>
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
        {management && !collapsed ? (
          <button
            className="workspace-group-toggle"
            aria-expanded={workspaceExpanded}
            aria-controls={`${prefix}-workspace`}
            onClick={() => setWorkspaceOpen(!workspaceExpanded)}
          >
            {text("工作空间", "Workspace", "مساحة العمل", "작업 공간")}
            <ChevronDown size={14} />
          </button>
        ) : (
          <span className="xy-nav-label">
            {text("工作空间", "Workspace", "مساحة العمل", "작업 공간")}
          </span>
        )}
        <div
          id={`${prefix}-workspace`}
          hidden={!collapsed && management && !workspaceExpanded}
        >
          {workspaceItems.map((item) => renderItem(item))}
        </div>
      </section>
      <section
        className="workspace-nav-section"
        aria-label={text("资源", "Resources", "الموارد", "리소스")}
      >
        <span className="xy-nav-label">
          {text("资源", "Resources", "الموارد", "리소스")}
        </span>
        {resourceItems.map((item) => renderItem(item))}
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
            aria-label={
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
      {account !== null && isAdmin(role) && (
        <section
          className="workspace-nav-section"
          aria-label={text(
            "平台管理",
            "Administration",
            "إدارة المنصة",
            "플랫폼 관리",
          )}
        >
          <span className="xy-nav-label">
            {text("平台管理", "Administration", "إدارة المنصة", "플랫폼 관리")}
          </span>
          <Link
            data-administration-entry
            title={
              collapsed
                ? text(
                    "平台管理",
                    "Administration",
                    "إدارة المنصة",
                    "플랫폼 관리",
                  )
                : undefined
            }
            aria-label={
              collapsed
                ? text(
                    "平台管理",
                    "Administration",
                    "إدارة المنصة",
                    "플랫폼 관리",
                  )
                : undefined
            }
            className={`xy-nav-link ${management ? "is-area-active" : ""}`}
            aria-current={management ? "location" : undefined}
            to="/console/system"
          >
            <Settings2 size={16} />
            <span className="workspace-nav-text">
              {text(
                "平台管理",
                "Administration",
                "إدارة المنصة",
                "플랫폼 관리",
              )}
            </span>
            <small className="workspace-admin-badge">
              {text("管理员", "Admin", "مسؤول", "관리자")}
            </small>
          </Link>
          {management &&
            groups.map((group) => (
              <section key={group.id} data-nav-group={group.id}>
                {!collapsed && (
                  <button
                    className="workspace-group-toggle"
                    aria-expanded={expandedGroups.includes(group.id)}
                    aria-controls={`${prefix}-${group.id}`}
                    onClick={() =>
                      setGroupOpen(group.id, !expandedGroups.includes(group.id))
                    }
                  >
                    {navigationText(group.label, language)}
                    <ChevronDown size={12} />
                  </button>
                )}
                <div
                  id={`${prefix}-${group.id}`}
                  hidden={!collapsed && !expandedGroups.includes(group.id)}
                >
                  {group.items.map((item) => renderItem(item, true))}
                </div>
              </section>
            ))}
        </section>
      )}
    </div>
  );
}
