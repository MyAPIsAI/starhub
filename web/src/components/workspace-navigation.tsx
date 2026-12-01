import { Link, useLocation } from "react-router-dom";
import { Settings2, Scale } from "lucide-react";
import { usePreferences } from "../lib/preferences";
import { canReadFinance, isAdmin, useSystemAccess } from "../lib/system-access";
import { usePublicStatus } from "../lib/api/status";
import { navigationItemActive, navigationText, resourceItems, visibleManagementGroups, workspaceItems, type NavigationItem } from "../lib/workspace-navigation";

export function WorkspaceNavigation({keyWarningCount=0}:{keyWarningCount?:number}) {
  const language=usePreferences(s=>s.language);
  const role=useSystemAccess(s=>s.role);
  const account=useSystemAccess(s=>s.session.accountId);
  const location=useLocation();
  const status=usePublicStatus();
  const text=(zh:string,en:string,ar:string,ko:string)=>navigationText([zh,en,ar,ko],language);
  const management=location.pathname==="/console/system"||location.pathname.startsWith("/console/system/");
  const label=(item:NavigationItem)=>navigationText(item.label,language);
  const renderItem=(item:NavigationItem,nested=false)=>{
    const active=navigationItemActive(item,location.pathname);
    const Icon=item.icon;
    return <Link key={item.id} data-nav-item={item.id} className={`xy-nav-link ${nested?"is-nested":""} ${active?"is-active":""}`} to={item.to} aria-current={active?"page":undefined}>
      <Icon size={16}/><span className="workspace-nav-text">{label(item)}</span>
      {item.id==="keys"&&keyWarningCount>0&&<span className="xy-nav-badge">{keyWarningCount}</span>}
      {item.id==="status"&&<span className="workspace-status-dot" data-state={status.isError?"unknown":status.data?.state??"unknown"} aria-label={status.isError||!status.data||status.data.state==='unknown'?text("状态未知","Status unknown","الحالة غير معروفة","상태 알 수 없음"):status.data.state==='operational'?text("服务正常","Operational","الخدمة تعمل","정상 운영"):text("服务受影响","Service affected","الخدمة متأثرة","서비스 영향 있음")}/>}
    </Link>;
  };
  return <>
    <section className="workspace-nav-section" aria-label={text("工作空间","Workspace","مساحة العمل","작업 공간")}>
      <span className="xy-nav-label">{text("工作空间","Workspace","مساحة العمل","작업 공간")}</span>
      {workspaceItems.map(item=>renderItem(item))}
    </section>
    <section className="workspace-nav-section" aria-label={text("资源","Resources","الموارد","리소스")}>
      <span className="xy-nav-label">{text("资源","Resources","الموارد","리소스")}</span>
      {resourceItems.map(item=>renderItem(item))}
      {account!==null&&canReadFinance(role)&&!isAdmin(role)&&<Link className="xy-nav-link" to="/finance"><Scale size={16}/><span className="workspace-nav-text">{text("财务概览","Finance overview","نظرة مالية","재무 개요")}</span></Link>}
    </section>
    {account!==null&&isAdmin(role)&&<section className="workspace-nav-section" aria-label={text("平台管理","Administration","إدارة المنصة","플랫폼 관리")}>
      <span className="xy-nav-label">{text("平台管理","Administration","إدارة المنصة","플랫폼 관리")}</span>
      <Link data-administration-entry className={`xy-nav-link ${management?"is-area-active":""}`} aria-current={management?"location":undefined} to="/console/system"><Settings2 size={16}/><span className="workspace-nav-text">{text("平台管理","Administration","إدارة المنصة","플랫폼 관리")}</span><small className="workspace-admin-badge">{text("管理员","Admin","مسؤول","관리자")}</small></Link>
      {management&&visibleManagementGroups(role).map(group=><section key={group.id} data-nav-group={group.id}>
        <span className="xy-nav-label">{navigationText(group.label,language)}</span>
        {group.items.map(item=>renderItem(item,true))}
      </section>)}
    </section>}
  </>;
}
