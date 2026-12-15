export const adminTabs = [
  "customers",
  "models",
  "analytics",
  "pricing",
  "channels",
  "configuration",
  "region",
  "groups",
  "publication",
  "incidents",
  "audit",
  "redemption",
  "finance",
  "plugins",
] as const;
export type AdminTab = (typeof adminTabs)[number];

// Each entry is enabled only when its existing page has been migrated.
export const adminPaths: Partial<Record<AdminTab, string>> = {
  analytics: "/console/system",
  finance: "/console/system/finance",
  redemption: "/console/system/redemption",
  audit: "/console/system/audit",
  incidents: "/console/system/incidents",
  configuration: "/console/system/configuration",
  region: "/console/system/region",
  plugins: "/console/system/plugins",
  publication: "/console/system/publication",
  groups: "/console/system/admin-groups",
  channels: "/console/system/platform-channels",
  pricing: "/console/system/pricing",
  models: "/console/system/catalog",
  customers: "/console/system/accounts",
};

export function adminTabForPath(pathname: string): AdminTab | undefined {
  const path = pathname.replace(/\/$/, "");
  return adminTabs.find((tab) => adminPaths[tab] === path);
}

export function legacyAdminTab(search: string, hash: string): AdminTab {
  const params = new URLSearchParams(search);
  const value = params.get("tab");
  if (value === "resources")
    return hash === "#channels" || params.has("create_channel")
      ? "channels"
      : hash === "#regions"
        ? "configuration"
        : "pricing";
  return adminTabs.includes(value as AdminTab)
    ? (value as AdminTab)
    : "customers";
}

export function adminDestination(
  tab: AdminTab,
  location: { search: string; hash?: string },
) {
  const params = new URLSearchParams(location.search);
  if (adminPaths[tab]) params.delete("tab");
  else params.set("tab", tab);
  return {
    pathname: adminPaths[tab] ?? "/admin",
    search: params.toString(),
    hash: location.hash ?? "",
  };
}
