import { create } from "zustand";

function readCollapsed() {
  try {
    const saved = localStorage.getItem("xy-sidebar-collapsed");
    return saved === null ? null : saved === "true";
  } catch {
    return null;
  }
}

export const useSidebarPreferences = create<{
  collapsed: boolean | null;
  setCollapsed: (collapsed: boolean) => void;
  workspaceOpen: boolean | null;
  expandedGroups: string[];
  setWorkspaceOpen: (open: boolean) => void;
  setGroupOpen: (id: string, open: boolean) => void;
}>((set) => ({
  collapsed: readCollapsed(),
  setCollapsed: (collapsed) => {
    try {
      localStorage.setItem("xy-sidebar-collapsed", String(collapsed));
    } catch {
      /* Sidebar preferences are optional. */
    }
    set({ collapsed });
  },
  workspaceOpen: null,
  expandedGroups: ["business"],
  setWorkspaceOpen: (workspaceOpen) => set({ workspaceOpen }),
  setGroupOpen: (id, open) =>
    set((state) => ({
      expandedGroups: open
        ? [...new Set([...state.expandedGroups, id])]
        : state.expandedGroups.filter((group) => group !== id),
    })),
}));
