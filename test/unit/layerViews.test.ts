import { describe, expect, it } from "vitest";
import { parseLayerViews, visibleLayerIds } from "../../src/domain/layerViews";

describe("layer viewing preferences", () => {
  it("keeps old selections and viewports, defaults new preferences", () => {
    const value = parseLayerViews(JSON.stringify({ selected: { p: "a" }, viewports: { "p:a": { x: 10, y: 20, zoom: 1 } } }));
    expect(value.selected.p).toBe("a");
    expect(value.viewports["p:a"]?.x).toBe(10);
    expect(value.hidden).toEqual({}); expect(value.modes).toEqual({});
  });
  it("validates persisted state without touching research data", () => {
    expect(parseLayerViews("broken")).toEqual(parseLayerViews(null));
    const value = parseLayerViews(JSON.stringify({ hidden: { p: ["a", "a", 8], q: true }, modes: { p: "overlay", q: "unknown", r: "flat" }, viewports: { x: { x: 0, y: 0, zoom: -1 } } }));
    expect(value.hidden).toEqual({ p: ["a"] }); expect(value.modes).toEqual({ r: "flat" }); expect(value.viewports).toEqual({});
  });
  it("respects hidden and selected layers, including zero or one visible layer", () => {
    expect(visibleLayerIds(["a", "b"], [], [])).toEqual([]);
    expect(visibleLayerIds(["a", "b"], ["a", "b"], [])).toEqual(["a", "b"]);
    expect(visibleLayerIds(["a", "b"], ["b"], [])).toEqual(["b"]);
    expect(visibleLayerIds(["a", "b"], [], ["a", "b"])).toEqual([]);
    expect(visibleLayerIds(["a", "b"], ["deleted", "a"], ["b"])).toEqual(["a"]);
  });
});
