import { describe, it, expect } from "vitest";
import { assertEnabledCreation } from "../../src/domain/typeAvailability";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../../src/domain/settings";
import { creatableTypes, typeLabel } from "../../src/domain/nodeTypes";
describe("类型启停与移除", () => {
  it("纯文本是默认，显式字段配置仍保留", () => {
    expect(sanitizeSettings({}).evidence.mode).toBe("text");
    expect(sanitizeSettings({ evidence: { mode: "fields" } }).evidence.mode).toBe(
      "fields",
    );
  });
  it("文献与证据合并停用，但保留既有记录编辑", () => {
    const settings = { ...DEFAULT_SETTINGS, disabledSpecialTypes: ["evidence"] };
    expect(() =>
      assertEnabledCreation(settings, [
        { kind: "evidence.create", value: { quote: "text" } },
      ]),
    ).toThrow();
    expect(() =>
      assertEnabledCreation(settings, [
        { kind: "evidence.update", id: "old", patch: { finding: "edit" } },
      ]),
    ).not.toThrow();
    expect(() =>
      assertEnabledCreation(settings, [
        { kind: "node.create", value: { type: "Paper" } },
      ]),
    ).toThrow();
    expect(() =>
      assertEnabledCreation({ ...settings, disabledSpecialTypes: ["paper"] }, [
        { kind: "paperLink.create", value: {} },
      ]),
    ).toThrow();
  });
  it("删除自定义节点后直接移除定义，禁止新建与改成该类型", () => {
    const settings = sanitizeSettings({
      nodeTypes: {
        custom: [
          {
            id: "custom:deleted1",
            label: "旧类型",
            color: "#123456",
            description: "",
            removed: true,
          },
        ],
      },
    });
    expect(settings.nodeTypes.custom).toEqual([]);
    expect(creatableTypes(settings)).not.toContain("custom:deleted1");
    // 旧节点仍保留原类型 ID，但没有定义时只能显示 ID。
    expect(typeLabel(settings, "custom:deleted1", () => "default")).toBe(
      "custom:deleted1",
    );
    expect(() =>
      assertEnabledCreation(settings, [
        { kind: "node.create", value: { type: "custom:deleted1" } },
      ]),
    ).toThrow();
    expect(() =>
      assertEnabledCreation(settings, [
        { kind: "node.update", id: "old", patch: { type: "custom:deleted1" } },
      ]),
    ).toThrow();
  });

  it("只有删除的默认节点进入可恢复列表", () => {
    const settings = sanitizeSettings({ nodeTypes: { removed: ["Concept"] } });
    expect(settings.nodeTypes.removed).toEqual(["Concept"]);
  });
});
