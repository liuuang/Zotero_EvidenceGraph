import { describe, expect, it } from "vitest";
import { EMPTY_DIRECTORY, effectiveDirectory, seedParents } from "../../src/domain/directory";

const edge = (sourceId: string, targetId: string, type = "contains") => ({ sourceId, targetId, type });

describe("手动层级", () => {
  it("没手动排过时用“包含”生成初始父子，跳过成环和非包含", () => {
    expect(
      seedParents([edge("a", "b"), edge("b", "c"), edge("c", "a"), edge("a", "d", "supports"), edge("x", "b")]),
    ).toEqual({ b: "a", c: "b" });
  });

  it("层级插件关着时一律手动层级，已排过的父子保留", () => {
    const d = effectiveDirectory({ ...EMPTY_DIRECTORY, mode: "relation" }, [edge("a", "b")], false);
    expect(d.mode).toBe("independent");
    expect(d.parents).toEqual({ b: "a" });
    const kept = effectiveDirectory({ ...EMPTY_DIRECTORY, parents: { c: "a" } }, [edge("a", "b")], false);
    expect(kept.parents).toEqual({ c: "a" });
  });

  it("插件开着时可以按关系排", () => {
    expect(effectiveDirectory({ ...EMPTY_DIRECTORY, mode: "relation" }, [], true).mode).toBe("relation");
  });
});
