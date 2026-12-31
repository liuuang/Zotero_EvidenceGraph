import type { KeyboardEvent } from "react";
import { actionFor, type ShortcutAction } from "../domain/shortcuts";

const EDITABLE = "input, textarea, select, [contenteditable='true']";

/** 列表区域共用的键盘操作只作用于该列表中的条目。 */
export function handleItemRegionKeyDown(
  event: KeyboardEvent<HTMLElement>,
  actions: {
    selectAll: () => void;
    clear?: () => void;
    rename?: { bindings: Record<ShortcutAction, string>; run: (id: string) => boolean };
  },
): boolean {
  const target = event.target as HTMLElement | null;
  if (event.defaultPrevented || target?.closest(EDITABLE)) return false;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
    event.preventDefault();
    event.stopPropagation();
    actions.selectAll();
    return true;
  }
  if (event.key === "Escape" && actions.clear) {
    event.preventDefault();
    actions.clear();
    return true;
  }
  if (
    actions.rename && !event.repeat && !event.nativeEvent.isComposing &&
    actionFor(actions.rename.bindings, event.nativeEvent) === "editTitle"
  ) {
    const item = target?.closest<HTMLElement>("[data-keyboard-item]");
    const id = item?.dataset.keyboardId;
    if (!item || !id || !event.currentTarget.contains(item) || !actions.rename.run(id)) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
    return false;
  }
  const container = event.currentTarget;
  const items = [...container.querySelectorAll<HTMLElement>("[data-keyboard-item]")].filter(
    (item) =>
      !item.matches(":disabled") &&
      item.getAttribute("aria-hidden") !== "true" &&
      item.getClientRects().length > 0,
  );
  if (items.length === 0) return false;
  const current = items.indexOf(document.activeElement as HTMLElement);
  const from = current < 0 ? 0 : current;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : event.key === "ArrowUp" || event.key === "ArrowLeft"
          ? (from - 1 + items.length) % items.length
          : (from + 1) % items.length;
  event.preventDefault();
  event.stopPropagation();
  items[next]!.focus();
  return true;
}
