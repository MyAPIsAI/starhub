import {
  Activity,
  BarChart3,
  BookOpen,
  Boxes,
  FileClock,
  Globe,
  KeyRound,
  LayoutDashboard,
  Network,
  Puzzle,
  Scale,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  SquareTerminal,
  Ticket,
  UserRound,
  Users,
  Wallet,
  Megaphone,
  type LucideIcon,
} from "lucide-react";
import { isAdmin, ROLE_ROOT, type SystemRole } from "./system-access";
import type { Language } from "../config/placeholders";

export type NavigationLabel = readonly [string, string, string, string];
export type NavigationItem = {
  id: string;
  to: string;
  label: NavigationLabel;
  icon: LucideIcon;
  related?: string[];
  rootOnly?: boolean;
};
export type NavigationGroup = {
  id: string;
  label: NavigationLabel;
  items: NavigationItem[];
};

export function navigationText(
  label: NavigationLabel,
  language: Language,
): string {
  return label[
    language === "zh" ? 0 : language === "ar" ? 2 : language === "ko" ? 3 : 1
  ];
}

export const workspaceItems: NavigationItem[] = [
  {
    id: "overview",
    to: "/console",
    label: [
      "工作台概览",
      "Workspace overview",
      "نظرة مساحة العمل",
      "작업 공간 개요",
    ],
    icon: LayoutDashboard,
  },
  {
    id: "keys",
    to: "/console/keys",
    label: ["API Key（密钥）", "API keys", "مفاتيح API", "API 키"],
    icon: KeyRound,
  },
  {
    id: "playground",
    to: "/console/playground",
    label: ["调试台", "Playground", "ساحة التجربة", "플레이그라운드"],
    icon: SquareTerminal,
  },
  {
    id: "usage",
    to: "/console/usage",
    label: [
      "用量与明细",
      "Usage and records",
      "الاستخدام والسجلات",
      "사용량 및 기록",
    ],
    icon: Activity,
  },
  {
    id: "quality",
    to: "/console/quality",
    label: ["服务质量", "Service quality", "جودة الخدمة", "서비스 품질"],
    icon: ShieldCheck,
  },
  {
    id: "billing",
    to: "/console/billing",
    label: [
      "余额与充值",
      "Balance and top-up",
      "الرصيد والشحن",
      "잔액 및 충전",
    ],
    icon: Wallet,
  },
  {
    id: "account",
    to: "/console/account",
    label: ["账号中心", "Account center", "مركز الحساب", "계정 센터"],
    icon: UserRound,
  },
];

export const resourceItems: NavigationItem[] = [
  {
    id: "catalog",
    to: "/models",
    label: ["模型广场", "Model catalog", "ساحة النماذج", "모델 카탈로그"],
    icon: Boxes,
  },
  {
    id: "docs",
    to: "/docs",
    label: ["开发文档", "Documentation", "وثائق المطور", "개발 문서"],
    icon: BookOpen,
  },
  {
    id: "status",
    to: "/status",
    label: ["服务状态", "Service status", "حالة الخدمة", "서비스 상태"],
    icon: Activity,
  },
];

export const managementGroups: NavigationGroup[] = [
  {
    id: "business",
    label: ["经营", "Business", "الأعمال", "운영"],
    items: [
      {
        id: "analytics",
        to: "/console/system",
        label: ["运营看板", "Analytics", "لوحة العمليات", "운영 대시보드"],
        icon: BarChart3,
      },
      {
        id: "accounts",
        to: "/console/system/accounts",
        label: ["账号管理", "Accounts", "إدارة الحسابات", "계정 관리"],
        icon: Users,
      },
      {
        id: "finance",
        to: "/console/system/finance",
        label: [
          "账务对账",
          "Financial reconciliation",
          "المطابقة المالية",
          "재무 대사",
        ],
        icon: Scale,
      },
    ],
  },
  {
    id: "models",
    label: [
      "模型与资源",
      "Models and resources",
      "النماذج والموارد",
      "모델 및 리소스",
    ],
    items: [
      {
        id: "models",
        to: "/console/system/models",
        related: ["/console/system/catalog", "/console/system/pricing"],
        label: [
          "标准模型与价格",
          "Standard models and pricing",
          "النماذج القياسية والأسعار",
          "표준 모델 및 가격",
        ],
        icon: Boxes,
      },
      {
        id: "groups",
        to: "/console/system/groups",
        related: ["/console/system/admin-groups"],
        label: ["服务分组", "Service groups", "مجموعات الخدمة", "서비스 그룹"],
        icon: ShieldCheck,
      },
      {
        id: "channels",
        to: "/console/system/channels",
        related: [
          "/console/system/platform-channels",
          "/console/system/publication",
        ],
        label: [
          "渠道与投放",
          "Channels and placements",
          "القنوات والنشر",
          "채널 및 배포",
        ],
        icon: Network,
      },
    ],
  },
  {
    id: "operations",
    label: ["运维", "Operations", "العمليات", "시스템 운영"],
    items: [
      {
        id: "sync",
        to: "/console/system/sync",
        related: ["/console/system/upstream"],
        label: [
          "同步与路由状态",
          "Sync and routing status",
          "المزامنة وحالة التوجيه",
          "동기화 및 라우팅 상태",
        ],
        icon: SlidersHorizontal,
      },
      {
        id: "incidents",
        to: "/console/system/incidents",
        label: ["事件公告", "Incidents", "إعلانات الحوادث", "사건 공지"],
        icon: Megaphone,
      },
    ],
  },
  {
    id: "system",
    label: ["系统", "System", "النظام", "시스템"],
    items: [
      {
        id: "region",
        to: "/console/system/region",
        related: ["/console/system/configuration"],
        label: ["地区档案", "Region profiles", "ملفات المناطق", "지역 프로필"],
        icon: Globe,
      },
      {
        id: "audit",
        to: "/console/system/audit",
        label: ["审计日志", "Audit logs", "سجلات التدقيق", "감사 로그"],
        icon: FileClock,
      },
    ],
  },
  {
    id: "extensions",
    label: [
      "扩展管理",
      "Additional administration",
      "إدارة إضافية",
      "추가 관리",
    ],
    items: [
      {
        id: "redemption",
        to: "/console/system/redemption",
        label: ["兑换码", "Redemption codes", "رموز الاسترداد", "교환 코드"],
        icon: Ticket,
      },
      {
        id: "plugins",
        to: "/console/system/plugins",
        label: ["任务插件", "Task plugins", "إضافات المهام", "작업 플러그인"],
        icon: Puzzle,
      },
      {
        id: "gateway",
        to: "/console/system/gateway",
        rootOnly: true,
        label: [
          "网关配置",
          "Gateway settings",
          "إعدادات البوابة",
          "게이트웨이 설정",
        ],
        icon: Settings2,
      },
    ],
  },
];

export function navigationPath(path: string): string {
  return path.replace(/\/$/, "") || "/";
}

export function navigationItemActive(
  item: NavigationItem,
  pathname: string,
): boolean {
  const path = navigationPath(pathname);
  return [item.to, ...(item.related ?? [])].some(
    (to) =>
      path === to ||
      (to !== "/console" &&
        to !== "/console/system" &&
        path.startsWith(to + "/")),
  );
}

export function visibleManagementGroups(role: SystemRole): NavigationGroup[] {
  if (!isAdmin(role)) return [];
  return managementGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.rootOnly || role === ROLE_ROOT),
    }))
    .filter((group) => group.items.length);
}

// Shared console destinations match the reference; additional tools stay reachable.
export const systemItems: NavigationItem[] = [
  {
    ...managementGroups[0].items[0],
    icon: LayoutDashboard,
    label: ["运营概览", "Operations overview", "نظرة العمليات", "운영 개요"],
  },
  {
    ...managementGroups[0].items[1],
    icon: UserRound,
    label: [
      "账号管理与对账",
      "Accounts and reconciliation",
      "الحسابات والمطابقة",
      "계정 및 대사",
    ],
  },
  managementGroups[1].items[0],
  { ...managementGroups[1].items[1], icon: ShieldCheck },
  {
    ...managementGroups[1].items[2],
    icon: SquareTerminal,
    label: ["渠道资源", "Channel resources", "موارد القنوات", "채널 리소스"],
  },
  {
    id: "requests",
    to: "/console/system/requests",
    label: [
      "请求与尝试",
      "Requests and attempts",
      "الطلبات والمحاولات",
      "요청 및 시도",
    ],
    icon: Activity,
  },
  {
    ...managementGroups[2].items[0],
    label: [
      "运维与系统设置",
      "Operations and settings",
      "العمليات والإعدادات",
      "운영 및 시스템 설정",
    ],
  },
];
