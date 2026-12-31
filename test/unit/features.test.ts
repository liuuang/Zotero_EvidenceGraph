import { describe, expect, it } from "vitest";
import { FEATURES, featureKeyOfType, featureOn, features, setFeature } from "../../src/domain/features";
import { rootNodeType, sourceTypeEnabled } from "../../src/domain/nodeTypes";
import { DEFAULT_SETTINGS, parseSettings } from "../../src/domain/settings";
import { assertEnabledCreation } from "../../src/domain/typeAvailability";

describe("feature registry", () => {
  it("all built-in plugins are on by default and can be turned off", () => {
    for (const f of FEATURES) expect(featureOn(DEFAULT_SETTINGS, f.id)).toBe(true);
    const off = setFeature(DEFAULT_SETTINGS, "structure", false);
    expect(featureOn(off, "structure")).toBe(false);
    expect(featureOn(setFeature(off, "structure", true), "structure")).toBe(true);
  });
  it("maps built-in source types and keeps custom type IDs", () => {
    expect(featureKeyOfType("Paper")).toBe("paper");
    expect(featureKeyOfType("EvidenceRecord")).toBe("paper");
    expect(featureKeyOfType("custom:x")).toBe("custom:x");
  });
  it("one switch drives the type check, the action check and creation", () => {
    const off = setFeature(DEFAULT_SETTINGS, "evidence", false);
    const f = features(off);
    expect(f.evidence).toBe(false);
    expect(f.type("EvidenceRecord")).toBe(false);
    expect(f.action("EvidenceRecord", "review")).toBe(false);
    expect(sourceTypeEnabled(off, "EvidenceRecord")).toBe(false);
    expect(() => assertEnabledCreation(off, [{ kind: "evidenceLink.create", value: {} as never }])).toThrow();
    expect(features(setFeature(off, "evidence", true)).evidence).toBe(true);
  });
  it("root node type follows settings and falls back when unavailable", () => {
    expect(rootNodeType(DEFAULT_SETTINGS)).toBe("Question");
    expect(rootNodeType(parseSettings(JSON.stringify({ ...DEFAULT_SETTINGS, rootType: "Idea" })))).toBe("Idea");
    const removed = { ...DEFAULT_SETTINGS, rootType: "Idea", nodeTypes: { ...DEFAULT_SETTINGS.nodeTypes, removed: ["Idea"] } };
    expect(rootNodeType(removed as never)).not.toBe("Idea");
  });
  it("hierarchy relation drives descendants and rejects cites", async () => {
    const { configureStructure } = await import("../../src/domain/structure");
    const { descendants } = await import("../../src/domain/graph");
    const g = { nodes: [], paperLinks: [], evidence: [], evidenceLinks: [],
      edges: [{ id: "e", sourceId: "a", targetId: "b", type: "supports" }] } as never;
    expect([...descendants(g, "a")]).toEqual(["a"]);
    const custom = { ...DEFAULT_SETTINGS, hierarchyRelation: "supports" as const };
    // 插件关闭时层级关系固定为“包含”。
    configureStructure(setFeature(custom, "structure", false));
    expect([...descendants(g, "a")]).toEqual(["a"]);
    configureStructure(custom);
    expect([...descendants(g, "a")]).toEqual(["a", "b"]);
    configureStructure(DEFAULT_SETTINGS);
    expect(parseSettings(JSON.stringify({ hierarchyRelation: "cites" })).hierarchyRelation).toBe("contains");
  });
  it("built-in types can be marked special", () => {
    const s = parseSettings(JSON.stringify({ nodeTypes: { special: ["Idea", "Paper"] } }));
    expect(s.nodeTypes.special).toEqual(["Idea"]);
  });
  it("layers switch survives saving and loading settings", () => {
    const off = setFeature(DEFAULT_SETTINGS, "layers", false);
    expect(featureOn(parseSettings(JSON.stringify(off)), "layers")).toBe(false);
  });
});

it("文献与证据共用开关，旧标记关闭两者，再启用同时清除",()=>{
 for(const key of ["paper","evidence"]){
  const old=parseSettings(JSON.stringify({disabledSpecialTypes:[key]}));
  expect(features(old).paper).toBe(false);expect(features(old).evidence).toBe(false);
  const enabled=setFeature(old,"paper",true);
  expect(features(enabled).paper).toBe(true);expect(features(enabled).evidence).toBe(true);
  expect(sourceTypeEnabled(enabled,"EvidenceRecord")).toBe(true);
 }
});
