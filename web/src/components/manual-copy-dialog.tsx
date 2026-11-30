import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { Modal } from "./ui/overlay";
import { Button } from "./ui/button";
import { usePreferences } from "../lib/preferences";
import { closeManualCopy, useManualCopy, validCopy } from "../lib/clipboard";

/** This portal belongs to the application, never to a closing password dialog. */
export function ManualCopyDialog() {
  const request = useManualCopy((state) => state.request);
  const location = useLocation();
  const language = usePreferences((state) => state.language);
  const text = (zh: string, en: string, ar: string) =>
    language === "zh" ? zh : language === "ar" ? ar : en;
  const field = useRef<HTMLTextAreaElement | null>(null);
  const focusTarget = useRef<Pick<
    NonNullable<typeof request>,
    "identity" | "options"
  > | null>(null);
  if (request)
    focusTarget.current = {
      identity: request.identity,
      options: request.options,
    };
  useEffect(() => () => closeManualCopy(), [location.pathname]);
  useEffect(() => {
    if (!request) return;
    const check = () => {
      if (!validCopy(request)) closeManualCopy();
    };
    const timer = window.setInterval(check, 100);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    check();
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [request]);
  return (
    <Modal
      open={!!request && validCopy(request)}
      onOpenChange={(open) => {
        if (!open) closeManualCopy();
      }}
      title={text("手动复制", "Copy manually", "نسخ يدوي")}
      description={text(
        "浏览器未允许自动复制。请选中下方内容，按 Ctrl+C 或使用系统复制菜单。",
        "Your browser blocked automatic copying. Select the text and press Ctrl+C or use the system copy menu.",
        "لم يسمح المتصفح بالنسخ التلقائي. حدد النص وانسخه باستخدام قائمة النظام.",
      )}
      initialFocus={field}
      onAfterClose={() => {
        const target = focusTarget.current;
        focusTarget.current = null;
        if (target && validCopy(target))
          target.options.returnFocus?.()?.focus({ preventScroll: true });
      }}
      footer={
        <Button onClick={closeManualCopy}>
          {text("关闭", "Close", "إغلاق")}
        </Button>
      }
    >
      {request && (
        <textarea
          key={request.operation}
          ref={(node) => {
            if (field.current && field.current !== node)
              field.current.value = "";
            field.current = node;
            node?.select();
          }}
          aria-label={text("待复制内容", "Text to copy", "النص المراد نسخه")}
          readOnly
          dir="ltr"
          value={request.value}
          style={{ width: "100%", minHeight: 100, font: "inherit" }}
        />
      )}
    </Modal>
  );
}
