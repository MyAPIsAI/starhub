/** Copy from a user action, including browsers without the async clipboard API. */
export async function copyToClipboard(value: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
  } catch {
    // A denied async write can still allow a synchronous user-initiated copy.
  }
  const previous = document.activeElement as HTMLElement | null;
  const field = document.createElement("textarea");
  field.value = value;
  field.readOnly = true;
  field.style.cssText =
    "position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none";
  const host =
    [...document.querySelectorAll('[role="dialog"]')].at(-1) ?? document.body;
  host.append(field);
  field.focus();
  field.select();
  let copied = false;
  try {
    copied =
      typeof document.execCommand === "function" &&
      document.execCommand("copy");
  } catch {
    // Fall through to an explicit manual copy when both browser APIs fail.
  } finally {
    field.value = "";
    field.remove();
    previous?.focus();
  }
  if (copied) return;

  const language = document.documentElement.lang;
  const zh = language.startsWith("zh"),
    ar = language.startsWith("ar");
  const panel = document.createElement("dialog");
  panel.setAttribute(
    "aria-label",
    zh ? "手动复制" : ar ? "نسخ يدوي" : "Copy manually",
  );
  panel.style.cssText =
    "max-width:min(90vw,640px);width:90vw;padding:24px;border:1px solid var(--border,#ccc);border-radius:12px;background:var(--surface,#fff);color:var(--text,#111)";
  const message = document.createElement("p");
  message.textContent = zh
    ? "浏览器未允许自动复制。请选中下方内容，按 Ctrl+C 或使用系统复制菜单。"
    : ar
      ? "لم يسمح المتصفح بالنسخ التلقائي. حدد النص وانسخه باستخدام قائمة النظام."
      : "Your browser blocked automatic copying. Select the text and press Ctrl+C or use the system copy menu.";
  const manual = document.createElement("textarea");
  manual.readOnly = true;
  manual.value = value;
  manual.dir = "ltr";
  manual.setAttribute(
    "aria-label",
    zh ? "待复制内容" : ar ? "النص المراد نسخه" : "Text to copy",
  );
  manual.style.cssText =
    "width:100%;min-height:100px;max-height:40vh;box-sizing:border-box;font:inherit";
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = zh ? "关闭" : ar ? "إغلاق" : "Close";
  close.onclick = () => panel.close();
  panel.onclose = () => {
    manual.value = "";
    panel.remove();
    previous?.focus();
  };
  panel.append(message, manual, close);
  host.append(panel);
  panel.showModal();
  manual.focus();
  manual.select();
  throw new Error("Manual copy required");
}
