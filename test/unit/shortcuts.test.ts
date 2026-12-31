import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, parseSettingsStrict, sanitizeSettings } from "../../src/domain/settings";
import {
  DEFAULT_SHORTCUTS,
  actionFor,
  conflicts,
  isShortcut,
  shortcutOf,
} from "../../src/domain/shortcuts";

const key = (init: Partial<Parameters<typeof shortcutOf>[0]>) => ({
  key: "",
  code: "",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...init,
});

describe("快捷键", () => {
  it("把按键写成固定格式，修饰键顺序固定", () => {
    expect(shortcutOf(key({ key: "z", code: "KeyZ", ctrlKey: true }))).toBe("Ctrl+Z");
    expect(shortcutOf(key({ key: "Z", code: "KeyZ", shiftKey: true, altKey: true, ctrlKey: true }))).toBe(
      "Ctrl+Alt+Shift+Z",
    );
    expect(shortcutOf(key({ key: "Delete", code: "Delete" }))).toBe("Delete");
    expect(shortcutOf(key({ key: " ", code: "Space" }))).toBe("Space");
  });

  it("按物理键位取键名：Shift+1 不会变成感叹号", () => {
    expect(shortcutOf(key({ key: "!", code: "Digit1", shiftKey: true }))).toBe("Shift+1");
    expect(shortcutOf(key({ key: "<", code: "Comma", shiftKey: true }))).toBe("Shift+,");
  });

  it("Mac 的 Command 当作 Ctrl", () => {
    expect(shortcutOf(key({ key: "z", code: "KeyZ", metaKey: true }))).toBe("Ctrl+Z");
  });

  it("只按修饰键或不支持的键时不算", () => {
    expect(shortcutOf(key({ key: "Control", code: "ControlLeft", ctrlKey: true }))).toBeNull();
    expect(shortcutOf(key({ key: "Dead", code: "IntlRo" }))).toBeNull();
  });

  it("默认快捷键都是合法的，并且互不重复", () => {
    for (const combo of Object.values(DEFAULT_SHORTCUTS)) expect(isShortcut(combo)).toBe(true);
    expect(conflicts(DEFAULT_SHORTCUTS).size).toBe(0);
  });

  it("格式不对的组合键不接受", () => {
    for (const bad of ["ctrl+z", "Shift+Ctrl+Z", "Ctrl+", "Ctrl+Hyper", "Z+Ctrl", 3, null]) {
      expect(isShortcut(bad)).toBe(false);
    }
    expect(isShortcut("")).toBe(true);
  });

  it("按键找到对应的操作；重复的组合都不执行", () => {
    expect(actionFor(DEFAULT_SHORTCUTS, key({ key: "Tab", code: "Tab" }))).toBe("addChild");
    const clash = { ...DEFAULT_SHORTCUTS, fitView: "Tab" };
    expect(conflicts(clash)).toEqual(new Set(["Tab"]));
    expect(actionFor(clash, key({ key: "Tab", code: "Tab" }))).toBeNull();
  });

  it("清除后的操作没有快捷键", () => {
    const cleared = { ...DEFAULT_SHORTCUTS, undo: "" };
    expect(actionFor(cleared, key({ key: "z", code: "KeyZ", ctrlKey: true }))).toBeNull();
  });

  it("设置里写错的快捷键用默认值，自由设置会报出来", () => {
    const settings = sanitizeSettings({ shortcuts: { undo: "ctrl+z", redo: "", nope: "A" } });
    expect(settings.shortcuts.undo).toBe("Ctrl+Z");
    expect(settings.shortcuts.redo).toBe("");
    expect(settings.shortcuts).not.toHaveProperty("nope");

    const result = parseSettingsStrict('{"shortcuts":{"redo":"Hyper+Z"}}');
    expect(result).toEqual({ ok: false, syntaxError: false, paths: ["shortcuts.redo"] });
    expect(DEFAULT_SETTINGS.shortcuts).toEqual(DEFAULT_SHORTCUTS);
  });
});
