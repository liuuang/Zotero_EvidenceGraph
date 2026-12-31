import { describe, expect, it } from "vitest";
import {
  DEFAULT_TYPE_DESCRIPTIONS,
  creatableTypes,
  listedTypes,
  typeDescription,
  mergeCustomTypes,
  newCustomTypeId,
  typeColor,
  typeLabel,
  usedCustomTypes,
  type CustomTypeDef,
} from "../../src/domain/nodeTypes";
import { DEFAULT_SETTINGS, parseSettingsStrict, sanitizeSettings } from "../../src/domain/settings";
import { NODE_TYPES, RELATION_TYPES, isNodeType } from "../../src/domain/vocabulary";
import {
  DEFAULT_RELATION_DESCRIPTIONS,
  relationDescription,
  relationLabel,
  listedRelations,
} from "../../src/domain/relationTypes";

const scale: CustomTypeDef = {
  id: "custom:scale01",
  label: "量表",
  color: "#123456",
  description: "",
};
const withTypes = (nodeTypes: Partial<typeof DEFAULT_SETTINGS.nodeTypes>) => ({
  ...DEFAULT_SETTINGS,
  nodeTypes: { ...DEFAULT_SETTINGS.nodeTypes, ...nodeTypes },
});
const defaultLabel = (type: string) => `默认-${type}`;

describe("节点类型", () => {
  it("关系选项去掉来源于、旨在回答和提供参考，新增引申", () => {
    const relations = listedRelations(DEFAULT_SETTINGS);
    expect(relations).toContain("derives");
    for (const old of ["derived_from", "addresses", "informs"]) expect(relations).not.toContain(old);
  });
  it("概念和依据退出可用类型，但旧数据仍可读取", () => {
    for (const type of ["Concept", "Warrant"]) {
      expect(creatableTypes(DEFAULT_SETTINGS)).not.toContain(type);
      expect(listedTypes(DEFAULT_SETTINGS)).not.toContain(type);
      expect(isNodeType(type)).toBe(true);
    }
  });
  it("默认一套按探究过程排列，可新建的不含文献和证据", () => {
    expect(creatableTypes(DEFAULT_SETTINGS)).toEqual([
      "Question",
      "Idea",
      "Method",
    ]);
  });

  it("删除的默认类型不出现在列表和菜单里，恢复后回来", () => {
    const settings = withTypes({ removed: ["Method"] });
    expect(listedTypes(settings)).not.toContain("Method");
    expect(creatableTypes(settings)).not.toContain("Method");
    expect(listedTypes(DEFAULT_SETTINGS)).toContain("Method");
  });

  it("文献和证据不能删除或隐藏", () => {
    const settings = sanitizeSettings({ nodeTypes: { removed: ["Paper", "Idea"], hidden: ["EvidenceRecord", "Idea"] } });
    expect(settings.nodeTypes.removed).toEqual(["Idea"]);
    // 已删除的不再算隐藏。
    expect(settings.nodeTypes.hidden).toEqual([]);
  });

  it("每个类型可以单独隐藏颜色", () => {
    const settings = sanitizeSettings({
      nodeTypes: {
        colorHidden: ["Idea", "custom:abc1234", "bad", 2, "Idea"],
      },
    });
    expect(settings.nodeTypes.colorHidden).toEqual(["Idea", "custom:abc1234"]);
  });

  it("默认类型可以改说明，没改时用默认说明", () => {
    const settings = withTypes({ descriptions: { Idea: "我们组的论点" } });
    const fallback = (type: string) => `默认说明-${type}`;
    expect(typeDescription(settings, "Idea", fallback)).toBe("我们组的论点");
    expect(typeDescription(settings, "Method", fallback)).toBe("默认说明-Method");
    expect(typeDescription(withTypes({ custom: [{ ...scale, description: "量表" }] }), scale.id, fallback)).toBe("量表");
  });

  it("每个默认类型都有给 AI 的说明和默认颜色", () => {
    for (const type of NODE_TYPES) {
      expect(DEFAULT_TYPE_DESCRIPTIONS[type]).toBeTruthy();
      expect(DEFAULT_SETTINGS.colors.nodeTypes[type]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("旧版默认色和已删除类型的顺序会让位，手动改过的颜色保留", () => {
    const settings = sanitizeSettings({
      colors: {
        nodeTypes: { Question: "#3f6fd1", Idea: "#e07a5f" },
      },
      order: {
        nodeTypes: [
          "Question",
          "Idea",
          "Claim",
          "Concept",
          "Paper",
          "EvidenceRecord",
          "EvidenceTopic",
          "Hypothesis",
          "Decision",
        ],
      },
    });
    expect(settings.colors.nodeTypes.Question).toBe(
      DEFAULT_SETTINGS.colors.nodeTypes.Question,
    );
    expect(settings.colors.nodeTypes.Idea).toBe(DEFAULT_SETTINGS.colors.nodeTypes.Idea);
    expect(settings.order.nodeTypes).toEqual([
      "Question",
      "Idea",
      "Concept",
      "Paper",
      "EvidenceRecord",
    ]);
    expect(
      sanitizeSettings({ colors: { nodeTypes: { Question: "#123456" } } }).colors.nodeTypes
        .Question,
    ).toBe("#123456");
  });

  it("内置类型可以改名，没改时用默认名称", () => {
    const settings = withTypes({ labels: { Idea: "论点" } });
    expect(typeLabel(settings, "Idea", defaultLabel)).toBe("论点");
    expect(typeLabel(settings, "Method", defaultLabel)).toBe("默认-Method");
  });

  it("隐藏的内置类型不出现在新建菜单，自定义类型排在后面", () => {
    const settings = withTypes({ hidden: ["Method", "Idea"], custom: [scale] });
    const types = creatableTypes(settings);
    expect(types).not.toContain("Method");
    expect(types.at(-1)).toBe(scale.id);
  });

  it("自定义类型显示自己的名称和颜色；这台电脑上没定义时显示 ID", () => {
    const settings = withTypes({ custom: [scale] });
    expect(typeLabel(settings, scale.id, defaultLabel)).toBe("量表");
    expect(typeColor(settings, scale.id)).toBe("#123456");
    expect(typeLabel(DEFAULT_SETTINGS, "custom:other1", defaultLabel)).toBe("custom:other1");
  });

  it("自定义类型的 ID 只用小写字母和数字，数据层也认", () => {
    const id = newCustomTypeId([]);
    expect(id).toMatch(/^custom:[a-z0-9]{8}$/);
    expect(isNodeType(id)).toBe(true);
    for (const bad of ["custom:", "custom:ABC123", "custom:a b", "Custom:abcd", "custom:<x>"]) {
      expect(isNodeType(bad)).toBe(false);
    }
  });

  it("新 ID 不和已有的重复", () => {
    let call = 0;
    // 第一次生成的和已有的一样，要换一个。
    const random = () => (call++ < 8 ? 0 : 0.5);
    expect(newCustomTypeId(["custom:aaaaaaaa"], random)).not.toBe("custom:aaaaaaaa");
  });

  it("导出只带用到的自定义类型", () => {
    const unused: CustomTypeDef = { ...scale, id: "custom:unused1" };
    const settings = withTypes({ custom: [scale, unused] });
    expect(usedCustomTypes(settings, ["Idea", scale.id])).toEqual([scale]);
  });

  it("导入时补上没有的，已有的保留本机设置", () => {
    const local = { ...scale, label: "本机的名字" };
    const other: CustomTypeDef = { ...scale, id: "custom:other1", label: "别人的" };
    expect(mergeCustomTypes([local], [{ ...scale, label: "文件里的名字" }, other])).toEqual([
      local,
      other,
    ]);
  });
});

describe("关系的名称和说明", () => {
  it("可以改名和写说明，没改时用默认的", () => {
    const settings = sanitizeSettings({
      relations: { labels: { supports: " 佐证 ", nope: "x" }, descriptions: { qualifies: "限定条件" } },
    });
    expect(settings.relations.labels).toEqual({ supports: "佐证" });
    expect(relationLabel(settings, "supports", (r) => `默认-${r}`)).toBe("佐证");
    expect(relationLabel(settings, "contains", (r) => `默认-${r}`)).toBe("默认-contains");
    expect(relationDescription(settings, "qualifies", () => "")).toBe("限定条件");
  });

  it("关系可以删除；“引用”不能删，不认识的值被丢掉", () => {
    const settings = sanitizeSettings({
      relations: { removed: ["informs", "cites", "nope", "informs"] },
    });
    expect(settings.relations.removed).toEqual(["informs"]);
  });

  it("悬停预览默认显示文字加页面图，只接受三种取值", () => {
    expect(sanitizeSettings({}).dev.hoverPreview).toBe("page");
    expect(sanitizeSettings({ dev: { hoverPreview: "text" } }).dev.hoverPreview).toBe("text");
    expect(sanitizeSettings({ dev: { hoverPreview: "big" } }).dev.hoverPreview).toBe("page");
  });

  it("隐藏说明默认关闭，只接受布尔值", () => {
    expect(sanitizeSettings({}).dev.hideHints).toBe(false);
    expect(sanitizeSettings({ dev: { hideHints: true } }).dev.hideHints).toBe(true);
    expect(sanitizeSettings({ dev: { hideHints: "yes" } }).dev.hideHints).toBe(false);
  });

  it("GPU 优化由用户选择，默认关闭", () => {
    expect(sanitizeSettings({}).dev.gpuOptimization).toBe(false);
    expect(
      sanitizeSettings({ dev: { gpuOptimization: true } }).dev.gpuOptimization,
    ).toBe(true);
    expect(
      sanitizeSettings({ dev: { gpuOptimization: "yes" } }).dev.gpuOptimization,
    ).toBe(false);
  });

  it("每种关系都有给 AI 的默认说明", () => {
    for (const relation of RELATION_TYPES) expect(DEFAULT_RELATION_DESCRIPTIONS[relation]).toBeTruthy();
  });
});

describe("节点类型设置的校验", () => {
  it("名称去掉控制字符，限制长度；颜色格式不对时用默认色", () => {
    const settings = sanitizeSettings({
      nodeTypes: {
        labels: { Idea: "  论\u0000点  ", Nope: "x", Method: "" },
        custom: [{ id: "custom:abcd1234", label: "x".repeat(99), color: "red", description: 3 }],
      },
    });
    expect(settings.nodeTypes.labels).toEqual({ Idea: "论 点" });
    const [def] = settings.nodeTypes.custom;
    expect(def!.label).toHaveLength(30);
    expect(def!.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(def!.description).toBe("");
  });

  it("文献和证据不能隐藏；重复或无效的自定义类型被丢掉", () => {
    const settings = sanitizeSettings({
      nodeTypes: {
        hidden: ["Paper", "Method", "Method", "Nope"],
        custom: [
          scale,
          { ...scale, label: "重复" },
          { id: "bad id", label: "x" },
          { id: "custom:nolabel1", label: "   " },
        ],
      },
    });
    expect(settings.nodeTypes.hidden).toEqual(["Method"]);
    expect(settings.nodeTypes.custom).toEqual([scale]);
  });

  it("自由设置里写错的自定义类型会被报出来", () => {
    const result = parseSettingsStrict(
      JSON.stringify({ nodeTypes: { custom: [{ id: "bad", label: "x", color: "#000000", description: "" }] } }),
    );
    expect(result).toEqual({ ok: false, syntaxError: false, paths: ["nodeTypes.custom"] });
    expect(parseSettingsStrict(JSON.stringify({ nodeTypes: { custom: [scale] } })).ok).toBe(true);
  });
});
