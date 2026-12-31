import type { KeyLike } from "./shortcuts";

export const QUICK_MENU_ACTIONS = [
  "menuDelete",
  "menuRename",
  "menuCreate",
  "menuCopy",
  "menuPaste",
  "menuCut",
  "menuAddPapers",
  "menuPierce",
] as const;

export const QUICK_CREATION_ACTIONS = [
  "creationPrevious",
  "creationNext",
  "creationConfirm",
] as const;

export const QUICK_SHORTCUT_ACTIONS = [
  ...QUICK_MENU_ACTIONS,
  ...QUICK_CREATION_ACTIONS,
  "dialogConfirm",
  "back",
] as const;

export type QuickShortcutAction = (typeof QUICK_SHORTCUT_ACTIONS)[number];
export type QuickShortcutScope = "menu" | "creation" | "dialog";

export const DEFAULT_QUICK_SHORTCUTS: Record<QuickShortcutAction, string> = {
  menuDelete: "D",
  menuRename: "R",
  menuCreate: "A",
  menuCopy: "C",
  menuPaste: "V",
  menuCut: "X",
  menuAddPapers: "W",
  menuPierce: "Q",
  creationPrevious: "Q",
  creationNext: "E",
  creationConfirm: "W",
  dialogConfirm: "W",
  back: "S",
};

const ACTIONS_BY_SCOPE: Record<QuickShortcutScope, readonly QuickShortcutAction[]> = {
  menu: [...QUICK_MENU_ACTIONS, "back"],
  creation: [...QUICK_CREATION_ACTIONS, "back"],
  dialog: ["dialogConfirm", "back"],
};

export const isQuickShortcut = (value: unknown): value is string =>
  typeof value === "string" && (value === "" || /^[A-Z]$/.test(value));

/** 优先按物理键位识别，兼容只提供 key 的按键事件。 */
export function quickShortcutKey(event: KeyLike): string | undefined {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3);
  if (/^[A-Za-z]$/.test(event.key)) return event.key.toUpperCase();
}

/** 只启用当前场景下已分配且没有冲突的快捷键。 */
export function usableQuickShortcut(
  bindings: Record<QuickShortcutAction, string>,
  scope: QuickShortcutScope,
  action: QuickShortcutAction,
): string | undefined {
  const actions = ACTIONS_BY_SCOPE[scope];
  const key = bindings[action];
  if (!key || !actions.includes(action)) return;
  if (!actions.some((other) => other !== action && bindings[other] === key)) return key;
}

export function quickShortcutConflicts(
  bindings: Record<QuickShortcutAction, string>,
): Set<QuickShortcutAction> {
  const scopes = Object.keys(ACTIONS_BY_SCOPE) as QuickShortcutScope[];
  const conflicts = new Set<QuickShortcutAction>();
  for (const scope of scopes) {
    for (const action of ACTIONS_BY_SCOPE[scope]) {
      if (bindings[action] && !usableQuickShortcut(bindings, scope, action)) {
        conflicts.add(action);
      }
    }
  }
  return conflicts;
}
