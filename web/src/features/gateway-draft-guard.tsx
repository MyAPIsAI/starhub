import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useBlocker } from "react-router-dom";
import { ConfirmDialog } from "../components/ui/overlay";
import { useSettingsText } from "./settings-text";

const DraftRegistry = createContext<
  ((id: string, dirty: boolean) => void) | null
>(null);

export function useGatewayDraft(dirty: boolean) {
  const register = useContext(DraftRegistry);
  const id = useId();
  useEffect(() => {
    register?.(id, dirty);
    return () => register?.(id, false);
  }, [register, id, dirty]);
}

export function GatewayDraftGuard({ children }: { children: ReactNode }) {
  const { text } = useSettingsText();
  const [dirty, setDirty] = useState<Set<string>>(() => new Set());
  const leaving = useRef(false);
  const register = useCallback((id: string, value: boolean) => {
    setDirty((current) => {
      if (current.has(id) === value) return current;
      const next = new Set(current);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  // Section changes retain mounted drafts. Leaving the workspace discards them.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty.size > 0 && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (blocker.state === "unblocked") leaving.current = false;
  }, [blocker.state]);
  return (
    <DraftRegistry.Provider value={register}>
      {children}
      <ConfirmDialog
        open={blocker.state === "blocked"}
        onOpenChange={(open) => {
          if (!open && !leaving.current && blocker.state === "blocked")
            blocker.reset();
        }}
        onConfirm={() => {
          if (blocker.state === "blocked") {
            leaving.current = true;
            blocker.proceed();
          }
        }}
        title={text(
          "放弃未保存的配置？",
          "Discard unsaved settings?",
          "تجاهل الإعدادات غير المحفوظة؟",
        )}
        description={text(
          "离开将丢弃所有配置页签中的未保存更改。取消可继续编辑。",
          "Leaving discards unsaved changes in all policy sections. Cancel to keep editing.",
          "ستفقد التغييرات غير المحفوظة في جميع أقسام السياسات. ألغِ لمتابعة التحرير.",
        )}
        confirmLabel={text("放弃并离开", "Discard and leave", "تجاهل ومغادرة")}
        cancelLabel={text("继续编辑", "Keep editing", "متابعة التحرير")}
      />
    </DraftRegistry.Provider>
  );
}
