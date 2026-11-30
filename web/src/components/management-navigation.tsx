import { workspaceManagementPaths } from "../lib/workspace-routes";
import { Link, useLocation } from "react-router-dom";
import { adminDestination, adminTabForPath, legacyAdminTab, type AdminTab } from "../lib/admin-routes";
import { usePreferences } from "../lib/preferences";
import { ROLE_ROOT, useSystemAccess } from "../lib/system-access";
import { Activity, LayoutDashboard, Settings, ArrowLeft } from "lucide-react";

export function ManagementNavigation() {
  const language=usePreferences(s=>s.language);
  const text=(zh:string,en:string,ar:string)=>language==="zh"?zh:language==="ar"?ar:en;
  const role=useSystemAccess(s=>s.role);
  const location=useLocation();
  const active=location.pathname.startsWith("/admin") ? legacyAdminTab(location.search,location.hash) : adminTabForPath(location.pathname);
  const groups: {label:string; items:[AdminTab,string][]}[] = [
    {label:text("经营", "Business", "الأعمال"),items:[["analytics",text("运营看板", "Analytics", "التحليلات")],["customers",text("账号管理", "Accounts", "الحسابات")],["finance",text("财务", "Finance", "المالية")],["redemption",text("兑换码", "Redemption", "رموز الاسترداد")]]},
    {label:text("模型与资源", "Models and resources", "النماذج والموارد"),items:[["models",text("模型目录", "Model metadata", "بيانات النماذج")],["pricing",text("资源定价", "Resource pricing", "تسعير الموارد")],["channels",text("平台渠道", "Platform channels", "قنوات المنصة")],["groups",text("后台分组", "Admin groups", "مجموعات الإدارة")],["publication",text("资源投放", "Publication", "نشر الموارد")],["plugins",text("任务插件", "Task plugins", "إضافات المهام")]]},
    {label:text("运维与系统", "Operations and system", "العمليات والنظام"),items:[["incidents",text("事件管理", "Incidents", "الحوادث")],["configuration",text("平台设置", "Configuration", "الإعدادات")],["audit",text("审计日志", "Audit", "التدقيق")]]},
  ];
  return <>
    <Link className="xy-nav-link" to="/console"><ArrowLeft size={18}/>{text("客户工作台", "Customer workspace", "مساحة عمل العميل")}</Link>
    {groups.map(group=><div key={group.label}><span className="xy-nav-label xy-nav-divider">{group.label}</span>{group.items.map(([id,label])=><Link key={id} className={`xy-nav-link ${active===id?"is-active":""}`} aria-current={active===id?"page":undefined} to={adminDestination(id,{search:""})}><LayoutDashboard size={17}/><span>{label}</span></Link>)}</div>)}
    <span className="xy-nav-label xy-nav-divider">{text("工作台管理", "Workspace management", "إدارة مساحة العمل")}</span>
    {[["/console/model-pricing",text("标准模型与价格", "Standard models", "النماذج القياسية")],["/console/service-groups",text("服务分组", "Service groups", "مجموعات الخدمة")],["/console/channels",text("渠道管理", "Channels", "القنوات")]].map(([legacy,label])=>{const path=workspaceManagementPaths[legacy.replace("/console/","")] ?? legacy;return <Link key={path} className={`xy-nav-link ${location.pathname===path?"is-active":""}`} aria-current={location.pathname===path?"page":undefined} to={path}><Settings size={17}/>{label}</Link>;})}
    <span className="xy-nav-label xy-nav-divider">{text("网关运维", "Gateway operations", "عمليات البوابة")}</span>
    {[["/console/system/upstream",text("上游运行状态", "Upstream health", "حالة المنبع")],["/console/system/sync",text("配置同步", "Synchronization", "المزامنة")],...(role===ROLE_ROOT?[["/console/system/gateway",text("网关配置", "Gateway settings", "إعدادات البوابة")]]:[])].map(([path,label])=><Link key={path} className={`xy-nav-link ${location.pathname===path?"is-active":""}`} aria-current={location.pathname===path?"page":undefined} to={path}><Activity size={17}/>{label}</Link>)}
  </>;
}
