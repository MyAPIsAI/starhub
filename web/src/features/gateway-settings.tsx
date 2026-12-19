import { GatewayDraftGuard } from "./gateway-draft-guard";
import { GatewayHistory } from "./gateway-history";
import { Link, useSearchParams } from "react-router-dom";
import { RetainedSection } from "../components/retained-section";
import { ShieldCheck } from "lucide-react";
import { Button } from "../components/ui/button";
import { PageTabs } from "../components/page-tabs";
import { ExtensionPageHeader } from "../components/extension-page";
import {
  ROLE_ROOT,
  useSystemAccess,
  useSessionQueryIdentity,
} from "../lib/system-access";
import { useSettingsText } from "./settings-text";
import { GatewayLimits } from "./gateway-limits";
import { ChannelTrafficSettings } from "./channel-traffic";
import { UpstreamProtectionSettings } from "./upstream-protection";
import "./gateway-settings.css";

export function GatewaySettings({
  embedded = false,
}: { embedded?: boolean } = {}) {
  const role = useSystemAccess((state) => state.role);
  const identity = useSessionQueryIdentity();
  const { text } = useSettingsText();
  if (role !== ROLE_ROOT)
    return (
      <section className="gateway-settings gateway-panel">
        <ShieldCheck size={28} />
        <h1>
          {text(
            "需要超级管理员权限",
            "Root access required",
            "يلزم إذن المسؤول الأعلى",
          )}
        </h1>
        <p>
          {text(
            "请使用超级管理员账号访问网关配置。",
            "Sign in as root to manage gateway settings.",
            "سجّل الدخول كمسؤول أعلى لإدارة إعدادات البوابة.",
          )}
        </p>
        <Button asChild>
          <Link to="/console">
            {text("返回概览", "Back to overview", "العودة للنظرة العامة")}
          </Link>
        </Button>
      </section>
    );
  return (
    <GatewayDraftGuard key={JSON.stringify(identity)}>
      <GatewayWorkspace embedded={embedded} />
    </GatewayDraftGuard>
  );
}

function GatewayWorkspace({ embedded }: { embedded: boolean }) {
  const { text } = useSettingsText();
  const [params] = useSearchParams();
  const selected = params.get("tab") ?? "limits";
  const tabs = [
    ["limits", text("请求限流", "Request limits", "حدود الطلبات")],
    ["traffic", text("渠道流量分配", "Channel traffic", "توزيع حركة القنوات")],
    [
      "protection",
      text("重试与上游保护", "Retry and protection", "إعادة المحاولة والحماية"),
    ],
  ];
  tabs.push(["history", text("变更记录", "Change history", "سجل التغييرات")]);
  const active = tabs.some(([id]) => id === selected) ? selected : "limits";
  return (
    <div className="extension-page gateway-settings gateway-workspace">
      {!embedded && (
        <ExtensionPageHeader
          title={text("网关配置", "Gateway settings", "إعدادات البوابة")}
          description={text(
            "各类配置独立保存，请分别确认同步状态。",
            "Save each policy separately and check its synchronization status.",
            "احفظ كل سياسة بشكل مستقل وتحقق من حالة مزامنتها.",
          )}
        >
          <Button asChild variant="ghost">
            <Link to="/console/system/upstream">
              {text("上游运行状态", "Upstream health", "حالة المنبع")}
            </Link>
          </Button>
          <Button asChild>
            <Link to="/console/system/sync?ops=sync">
              {text(
                "配置同步",
                "Configuration synchronization",
                "مزامنة الإعدادات",
              )}
            </Link>
          </Button>
        </ExtensionPageHeader>
      )}
      <PageTabs
        label={text("网关配置分类", "Gateway sections", "أقسام البوابة")}
        items={tabs.map(([id, label]) => {
          const next = new URLSearchParams(params);
          next.set("tab", id);
          return {
            id,
            label,
            to: { search: next.toString() },
            active: active === id,
          };
        })}
      />
      {active === "history" && <GatewayHistory />}
      <RetainedSection active={active === "limits"}>
        <GatewayLimits />
      </RetainedSection>
      <RetainedSection active={active === "traffic"}>
        <ChannelTrafficSettings />
      </RetainedSection>
      <RetainedSection active={active === "protection"}>
        <UpstreamProtectionSettings />
      </RetainedSection>
    </div>
  );
}
