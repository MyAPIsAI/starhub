import { useRef, type MouseEvent, type PointerEvent } from "react";

/** Keep the real detail link for keyboard/browser actions and selectable copy. */
export function useCatalogDetailTarget() {
  const gesture = useRef<{
    owner: HTMLElement;
    x: number;
    y: number;
    moved: boolean;
  }>();
  const interactiveTarget = (event: MouseEvent<HTMLElement>) =>
    event.target instanceof Element
      ? event.target.closest(
          "a, button, input, select, textarea, summary, [role='button'], [role='link'], [contenteditable='true']",
        )
      : null;
  const guardNavigation = (event: MouseEvent<HTMLElement>) => {
    const interactive = interactiveTarget(event);
    if (interactive && !interactive.matches(".catalog-model-name")) return;
    // Enter on a focused link is explicit navigation, even with selected text.
    if (interactive && event.detail === 0) return;
    const selection = window.getSelection();
    const selecting = Boolean(
      selection &&
      !selection.isCollapsed &&
      Array.from({ length: selection.rangeCount }, (_, i) =>
        selection.getRangeAt(i),
      ).some((range) => range.intersectsNode(event.currentTarget)),
    );
    const dragging =
      event.detail > 0 &&
      gesture.current?.owner === event.currentTarget &&
      gesture.current.moved;
    if (selecting || dragging) event.preventDefault();
  };
  const activateDetail = (event: MouseEvent<HTMLElement>) => {
    if (
      event.defaultPrevented ||
      interactiveTarget(event) ||
      (event.button !== 0 && event.button !== 1)
    )
      return;
    const link = event.currentTarget.querySelector<HTMLAnchorElement>(
      ".catalog-model-name",
    );
    if (!link) return;
    if (event.button === 1) {
      // Browsers do not activate an anchor for a synthetic auxclick. Open its
      // real href synchronously while this trusted middle click is active.
      event.preventDefault();
      window.open(link.href, "_blank", "noopener");
      return;
    }
    // Dispatch to the actual anchor so modifier clicks retain link behavior.
    link.dispatchEvent(
      new window.MouseEvent(event.type, {
        bubbles: true,
        cancelable: true,
        view: window,
        button: event.button,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      }),
    );
  };
  return {
    onPointerDownCapture: (event: PointerEvent<HTMLElement>) => {
      gesture.current = {
        owner: event.currentTarget,
        x: event.clientX,
        y: event.clientY,
        moved: false,
      };
    },
    onPointerMoveCapture: (event: PointerEvent<HTMLElement>) => {
      if (
        gesture.current?.owner === event.currentTarget &&
        Math.hypot(
          event.clientX - gesture.current.x,
          event.clientY - gesture.current.y,
        ) > 6
      ) {
        gesture.current.moved = true;
      }
    },
    onPointerCancelCapture: () => {
      if (gesture.current) gesture.current.moved = true;
    },
    onClickCapture: guardNavigation,
    onAuxClickCapture: guardNavigation,
    onClick: activateDetail,
    onAuxClick: activateDetail,
  };
}
