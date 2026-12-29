export const workspaceManagementPaths: Record<string, string> = {
  "model-pricing": "/console/system/models",
  channels: "/console/system/channels",
  "service-groups": "/console/system/groups",
};

const consolePages: Record<string, string> = {
  "": "",
  keys: "keys",
  connect: "connect",
  playground: "playground",
  usage: "usage",
  "usage/logs": "requests",
  "usage/exports": "exports",
  requests: "requests",
  exports: "exports",
  billing: "billing",
  "billing/recharge": "billing",
  settings: "settings",
  account: "settings",
  "service-quality": "service-quality",
  quality: "service-quality",
  "smart-routing": "smart-routing",
  "model-pricing": "model-pricing",
  channels: "channels",
  "service-groups": "service-groups",
  "gateway-settings": "gateway-settings",
  "system/gateway": "gateway-settings",
  "system/upstream": "upstream-health",
  "system/sync": "configuration-sync",
  "system/requests": "requests",
};

export function consoleSection(pathname: string): string | null {
  const managed = Object.entries(workspaceManagementPaths).find(
    ([, path]) => path === pathname.replace(/\/$/, ""),
  );
  if (managed) return managed[0];
  if (!/^\/(?:preview\/)?console(?:\/|$)/.test(pathname)) return null;
  const page = pathname
    .replace(/^\/(?:preview\/)?console\/?/, "")
    .replace(/\/$/, "");
  if (/^quality\/qu_[A-Za-z0-9_-]+$/.test(page)) return "service-quality";
  return Object.hasOwn(consolePages, page) ? consolePages[page] : null;
}

export function destination(
  location: { search: string; hash: string },
  pathname: string,
) {
  return { pathname, search: location.search, hash: location.hash };
}
