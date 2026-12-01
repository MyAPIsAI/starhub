import { createContext, useSyncExternalStore } from "react";

export const SidebarCollapsedContext = createContext(false);
const desktopQuery = "(min-width: 1024px)";
function subscribeDesktop(callback: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
function desktopSnapshot() {
  return window.matchMedia(desktopQuery).matches;
}
export function useDesktopSidebar() {
  return useSyncExternalStore(subscribeDesktop, desktopSnapshot, () => false);
}
