import { createContext, useSyncExternalStore } from "react";

export const SidebarCollapsedContext = createContext(false);
const desktopQuery = "(min-width: 1024px)";
const wideQuery = "(min-width: 1280px)";

function subscribeSidebar(callback: () => void) {
  const media = [desktopQuery, wideQuery].map((query) =>
    window.matchMedia(query),
  );
  media.forEach((item) => item.addEventListener("change", callback));
  return () =>
    media.forEach((item) => item.removeEventListener("change", callback));
}

function sidebarMode() {
  if (!window.matchMedia(desktopQuery).matches) return "mobile";
  return window.matchMedia(wideQuery).matches ? "wide" : "compact";
}

export function useSidebarMode() {
  return useSyncExternalStore(subscribeSidebar, sidebarMode, () => "mobile");
}
