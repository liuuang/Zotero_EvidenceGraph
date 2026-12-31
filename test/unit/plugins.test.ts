import { describe, expect, it } from "vitest";
import {
  installPlugin,
  parsePluginFile,
  pluginFileText,
  pluginList,
  removePlugin,
  type PluginManifest,
} from "../../src/domain/plugins";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../../src/domain/settings";
import { setFeature } from "../../src/domain/features";
import { creatableTypes, specialNodeTypes, typeLabel } from "../../src/domain/nodeTypes";
import {
  listedRelations,
  relationAvailable,
  relationColor,
  relationLabel,
  removedRelations,
} from "../../src/domain/relationTypes";
import { assertEnabledCreation } from "../../src/domain/typeAvailability";
import { exportNodeTypes, importNodeTypes } from "../../src/domain/nodeTypeFile";
import { isRelationType } from "../../src/domain/vocabulary";

const manifest: PluginManifest = {
  id: "lab-notes",
  name: "实验记录",
  version: "1.0",
  author: "someone",
  description: "实验步骤与结果",
  nodeTypes: [
    { id: "custom:labstep", label: "实验步骤", color: "#112233", description: "", special: true },
  ],
  relations: [{ id: "custom:labnext", label: "下一步", color: "#445566", description: "顺序" }],
};

describe("插件", () => {
  it("内置插件默认启用、不能删除，列在最前", () => {
    const list = pluginList(DEFAULT_SETTINGS);
    expect(list.map((p) => p.id)).toEqual(["mouse-gestures", "shortcut-tools", "paper", "layers", "structure", "root"]);
    expect(list.every((p) => p.builtin && !p.removable)).toBe(true);
    expect(list.every((p) => p.on)).toBe(true);
    expect(removePlugin(DEFAULT_SETTINGS, "paper")).toBe(DEFAULT_SETTINGS);
  });

  it("快捷操作开关保留排序并可恢复", () => {
    const original={...DEFAULT_SETTINGS,order:{...DEFAULT_SETTINGS.order,relations:["supports","contains"]}};
    const disabled=sanitizeSettings(setFeature(original,"shortcut-tools",false));
    expect(pluginList(disabled).find(p=>p.id==="shortcut-tools")?.on).toBe(false);
    expect(disabled.order.relations).toEqual(original.order.relations);
    expect(pluginList(setFeature(disabled,"shortcut-tools",true)).find(p=>p.id==="shortcut-tools")?.on).toBe(true);
    expect(removePlugin(disabled,"shortcut-tools")).toBe(disabled);
  });

  it("读插件文件：带格式头或直接是清单都行，坏文件报错", () => {
    const parsed = parsePluginFile(pluginFileText(manifest));
    expect(parsed).toEqual({ ok: true, manifest });
    expect(parsePluginFile(JSON.stringify(manifest)).ok).toBe(true);
    expect(parsePluginFile("{")).toEqual({ ok: false, error: "syntax" });
    expect(parsePluginFile(JSON.stringify({ format: "other" }))).toEqual({
      ok: false,
      error: "format",
    });
    expect(parsePluginFile(JSON.stringify({ ...manifest, id: "paper" })).ok).toBe(false);
    expect(parsePluginFile(JSON.stringify({ ...manifest, id: "X" })).ok).toBe(false);
  });

  it("清单里不合格的条目被丢掉，代码字段不会被保留", () => {
    const parsed = parsePluginFile(
      JSON.stringify({
        ...manifest,
        script: "alert(1)",
        nodeTypes: [{ id: "bad", label: "x" }, ...manifest.nodeTypes, manifest.nodeTypes[0]],
      }),
    );
    expect(parsed.ok && parsed.manifest.nodeTypes).toHaveLength(1);
    expect(parsed.ok && "script" in parsed.manifest).toBe(false);
  });

  it("安装后带来类型和关系；关掉后不能新建，名称仍可显示；删除后消失", () => {
    const result = installPlugin(DEFAULT_SETTINGS, manifest);
    if (!result.ok) throw new Error("install failed");
    const s = result.settings;
    expect(creatableTypes(s)).toContain("custom:labstep");
    expect(specialNodeTypes(s)).toContain("custom:labstep");
    expect(listedRelations(s)).toContain("custom:labnext");
    expect(relationColor(s, "custom:labnext")).toBe("#445566");
    expect(pluginList(s).at(-1)).toMatchObject({ id: "lab-notes", removable: true, on: true });

    const off = setFeature(s, "lab-notes", false);
    expect(creatableTypes(off)).not.toContain("custom:labstep");
    expect(relationAvailable(off, "custom:labnext")).toBe(false);
    expect(typeLabel(off, "custom:labstep", () => "")).toBe("实验步骤");
    expect(() =>
      assertEnabledCreation(off, [
        { kind: "node.create", value: { type: "custom:labstep" } } as never,
      ]),
    ).toThrow();

    const removed = removePlugin(off, "lab-notes");
    expect(removed.plugins).toEqual([]);
    expect(removed.disabledSpecialTypes).not.toContain("lab-notes");
    expect(typeLabel(removed, "custom:labstep", () => "")).toBe("custom:labstep");
  });

  it("ID 冲突时拒绝安装；同 ID 重装是更新", () => {
    const first = installPlugin(DEFAULT_SETTINGS, manifest);
    if (!first.ok) throw new Error();
    const again = installPlugin(first.settings, { ...manifest, version: "2.0" });
    expect(again.ok && again.replaced).toBe(true);
    expect(again.ok && again.settings.plugins).toHaveLength(1);
    const clash = installPlugin(first.settings, { ...manifest, id: "other" });
    expect(clash).toMatchObject({ ok: false, error: "conflict" });
  });

  it("插件清单存进设置后能原样读回", () => {
    const first = installPlugin(DEFAULT_SETTINGS, manifest);
    if (!first.ok) throw new Error();
    expect(sanitizeSettings(JSON.parse(JSON.stringify(first.settings))).plugins).toEqual([
      manifest,
    ]);
  });
});

describe("自定义关系", () => {
  const withRelation = sanitizeSettings({
    relations: {
      custom: [{ id: "custom:causes1", label: "导致", color: "#abcdef", description: "因果" }],
    },
  });

  it("ID 格式被识别，定义被校验", () => {
    expect(isRelationType("custom:causes1")).toBe(true);
    expect(isRelationType("custom:X")).toBe(false);
    expect(withRelation.relations.custom).toHaveLength(1);
    expect(
      sanitizeSettings({ relations: { custom: [{ id: "custom:abcd", label: "" }] } }).relations
        .custom,
    ).toEqual([]);
  });

  it("出现在关系列表，有名称和颜色；自定义关系删除后不保留定义", () => {
    expect(listedRelations(withRelation)).toContain("custom:causes1");
    expect(relationLabel(withRelation, "custom:causes1", () => "")).toBe("导致");
    expect(relationColor(withRelation, "custom:causes1")).toBe("#abcdef");
    const removed = sanitizeSettings({
      ...withRelation,
      relations: { ...withRelation.relations, removed: ["custom:causes1"] },
    });
    expect(listedRelations(removed)).not.toContain("custom:causes1");
    expect(removed.relations.custom).toEqual([]);
    expect(removedRelations(removed)).toEqual([]);
    expect(
      sanitizeSettings({ ...withRelation, hierarchyRelation: "custom:causes1" }).hierarchyRelation,
    ).toBe("custom:causes1");
  });

  it("只有删除的默认关系进入可恢复列表", () => {
    const settings = sanitizeSettings({ relations: { removed: ["informs"] } });
    expect(removedRelations(settings)).toEqual(["informs"]);
  });

  it("导出导入带上自定义关系，旧文件导入不丢本机的", () => {
    const file = exportNodeTypes(withRelation);
    const imported = importNodeTypes(DEFAULT_SETTINGS, JSON.parse(JSON.stringify(file)));
    expect(imported.ok && imported.settings.relations.custom).toEqual(
      withRelation.relations.custom,
    );
    const oldFile = { ...file, relations: { ...file.relations, custom: undefined } };
    const kept = importNodeTypes(withRelation, JSON.parse(JSON.stringify(oldFile)));
    expect(kept.ok && kept.settings.relations.custom).toEqual(withRelation.relations.custom);
  });
});
