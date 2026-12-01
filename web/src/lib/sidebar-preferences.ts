import { create } from "zustand";

export const useSidebarPreferences = create<{
  workspaceOpen: boolean | null;
  expandedGroups: string[];
  setWorkspaceOpen: (open: boolean) => void;
  setGroupOpen: (id: string, open: boolean) => void;
}>((set) => ({
  workspaceOpen: null,
  expandedGroups: ["business"],
  setWorkspaceOpen: (workspaceOpen) => set({workspaceOpen}),
  setGroupOpen: (id,open) => set(state => ({expandedGroups:open?[...new Set([...state.expandedGroups,id])]:state.expandedGroups.filter(group=>group!==id)})),
}));
