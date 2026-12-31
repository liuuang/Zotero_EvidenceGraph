import { describe, expect, it } from "vitest";
import { exportNodeTypes, importNodeTypes } from "../../src/domain/nodeTypeFile";
import type { CustomTypeDef } from "../../src/domain/nodeTypes";
import {
  DEFAULT_SETTINGS,
  sanitizeSettings,
  parseSettingsStrict,
} from "../../src/domain/settings";

const scale: CustomTypeDef = {
  id: "custom:scale01",
  label: "量表",
  color: "#123456",
  description: "",
};
const mine: CustomTypeDef = {
  id: "custom:mine0001",
  label: "我的",
  color: "#654321",
  description: "",
};

const shared = {
  ...DEFAULT_SETTINGS,
  colors: {
    ...DEFAULT_SETTINGS.colors,
    nodeTypes: { ...DEFAULT_SETTINGS.colors.nodeTypes, Idea: "#111111" },
  },
  nodeTypes: {
    labels: { Idea: "论点" },
    descriptions: { Warrant: "我们组的说法" },
    hidden: ["Method" as const],
    removed: ["Concept" as const],
    special: ["Idea" as const],
    custom: [scale],
    colorHidden: ["Idea"],
  },
  rootType: "Idea",
  hierarchyRelation: "supports" as const,
};

describe("节点类型设置的导出和导入", () => {
  it("导出再导入到默认设置，得到同一套类型", () => {
    const file = JSON.parse(JSON.stringify(exportNodeTypes(shared)));
    const result = importNodeTypes(DEFAULT_SETTINGS, file);
    expect(result.ok && result.settings.nodeTypes).toEqual(shared.nodeTypes);
    expect(result.ok && result.settings.colors.nodeTypes.Idea).toBe("#111111");
    expect(result.ok && [result.settings.rootType, result.settings.hierarchyRelation]).toEqual(["Idea", "supports"]);
    expect(result).toMatchObject({ added: 1, replaced: 0 });
  });

  it("导出文件只含类型设置，不含其他设置", () => {
    const file = exportNodeTypes({ ...shared, user: { name: "示例用户" } });
    expect(JSON.stringify(file)).not.toContain("示例用户");
    expect(Object.keys(file)).toEqual([
      "format",
      "version",
      "builtin",
      "structure",
      "custom",
      "evidence",
      "specialNodeActions",
      "relations",
    ]);
  });

  it("关系的名称、说明和颜色一起导出导入；旧文件没有关系时保留本机的", () => {
    const withRelations = {
      ...shared,
      relations: {
        labels: { supports: "佐证" },
        descriptions: {},
        removed: ["informs" as const],
      },
    };
    const file = JSON.parse(JSON.stringify(exportNodeTypes(withRelations)));
    const result = importNodeTypes(DEFAULT_SETTINGS, file);
    expect(result.ok && result.settings.relations.labels).toEqual({ supports: "佐证" });
    expect(result.ok && result.settings.relations.removed).toEqual(["informs"]);

    const local = {
      ...DEFAULT_SETTINGS,
      relations: { labels: { cites: "引" }, descriptions: {}, removed: [] },
    };
    const { relations: _drop, ...oldFile } = file;
    const kept = importNodeTypes(local, oldFile);
    expect(kept.ok && kept.settings.relations.labels).toEqual({ cites: "引" });
  });

  it("同一 ID 以文件为准，本机多出来的自定义类型保留", () => {
    const local = {
      ...DEFAULT_SETTINGS,
      nodeTypes: {
        ...DEFAULT_SETTINGS.nodeTypes,
        custom: [{ ...scale, label: "旧名字" }, mine],
      },
    };
    const result = importNodeTypes(local, exportNodeTypes(shared));
    expect(result.ok && result.settings.nodeTypes.custom).toEqual([scale, mine]);
    expect(result).toMatchObject({ added: 0, replaced: 1 });
  });

  it("文件里没给的颜色保留本机的", () => {
    const local = {
      ...DEFAULT_SETTINGS,
      colors: {
        ...DEFAULT_SETTINGS.colors,
        nodeTypes: { ...DEFAULT_SETTINGS.colors.nodeTypes, Method: "#abcdef" },
      },
    };
    const file = {
      format: "researchgraph-node-types",
      version: 1,
      builtin: { colors: { Idea: "#222222" } },
      custom: [],
    };
    const result = importNodeTypes(local, file);
    expect(result.ok && result.settings.colors.nodeTypes.Method).toBe("#abcdef");
    expect(result.ok && result.settings.colors.nodeTypes.Idea).toBe("#222222");
  });

  it("不是类型设置文件、或版本更新时拒绝", () => {
    expect(
      importNodeTypes(DEFAULT_SETTINGS, { format: "researchgraph-project" }),
    ).toEqual({
      ok: false,
      reason: "format",
    });
    expect(
      importNodeTypes(DEFAULT_SETTINGS, {
        format: "researchgraph-node-types",
        version: 99,
      }),
    ).toEqual({ ok: false, reason: "version" });
    expect(importNodeTypes(DEFAULT_SETTINGS, null)).toMatchObject({ ok: false });
  });

  it("文件来自别人，内容按规则重新校验", () => {
    const file = {
      format: "researchgraph-node-types",
      version: 1,
      builtin: {
        labels: { Idea: "x".repeat(99), Evil: "y" },
        hidden: ["Paper"],
        colors: { Idea: "red; x" },
      },
      custom: [
        { id: "custom:<script>", label: "坏的" },
        { ...scale, color: "url(x)" },
      ],
    };
    const result = importNodeTypes(DEFAULT_SETTINGS, file);
    if (!result.ok) throw new Error("should import");
    expect(result.settings.nodeTypes.labels.Idea).toHaveLength(30);
    expect(result.settings.nodeTypes.labels).not.toHaveProperty("Evil");
    expect(result.settings.nodeTypes.hidden).toEqual([]);
    expect(result.settings.colors.nodeTypes.Idea).toBe(
      DEFAULT_SETTINGS.colors.nodeTypes.Idea,
    );
    expect(result.settings.nodeTypes.custom).toHaveLength(1);
    expect(result.settings.nodeTypes.custom[0]!.color).toMatch(/^#[0-9a-f]{6}$/);
  });
});

it("证据字段模板可分享，旧文件保留本机模板", () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    evidence: { mode: "text" as const, fields: [] },
  };
  const file = exportNodeTypes(settings);
  const result = importNodeTypes(DEFAULT_SETTINGS, file);
  expect(result.ok && result.settings.evidence).toEqual(settings.evidence);
  delete file.evidence;
  const old = importNodeTypes(settings, file);
  expect(old.ok && old.settings.evidence).toEqual(settings.evidence);
});

it("特殊配置入口开关会校验并保留第三方 ID，不影响证据数据", () => {
  const settings = sanitizeSettings({
    disabledSpecialTypes: ["evidence", "vendor:panel", "evidence", null, "<script>"],
  });
  expect(settings.disabledSpecialTypes).toEqual(["evidence", "vendor:panel"]);
  expect(settings.evidence).toEqual(DEFAULT_SETTINGS.evidence);
  expect(parseSettingsStrict(JSON.stringify(settings)).ok).toBe(true);
});

it("特殊关系入口持久化并过滤非法 ID，不影响已有关系", () => {
  const settings = sanitizeSettings({ enabledSpecialRelations: ["contains", "cites", "contains", "invalid", null] });
  expect(settings.enabledSpecialRelations).toEqual(["contains", "cites"]);
  expect(settings.relations).toEqual(DEFAULT_SETTINGS.relations);
  expect(parseSettingsStrict(JSON.stringify(settings)).ok).toBe(true);
  expect(sanitizeSettings({}).enabledSpecialRelations).toEqual([]);
});

it("自定义特殊类型随方案分享，并兼容旧的普通类型", () => {
  const settings = sanitizeSettings({nodeTypes:{custom:[{id:"custom:special1",label:"材料",color:"#123456",description:"",special:true}]}});
  const imported=importNodeTypes(DEFAULT_SETTINGS, JSON.parse(JSON.stringify(exportNodeTypes(settings))));
  expect(imported.ok && imported.settings.nodeTypes.custom[0]?.special).toBe(true);
  expect(sanitizeSettings({nodeTypes:{custom:[scale]}}).nodeTypes.custom[0]?.special).toBeUndefined();
});
