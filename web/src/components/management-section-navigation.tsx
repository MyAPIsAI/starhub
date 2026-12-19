import { useLocation } from "react-router-dom";
import { PageTabs } from "./page-tabs";
import { usePreferences } from "../lib/preferences";
import { isAdmin, useSystemAccess } from "../lib/system-access";
import {
  managementGroups,
  navigationItemActive,
  navigationText,
  type NavigationLabel,
} from "../lib/workspace-navigation";

const sections: Record<string, { to: string; label: NavigationLabel }[]> = {
  models: [
    {
      to: "/console/system/models",
      label: [
        "标准模型与价格",
        "Standard models and pricing",
        "النماذج القياسية والأسعار",
        "표준 모델 및 가격",
      ],
    },
    {
      to: "/console/system/catalog",
      label: [
        "模型目录",
        "Model metadata",
        "بيانات النماذج",
        "모델 메타데이터",
      ],
    },
    {
      to: "/console/system/pricing",
      label: ["资源定价", "Resource pricing", "تسعير الموارد", "리소스 가격"],
    },
  ],
  groups: [
    {
      to: "/console/system/groups",
      label: ["服务分组", "Service groups", "مجموعات الخدمة", "서비스 그룹"],
    },
    {
      to: "/console/system/admin-groups",
      label: [
        "后台分组管理",
        "Administrative group controls",
        "إدارة مجموعات الخلفية",
        "관리 그룹 설정",
      ],
    },
  ],
  channels: [
    {
      to: "/console/system/channels",
      label: [
        "渠道与投放",
        "Channels and placements",
        "القنوات والنشر",
        "채널 및 배포",
      ],
    },
    {
      to: "/console/system/platform-channels",
      label: ["平台渠道", "Platform channels", "قنوات المنصة", "플랫폼 채널"],
    },
    {
      to: "/console/system/publication",
      label: ["资源投放", "Resource publication", "نشر الموارد", "리소스 배포"],
    },
  ],
  sync: [
    {
      to: "/console/system/sync",
      label: [
        "配置同步",
        "Configuration sync",
        "مزامنة الإعدادات",
        "설정 동기화",
      ],
    },
    {
      to: "/console/system/upstream",
      label: [
        "上游与路由状态",
        "Upstream and routing status",
        "حالة المنبع والتوجيه",
        "업스트림 및 라우팅 상태",
      ],
    },
  ],
  region: [
    {
      to: "/console/system/region",
      label: ["地区档案", "Region profiles", "ملفات المناطق", "지역 프로필"],
    },
    {
      to: "/console/system/configuration",
      label: [
        "原平台设置",
        "Legacy platform settings",
        "إعدادات المنصة السابقة",
        "기존 플랫폼 설정",
      ],
    },
  ],
};

export function ManagementSectionNavigation() {
  const { pathname } = useLocation();
  const role = useSystemAccess((s) => s.role);
  const language = usePreferences((s) => s.language);
  const item = managementGroups
    .flatMap((group) => group.items)
    .find((item) => navigationItemActive(item, pathname));
  const entries = item && sections[item.id];
  if (
    !isAdmin(role) ||
    !entries ||
    [
      "/console/system/channels",
      "/console/system/models",
      "/console/system/groups",
      "/console/system/sync",
      "/console/system/region",
    ].includes(pathname.replace(/\/$/, ""))
  )
    return null;
  return (
    <div className="management-section-navigation">
      <PageTabs
        label={navigationText(item.label, language)}
        items={entries.map((entry) => ({
          id: entry.to,
          to: entry.to,
          label: navigationText(entry.label, language),
          active: pathname.replace(/\/$/, "") === entry.to,
        }))}
      />
    </div>
  );
}
