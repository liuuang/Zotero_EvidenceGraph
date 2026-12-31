import { describe, expect, it } from "vitest";
import {
  createLayerOps,
  decodeLayers,
  deleteLayerOps,
  layerTree,
  layerWithDescendants,
  layersFor,
  projectRoot,
  setLayerParentOps,
  setRootOps,
} from "../../src/domain/layers";

const base = () =>
  ({
    project: { id: "p", layers: undefined },
    nodes: [],
    edges: [],
    paperLinks: [],
    evidenceLinks: [],
  }) as never;
const apply = (graph: any, ops: any[]) => ({
  ...graph,
  project: { ...graph.project, layers: ops.at(-1).patch.layers },
});

describe("项目根节点", () => {
  const withNodes = () =>
    ({ ...(base() as any), nodes: [{ id: "n1" }, { id: "n2" }] }) as never;
  it("可以设为根节点、换一个、取消；节点删除后不再算根", () => {
    let g: any = apply(withNodes(), setRootOps(withNodes(), "n1"));
    expect(projectRoot(g)).toBe("n1");
    g = apply(g, setRootOps(g, "n2"));
    expect(projectRoot(g)).toBe("n2");
    g = apply(g, setRootOps(g, null));
    expect(projectRoot(g)).toBeNull();
    g = apply(g, setRootOps(g, "n1"));
    expect(projectRoot({ ...g, nodes: [{ id: "n2" }] })).toBeNull();
    expect(() => setRootOps(g, "missing")).toThrow();
  });
});

describe("图层父子级", () => {
  it("建子图层后按树的顺序排，带深度", () => {
    let g = apply(base(), createLayerOps(base(), "a", "A"));
    g = apply(g, createLayerOps(g, "b", "B", "a"));
    g = apply(g, createLayerOps(g, "c", "C"));
    expect(layerTree(layersFor(g)).map((x) => [x.layer.id, x.depth])).toEqual([
      ["default", 0],
      ["a", 0],
      ["b", 1],
      ["c", 0],
    ]);
    expect(layerWithDescendants(layersFor(g), "a")).toEqual(["a", "b"]);
  });

  it("不能挂到自己或子孙下面；可以移回顶层", () => {
    let g = apply(base(), createLayerOps(base(), "a", "A"));
    g = apply(g, createLayerOps(g, "b", "B", "a"));
    expect(() => setLayerParentOps(g, "a", "b")).toThrow();
    expect(() => setLayerParentOps(g, "a", "a")).toThrow();
    g = apply(g, setLayerParentOps(g, "b", undefined));
    expect(layersFor(g).layers.find((l) => l.id === "b")?.parentId).toBeUndefined();
  });

  it("删除父图层时子图层上移一级", () => {
    let g = apply(base(), createLayerOps(base(), "a", "A"));
    g = apply(g, createLayerOps(g, "b", "B", "a"));
    g = apply(g, createLayerOps(g, "c", "C", "b"));
    g = apply(g, deleteLayerOps(g, "b"));
    expect(layersFor(g).layers.find((l) => l.id === "c")?.parentId).toBe("a");
  });

  it("数据里出现环或不存在的父图层时拒绝", () => {
    const layer = (id: string, parentId?: string) => ({
      id,
      title: id,
      nodeIds: [],
      edgeIds: [],
      paperLinkIds: [],
      evidenceLinkIds: [],
      ...(parentId ? { parentId } : {}),
    });
    const raw = (layers: unknown[]) => JSON.stringify({ version: 1, layers });
    expect(() => decodeLayers(raw([layer("default"), layer("a", "b"), layer("b", "a")]))).toThrow();
    expect(() => decodeLayers(raw([layer("default"), layer("a", "x")]))).toThrow();
  });
});
