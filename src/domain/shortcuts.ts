/**
 * 快捷键。组合键写成 "Ctrl+Shift+Z" 这样的文字：修饰键按 Ctrl、Alt、Shift 的顺序，
 * 最后是一个键。Mac 的 Command 当作 Ctrl。空字符串表示不设快捷键。
 */

export const SHORTCUT_ACTIONS = [
  "undo",
  "redo",
  "delete",
  "newNode",
  "addChild",
  "addSibling",
  "editTitle",
  "search",
  "fitView",
  "layoutAuto",
  "layoutVertical",
  "layoutHorizontal",
  "openSettings",
] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  undo: "Ctrl+Z",
  redo: "Ctrl+Y",
  delete: "Delete",
  newNode: "N",
  addChild: "Tab",
  addSibling: "Shift+Enter",
  editTitle: "F2",
  search: "Ctrl+F",
  fitView: "F",
  layoutAuto: "Alt+L",
  layoutVertical: "Alt+V",
  layoutHorizontal: "Alt+H",
  openSettings: "Ctrl+,",
};

const NAMED_KEYS = [
  "Delete",
  "Backspace",
  "Tab",
  "Enter",
  "Space",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
];
const PUNCTUATION = [",", ".", "/", ";", "'", "[", "]", "\\", "-", "=", "`"];

const KEY_PATTERN = new RegExp(
  `^(Ctrl\\+)?(Alt\\+)?(Shift\\+)?([A-Z0-9]|${NAMED_KEYS.join("|")}|${PUNCTUATION.map((p) =>
    p.replace(/[\\[\]/.\-]/g, "\\$&"),
  ).join("|")})$`,
);

export const isShortcut = (value: unknown): value is string =>
  typeof value === "string" && (value === "" || KEY_PATTERN.test(value));

/** 按物理键位取键名，这样 Shift+1 不会变成 "!"，输入法和键盘布局也不影响。 */
const CODE_KEYS: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
};

export interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** 把一次按键转成组合键文字。只按了修饰键或是不支持的键时返回 null。 */
export function shortcutOf(event: KeyLike): string | null {
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3);
  else if (/^Digit[0-9]$/.test(event.code)) key = event.code.slice(5);
  else if (CODE_KEYS[event.code]) key = CODE_KEYS[event.code]!;
  else if (event.key === " ") key = "Space";
  else if (NAMED_KEYS.includes(event.key)) key = event.key;
  if (!key) return null;
  const parts = [
    event.ctrlKey || event.metaKey ? "Ctrl" : null,
    event.altKey ? "Alt" : null,
    event.shiftKey ? "Shift" : null,
    key,
  ].filter(Boolean);
  return parts.join("+");
}

/** 被不止一个操作使用的组合键。 */
export function conflicts(bindings: Record<ShortcutAction, string>): Set<string> {
  const seen = new Map<string, number>();
  for (const action of SHORTCUT_ACTIONS) {
    const combo = bindings[action];
    if (combo) seen.set(combo, (seen.get(combo) ?? 0) + 1);
  }
  return new Set([...seen].filter(([, count]) => count > 1).map(([combo]) => combo));
}

/** 找出这次按键对应的操作。同一组合键被多个操作使用时不执行，避免误触。 */
export function actionFor(
  bindings: Record<ShortcutAction, string>,
  event: KeyLike,
): ShortcutAction | null {
  const combo = shortcutOf(event);
  if (!combo) return null;
  const matches = SHORTCUT_ACTIONS.filter((action) => bindings[action] === combo);
  return matches.length === 1 ? matches[0]! : null;
}
