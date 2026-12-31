import { expect, it } from "vitest";
import { exportTypeScheme, importTypeScheme } from "../../src/domain/typeScheme";
import { exportNodeTypes } from "../../src/domain/nodeTypeFile";
import { sanitizeSettings } from "../../src/domain/settings";
const source = sanitizeSettings({
  nodeTypes: {
    labels: { Question: "来源问题" },
    custom: [{ id: "custom:node0001", label: "节点", color: "#123456", description: "" }],
  },
  relations: {
    labels: { supports: "来源支持" },
    custom: [{ id: "custom:relation0001", label: "关系", color: "#654321", description: "" }],
  },
  evidence: { mode: "structured" },
});
const target = sanitizeSettings({
  nodeTypes: { labels: { Question: "本机问题" } },
  relations: { labels: { supports: "本机支持" } },
  evidence: { mode: "text" },
});
it("节点方案不携带关系，导入不改关系和插件", () => {
  const file = JSON.parse(JSON.stringify(exportTypeScheme(source, "nodes")));
  expect(file.relations).toBeUndefined();
  expect(file.plugins).toBeUndefined();
  const result = importTypeScheme(target, file, "nodes");
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.settings.nodeTypes.labels.Question).toBe("来源问题");
    expect(result.settings.relations).toEqual(target.relations);
    expect(result.settings.colors.relations).toEqual(target.colors.relations);
    expect(result.settings.hierarchyRelation).toBe(target.hierarchyRelation);
    expect(result.added).toBe(1);
  }
});
it("关系方案不携带节点和证据字段，导入只改关系", () => {
  const file = JSON.parse(JSON.stringify(exportTypeScheme(source, "relations")));
  expect(file.builtin).toBeUndefined();
  expect(file.evidence).toBeUndefined();
  const result = importTypeScheme(target, file, "relations");
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.settings.relations.labels.supports).toBe("来源支持");
    expect(result.settings.nodeTypes).toEqual(target.nodeTypes);
    expect(result.settings.evidence).toEqual(target.evidence);
    expect(result.settings.colors.nodeTypes).toEqual(target.colors.nodeTypes);
    expect(result.settings.rootType).toBe(target.rootType);
    expect(result.added).toBe(1);
  }
});
it("旧合并方案仅提取所选范围", () => {
  const file = exportNodeTypes(source);
  const nodes = importTypeScheme(target, file, "nodes"),
    relations = importTypeScheme(target, file, "relations");
  if (!nodes.ok || !relations.ok) throw new Error("旧方案导入失败");
  expect(nodes.settings.relations).toEqual(target.relations);
  expect(relations.settings.nodeTypes).toEqual(target.nodeTypes);
  expect(relations.settings.evidence).toEqual(target.evidence);
});
it("不同方案拒绝混导，损坏数据和未来版本拒绝导入", () => {
  expect(
    importTypeScheme(target, exportTypeScheme(source, "nodes"), "relations").ok,
  ).toBe(false);
  expect(
    importTypeScheme(target, exportTypeScheme(source, "relations"), "nodes").ok,
  ).toBe(false);
  expect(
    importTypeScheme(
      target,
      { format: "researchgraph-node-settings", version: 2, builtin: {} },
      "nodes",
    ).ok,
  ).toBe(false);
  expect(
    importTypeScheme(
      target,
      { format: "researchgraph-relation-settings", version: 1 },
      "relations",
    ).ok,
  ).toBe(false);
});
