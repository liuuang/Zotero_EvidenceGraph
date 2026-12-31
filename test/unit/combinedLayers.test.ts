import { beforeEach, describe, expect, it } from "vitest";
import { combineLayers, removeNodesOps, targetLayerFor } from "../../src/domain/combinedLayers";
import { createLayerOps, layersFor, projectLayer, shareNodesOps, validateLayerGraph } from "../../src/domain/layers";
import { centerSnapOffset, gridStep, snapToGridPoint } from "../../src/domain/gridSnap";
import { createEnv, seedProject, type Env } from "./_helpers";

describe("unified canvas over several layers", () => {
  let env: Env;
  const graph = async () => (await env.repository.getGraph("p1"))!;
  const apply = (ops: Parameters<Env["mutation"]["apply"]>[0], layerId?: string) =>
    env.mutation.apply(ops, { projectId: "p1", layerId });
  beforeEach(async () => {
    env = await createEnv();
    await seedProject(env);
    // default: q, c (edge e).  b: x, y (edge f) plus shared q.  empty: nothing.
    await apply([
      { kind: "node.create", value: { id: "c", projectId: "p1", type: "Idea", title: "C" } },
      { kind: "edge.create", value: { id: "e", projectId: "p1", sourceId: "q", targetId: "c", type: "contains" } },
    ]);
    await apply(createLayerOps(await graph(), "b", "B"));
    await apply(createLayerOps(await graph(), "empty", ""));
    await apply([
      { kind: "node.create", value: { id: "x", projectId: "p1", type: "Idea", title: "X" } },
      { kind: "node.create", value: { id: "y", projectId: "p1", type: "Idea", title: "Y" } },
      { kind: "edge.create", value: { id: "f", projectId: "p1", sourceId: "x", targetId: "y", type: "contains" } },
    ], "b");
    await apply(shareNodesOps(await graph(), ["q"], "b"));
    await env.repository.setLayout("p1", [{ nodeId: "q", x: 10, y: 20 }]);
    await env.repository.setLayout("p1", [{ nodeId: "q", x: 700, y: 800 }, { nodeId: "x", x: 40, y: 60 }], "b");
  });

  it("removes source associations from the current layer when removing a shared paper node", async () => {
    await apply([
      {kind:"node.create",value:{id:"paper",projectId:"p1",type:"Paper",title:"Paper",paperLibrary:"u",paperItemKey:"PAPER001"}},
      {kind:"paperLink.create",value:{id:"pl",projectId:"p1",nodeId:"c",library:"u",itemKey:"PAPER001",relation:"cites"}},
    ]);
    await apply(shareNodesOps(await graph(),["paper"],"b"));
    await apply(removeNodesOps(await graph(),["paper"],()=>"default"));
    const after=await graph();expect(projectLayer(after,"default").paperLinks).toHaveLength(0);
    expect(projectLayer(after,"b").nodes.some(n=>n.id==="paper")).toBe(true);
    expect(after.nodes.some(n=>n.id==="c")).toBe(true);
    await env.mutation.undo("p1");
    expect(projectLayer(await graph(),"default").paperLinks.some(link=>link.id==="pl")).toBe(true);
  });

  it("an empty primary layer still shows the nodes of every visible layer", async () => {
    const { graph: shown, nodeLayers } = combineLayers(await graph(), ["default", "b", "empty"], "empty");
    expect(shown.nodes.map((n) => n.id).sort()).toEqual(["c", "q", "x", "y"]);
    expect(shown.edges.map((e) => e.id).sort()).toEqual(["e", "f"]);
    expect(nodeLayers.get("x")).toBe("b");
    expect(combineLayers(await graph(), ["default", "empty"], "empty").graph.nodes.map((n) => n.id).sort()).toEqual(["c", "q"]);
  });

  it("draws a shared node once, at the position it has in the primary layer", async () => {
    const g = await graph();
    const fromDefault = combineLayers(g, ["default", "b"], "default");
    expect(fromDefault.graph.nodes.filter((n) => n.id === "q")).toHaveLength(1);
    expect(fromDefault.graph.layout.find((p) => p.nodeId === "q")).toMatchObject({ x: 10, y: 20 });
    expect(fromDefault.nodeLayers.get("q")).toBe("default");
    const fromB = combineLayers(g, ["default", "b"], "b");
    expect(fromB.graph.layout.find((p) => p.nodeId === "q")).toMatchObject({ x: 700, y: 800 });
    expect(fromB.nodeLayers.get("q")).toBe("b");
    // A hidden primary does not contribute its copy.
    expect(combineLayers(g, ["b"], "default").nodeLayers.get("q")).toBe("b");
  });

  it("routes new edges and links to the layer that holds their endpoints", async () => {
    const g = await graph();
    const edge = (sourceId: string, targetId: string) =>
      [{ kind: "edge.create" as const, value: { projectId: "p1", sourceId, targetId, type: "supports" as const } }];
    expect(targetLayerFor(g, edge("x", "y"), "default", ["default", "b"])).toBe("b");
    expect(targetLayerFor(g, edge("q", "c"), "b", ["default", "b"])).toBe("default");
    expect(targetLayerFor(g, edge("q", "x"), "default", ["default", "b"])).toBe("b");
    // A new child of a node in another layer goes to that layer.
    expect(targetLayerFor(g, [
      { kind: "node.create", value: { id: "n", projectId: "p1", type: "Idea", title: "N" } },
      { kind: "edge.create", value: { projectId: "p1", sourceId: "x", targetId: "n", type: "contains" } },
    ], "default", ["default", "b"])).toBe("b");
    // Nothing referenced: the primary layer.
    expect(targetLayerFor(g, [{ kind: "node.create", value: { id: "n", projectId: "p1", type: "Idea", title: "N" } }], "empty", ["default", "b"])).toBe("empty");
    // No single layer holds both endpoints: stay on the primary layer so the write is rejected, not rerouted.
    expect(targetLayerFor(g, edge("c", "x"), "default", ["default", "b"])).toBe("default");
    await expect(apply(edge("c", "x"), "default")).rejects.toThrow();
    await apply(edge("x", "y"), targetLayerFor(g, edge("x", "y"), "default", ["default", "b"]));
    expect(projectLayer(await graph(), "b").edges).toHaveLength(2);
    expect(projectLayer(await graph(), "default").edges).toHaveLength(1);
  });

  it("deleting across layers removes only the shown copy and keeps other layers intact", async () => {
    const g = await graph();
    const owner = combineLayers(g, ["default", "b"], "empty").nodeLayers;
    // q is shown from the default layer (first visible), x only lives in b.
    await apply(removeNodesOps(g, ["q", "x"], (id) => owner.get(id) ?? "empty"));
    const after = await graph();
    validateLayerGraph(after);
    expect(after.nodes.map((n) => n.id).sort()).toEqual(["c", "q", "y"]);
    const layers = layersFor(after).layers;
    expect(layers.find((l) => l.id === "default")!.nodeIds).toEqual(["c"]);
    expect(layers.find((l) => l.id === "b")!.nodeIds.sort()).toEqual(["q", "y"]);
    // The default-layer edge on q went with it; b lost only the edge of the deleted x.
    expect(after.edges.map((e) => e.id)).toEqual([]);
    expect(projectLayer(after, "b").layout.find((p) => p.nodeId === "q")).toMatchObject({ x: 700, y: 800 });
    await env.mutation.undo("p1");
    expect((await graph()).edges.map((e) => e.id).sort()).toEqual(["e", "f"]);
  });

  it("removes shared nodes from two layers in one consistent membership patch", async () => {
    await apply(shareNodesOps(await graph(), ["x"], "default"));
    await apply(shareNodesOps(await graph(), ["c"], "empty"));
    const g = await graph();
    // q shown from b, c shown from default; both stay elsewhere.
    await apply(removeNodesOps(g, ["q", "c"], (id) => (id === "q" ? "b" : "default")));
    const after = await graph();
    validateLayerGraph(after);
    const ids = (layer: string) => layersFor(after).layers.find((l) => l.id === layer)!.nodeIds.slice().sort();
    expect(ids("default")).toEqual(["q", "x"]);
    expect(ids("b")).toEqual(["x", "y"]);
    expect(ids("empty")).toEqual(["c"]);
    expect(after.nodes).toHaveLength(4);
  });
});

describe("grid snapping", () => {
  it("snaps to the nearest grid point for any gap", () => {
    expect(snapToGridPoint({ x: 29, y: -31 }, 20)).toEqual({ x: 20, y: -40 });
    expect(snapToGridPoint({ x: 30, y: 11 }, 24)).toEqual({ x: 24, y: 0 });
    expect(snapToGridPoint({ x: 3.9, y: 4 }, 8)).toEqual({ x: 0, y: 8 });
  });
  it("puts the centre of the anchor on a grid point, not its top-left corner", () => {
    for (const gap of [8, 20, 37]) {
      const node = { x: 113.4, y: -57.2, width: 190, height: 63 };
      const offset = centerSnapOffset(node, gap);
      const cx = node.x + offset.x + node.width / 2, cy = node.y + offset.y + node.height / 2;
      expect(Math.abs(cx / gap - Math.round(cx / gap))).toBeLessThan(1e-9);
      expect(Math.abs(cy / gap - Math.round(cy / gap))).toBeLessThan(1e-9);
      expect(Math.abs(offset.x)).toBeLessThanOrEqual(gap / 2);
      expect(Math.abs(offset.y)).toBeLessThanOrEqual(gap / 2);
    }
  });
  it("thins the drawn dots when zoomed out, keeping them on grid points", () => {
    expect(gridStep(20, 1)).toBe(20);
    expect(gridStep(20, 0.1)).toBe(80);
    expect(gridStep(8, 0.25) % 8).toBe(0);
  });
});
