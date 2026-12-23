import "./row-action-menu.css";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import { useSettingsText } from "./settings-text";

export function ModelRowMenu({
  model,
  actions,
  children,
  triggerLabel,
  triggerData,
  triggerClassName,
  menuClassName,
}: {
  model: string;
  actions: {
    label: string;
    run: () => void;
    disabled?: boolean;
    danger?: boolean;
    icon?: ReactNode;
    data?: Record<`data-${string}`, string>;
  }[];
  children?: ReactNode;
  triggerLabel?: string;
  triggerData?: Record<`data-${string}`, string | boolean>;
  triggerClassName?: string;
  menuClassName?: string;
}) {
  const { text } = useSettingsText();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = (restore = false) => {
    setOpen(false);
    if (restore) trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!open || !trigger.current || !panel.current) return;
    const popup = panel.current;
    const position = () => {
      if (!trigger.current) return;
      const anchor = trigger.current.getBoundingClientRect();
      if (
        anchor.bottom < 0 ||
        anchor.top > innerHeight ||
        anchor.right < 0 ||
        anchor.left > innerWidth
      ) {
        close();
        return;
      }
      const left =
        document.documentElement.dir === "rtl"
          ? anchor.left
          : anchor.right - popup.offsetWidth;
      popup.style.left = `${Math.max(8, Math.min(innerWidth - popup.offsetWidth - 8, left))}px`;
      popup.style.top = `${anchor.bottom + 6 + popup.offsetHeight <= innerHeight - 8 ? anchor.bottom + 6 : Math.max(8, anchor.top - popup.offsetHeight - 6)}px`;
    };
    position();
    popup.style.visibility = "visible";
    const focusFrame = requestAnimationFrame(() => {
      popup
        .querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
        ?.focus({ preventScroll: true });
    });
    const outside = (event: PointerEvent) => {
      if (
        !popup.contains(event.target as Node) &&
        !trigger.current?.contains(event.target as Node)
      )
        close();
    };
    const scroll = (event: Event) => {
      if (popup.contains(event.target as Node)) return;
      if (
        event.target instanceof Element &&
        trigger.current &&
        event.target.contains(trigger.current)
      ) {
        const bounds = event.target.getBoundingClientRect();
        const anchor = trigger.current.getBoundingClientRect();
        if (
          anchor.right <= bounds.left ||
          anchor.left >= bounds.right ||
          anchor.bottom <= bounds.top ||
          anchor.top >= bounds.bottom
        ) {
          close();
          return;
        }
      }
      position();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", position);
    return () => {
      cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", position);
    };
  }, [open]);
  return (
    <>
      <button
        ref={trigger}
        id={`${id}-trigger`}
        type="button"
        className={`sm-row-more-trigger${triggerClassName ? ` ${triggerClassName}` : ""}`}
        {...triggerData}
        aria-label={
          triggerLabel ??
          `${text("更多模型操作", "More model actions", "المزيد من إجراءات النموذج")} ${model}`
        }
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            className={`sm-row-menu-popover${menuClassName ? ` ${menuClassName}` : ""}`}
            style={{ visibility: "hidden" }}
            onBlur={(event) => {
              if (
                !event.currentTarget.contains(
                  event.relatedTarget as Node | null,
                ) &&
                event.relatedTarget !== trigger.current
              )
                close();
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close(true);
                return;
              }
              if (event.key === "Tab") {
                close(true);
                return;
              }
              const items = Array.from(
                panel.current?.querySelectorAll<HTMLButtonElement>(
                  '[role="menuitem"]:not(:disabled)',
                ) ?? [],
              );
              const current = items.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              const index =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? items.length - 1
                    : event.key === "ArrowDown"
                      ? (current + 1) % items.length
                      : event.key === "ArrowUp"
                        ? (current - 1 + items.length) % items.length
                        : -1;
              if (index >= 0) {
                event.preventDefault();
                const item = items[index];
                if (item && panel.current) {
                  item.focus({ preventScroll: true });
                  const container = panel.current;
                  if (item.offsetTop < container.scrollTop)
                    container.scrollTop = item.offsetTop;
                  if (
                    item.offsetTop + item.offsetHeight >
                    container.scrollTop + container.clientHeight
                  )
                    container.scrollTop =
                      item.offsetTop +
                      item.offsetHeight -
                      container.clientHeight;
                }
              }
            }}
          >
            <div id={id} role="menu" aria-labelledby={`${id}-trigger`}>
              {actions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={action.disabled}
                  {...action.data}
                  className={action.danger ? "is-danger" : undefined}
                  onClick={() => {
                    close(true);
                    action.run();
                  }}
                >
                  {action.icon}
                  {action.label}
                </button>
              ))}
            </div>
            {children && (
              <div className="sm-row-menu-facts" role="note">
                {children}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
