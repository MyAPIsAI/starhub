import { Link, useLocation } from "react-router-dom";
import { ProductBrand } from "./product-shell";
import { usePreferences } from "../lib/preferences";
import { useRegionRuntime } from "../lib/region-runtime";
import "./public-footer.css";

export function PublicFooter() {
  const brand = useRegionRuntime((s) => s.policy);
  const { pathname } = useLocation();
  const language = usePreferences((s) => s.language);
  const text = (zh: string, en: string, ar: string, ko: string) =>
    language === "zh"
      ? zh
      : language === "ar"
        ? ar
        : language === "ko"
          ? ko
          : en;
  if (!(
    [
      "/",
      "/preview/home",
      "/login",
      "/register",
      "/forgot-password",
      "/models",
      "/docs",
      "/status",
    ].includes(pathname) ||
    pathname.startsWith("/models/") ||
    pathname.startsWith("/docs/") ||
    pathname.startsWith("/legal/")
  ))
    return null;
  const groups = [
    {
      title: text("产品", "Product", "المنتج", "제품"),
      links: [
        ["/models", text("模型广场", "Models", "النماذج", "모델")],
        [
          "/status",
          text("服务状态", "Service status", "حالة الخدمة", "서비스 상태"),
        ],
        [
          "/console",
          text("客户工作台", "Workspace", "مساحة العمل", "작업 공간"),
        ],
      ],
    },
    {
      title: text("开发者", "Developers", "المطورون", "개발자"),
      links: [
        ["/docs", text("快速开始", "Quickstart", "البدء السريع", "빠른 시작")],
        [
          "/docs?article=protocols",
          text(
            "协议与模型",
            "Protocols and models",
            "البروتوكولات والنماذج",
            "프로토콜 및 모델",
          ),
        ],
        [
          "/docs?article=routing",
          text(
            "授权与路由",
            "Access and routing",
            "الصلاحيات والتوجيه",
            "권한 및 라우팅",
          ),
        ],
        [
          "/docs?article=billing",
          text("计费规则", "Billing", "الفوترة", "요금 안내"),
        ],
      ],
    },
    {
      title: text("平台说明", "Platform", "المنصة", "플랫폼"),
      links: [
        ["/legal/terms", text("服务条款", "Terms", "الشروط", "이용 약관")],
        [
          "/legal/privacy",
          text("隐私政策", "Privacy", "الخصوصية", "개인정보 처리방침"),
        ],
      ],
    },
  ];
  return (
    <footer className="myapis-footer">
      <div className="myapis-footer-main">
        <div className="myapis-footer-brand">
          <ProductBrand />
          <p>Connect once. Build with the AI models you choose.</p>
        </div>
        {groups.map((group) => (
          <nav key={group.title} aria-label={group.title}>
            <strong>{group.title}</strong>
            {group.links.map(([to, label]) => (
              <Link key={to} to={to}>
                {label}
              </Link>
            ))}
          </nav>
        ))}
      </div>
      <div className="myapis-footer-bottom">
        <span>
          © {new Date().getFullYear()} {brand?.brand_name ?? "MyAPIs"}
        </span>
        <span>
          {text(
            "实际可用模型、价格与服务状态以当前配置为准。",
            "Model availability, prices and service status follow the current configuration.",
            "يعتمد توفر النماذج والأسعار وحالة الخدمة على الإعدادات الحالية.",
            "모델 가용성, 가격 및 서비스 상태는 현재 설정을 따릅니다.",
          )}
        </span>
      </div>
    </footer>
  );
}
