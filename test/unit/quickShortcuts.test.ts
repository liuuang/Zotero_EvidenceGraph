import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUICK_SHORTCUTS,
  quickShortcutConflicts,
  quickShortcutKey,
  usableQuickShortcut,
} from "../../src/domain/quickShortcuts";
import {
  parseSettings,
  parseSettingsStrict,
  sanitizeSettings,
} from "../../src/domain/settings";

const bareLetter = {
  key: "q",
  code: "KeyA",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
};

describe("快捷操作按键", () => {
  it("优先取物理键位，也接受只提供 key 的字母事件", () => {
    expect(quickShortcutKey(bareLetter)).toBe("A");
    expect(quickShortcutKey({ ...bareLetter, code: "" })).toBe("Q");
    expect(quickShortcutKey({ ...bareLetter, code: "", key: "1" })).toBeUndefined();
    expect(quickShortcutKey({ ...bareLetter, code: "", key: "ſ" })).toBeUndefined();
    for (const modifier of ["ctrlKey", "metaKey", "altKey", "shiftKey"]) {
      expect(quickShortcutKey({ ...bareLetter, [modifier]: true })).toBeUndefined();
    }
  });

  it("允许同一个键在不同场景下执行不同操作", () => {
    expect(quickShortcutConflicts(DEFAULT_QUICK_SHORTCUTS).size).toBe(0);
    expect(usableQuickShortcut(DEFAULT_QUICK_SHORTCUTS, "menu", "menuAddPapers")).toBe(
      "W",
    );
    expect(
      usableQuickShortcut(DEFAULT_QUICK_SHORTCUTS, "creation", "creationConfirm"),
    ).toBe("W");
    expect(usableQuickShortcut(DEFAULT_QUICK_SHORTCUTS, "dialog", "dialogConfirm")).toBe(
      "W",
    );
    expect(
      usableQuickShortcut(DEFAULT_QUICK_SHORTCUTS, "menu", "dialogConfirm"),
    ).toBeUndefined();
  });

  it("仅禁用当前场景中的冲突键，并保留其他场景的返回键", () => {
    const bindings = { ...DEFAULT_QUICK_SHORTCUTS, menuRename: "D", back: "E" };
    expect(quickShortcutConflicts(bindings)).toEqual(
      new Set(["menuDelete", "menuRename", "creationNext", "back"]),
    );
    expect(usableQuickShortcut(bindings, "menu", "menuDelete")).toBeUndefined();
    expect(usableQuickShortcut(bindings, "creation", "back")).toBeUndefined();
    expect(usableQuickShortcut(bindings, "dialog", "back")).toBe("E");
  });

  it("旧设置补齐默认值，并保留清除和修改后的按键", () => {
    expect(parseSettings("{}").quickShortcuts).toEqual(DEFAULT_QUICK_SHORTCUTS);
    const settings = sanitizeSettings({
      quickShortcuts: { menuCopy: "", menuDelete: "B", menuCut: "Ctrl+X" },
    });
    expect(parseSettings(JSON.stringify(settings)).quickShortcuts).toEqual({
      ...DEFAULT_QUICK_SHORTCUTS,
      menuCopy: "",
      menuDelete: "B",
    });
    expect(
      usableQuickShortcut(settings.quickShortcuts, "menu", "menuCopy"),
    ).toBeUndefined();
    expect(parseSettingsStrict('{"quickShortcuts":{"menuCopy":"Ctrl+C"}}')).toEqual({
      ok: false,
      syntaxError: false,
      paths: ["quickShortcuts.menuCopy"],
    });
  });
});
