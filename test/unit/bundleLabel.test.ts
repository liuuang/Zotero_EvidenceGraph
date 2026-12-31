import { describe, expect, it } from "vitest";
import { routeEdges, translateFrozenRoute, type EdgeRoute, type NodeBox, type Point, type RouteInput, type Routing } from "../../src/domain/edgeRouting";

const node = (x: number, y: number): NodeBox => ({ x, y, width: 190, height: 70 });
const edge = (id: string, source: string, target: string, sides: Partial<RouteInput> = {}): RouteInput => ({ id, source, target, relation: "supports", ...sides });
const LR = { sourceSide: "right", targetSide: "left" } as const;
const TB = { sourceSide: "bottom", targetSide: "top" } as const;
const route = (edges: RouteInput[], boxes: Record<string, NodeBox>, text = "支持") =>
  routeEdges(edges, new Map(Object.entries(boxes)), { bundle: true, relationLabels: { supports: text } });

/** 点到线段的距离。 */
function distance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}
/** 这条线在某一端的公共主干。 */
const trunkOf = (r: EdgeRoute, end: "source" | "target"): [Point, Point] | null => {
  const junction = end === "source" ? r.sourceJunction : r.targetJunction;
  if (!junction) return null;
  return [end === "source" ? { x: r.sourceX, y: r.sourceY } : { x: r.targetX, y: r.targetY }, junction];
};
/** 标签必须落在“组内所有成员共用”的主干上，而不只是代表分支上。 */
function expectOnSharedTrunk(result: Routing, owner: EdgeRoute): void {
  const at = { x: owner.labelX!, y: owner.labelY! };
  const members = owner.labelBundle!.map(id => result.edges.get(id)!);
  expect(members.length).toBeGreaterThanOrEqual(2);
  const shared = (["source", "target"] as const).some(end =>
    owner[end === "source" ? "sourceBundle" : "targetBundle"]?.join() === owner.labelBundle!.join() &&
    members.every(member => {
      const trunk = trunkOf(member, end);
      return trunk !== null && distance(at, trunk[0], trunk[1]) < 0.01;
    }));
  expect(shared, JSON.stringify(owner)).toBe(true);
}
function expectClear(owner: EdgeRoute, boxes: Record<string, NodeBox>, width: number, gap: number): void {
  for (const box of Object.values(boxes)) {
    const apart = owner.labelX! + width / 2 <= box.x - gap || owner.labelX! - width / 2 >= box.x + box.width + gap ||
      owner.labelY! + 11 <= box.y - gap || owner.labelY! - 11 >= box.y + box.height + gap;
    expect(apart, JSON.stringify({ owner, box })).toBe(true);
  }
}
const labels = (result: Routing) => [...result.edges.values()].filter(r => r.label === "trunk");

describe("合并连线的关系名在公共主干上", () => {
  it.each([
    ["短距离", 150, 0],
    ["中距离", 320, 0],
    ["长距离", 1500, 0],
    ["上下大幅错开", 400, 900],
  ])("多条线汇入同一节点：%s", (_name, gap, drop) => {
    const boxes = { a: node(190 + gap, 150 + drop), b: node(0, 0), c: node(0, 300) };
    const result = route([edge("ba", "b", "a", LR), edge("ca", "c", "a", LR)], boxes);
    const [owner] = labels(result);
    expectOnSharedTrunk(result, owner!);
    expectClear(owner!, boxes, 36, 16);
    expect(owner!.labelMaxWidth).toBeUndefined();
  });

  it.each([150, 320, 1500])("同一节点发出多条线，间距 %d", gap => {
    const boxes = { a: node(0, 150), b: node(190 + gap, 0), c: node(190 + gap, 300) };
    const result = route([edge("ab", "a", "b", LR), edge("ac", "a", "c", LR)], boxes);
    const [owner] = labels(result);
    expectOnSharedTrunk(result, owner!);
    expectClear(owner!, boxes, 36, 16);
  });

  it("上下走向也在主干上，且不贴节点", () => {
    const boxes = { a: node(200, 400), b: node(0, 0), c: node(400, 0) };
    const result = route([edge("ba", "b", "a", TB), edge("ca", "c", "a", TB)], boxes);
    const [owner] = labels(result);
    expectOnSharedTrunk(result, owner!);
    expectClear(owner!, boxes, 36, 16);
  });

  it("两端都合并时，两组各在自己的主干上，主干不互相越界", () => {
    const boxes = { s1: node(0, 0), s2: node(0, 300), t1: node(600, 0), t2: node(600, 300) };
    const result = route([edge("11", "s1", "t1", LR), edge("12", "s1", "t2", LR), edge("21", "s2", "t1", LR), edge("22", "s2", "t2", LR)], boxes);
    const all = labels(result);
    expect(all).toHaveLength(4);
    for (const owner of all) {
      expectOnSharedTrunk(result, owner);
      expectClear(owner, boxes, 36, 16);
    }
    for (const r of result.edges.values()) expect(r.sourceJunction!.x).toBeLessThan(r.targetJunction!.x);
  });

  it("空间够时文字在主干中点，长名称让主干变长", () => {
    const boxes = { a: node(900, 150), b: node(0, 0), c: node(0, 300) };
    const edges = [edge("ba", "b", "a", LR), edge("ca", "c", "a", LR)];
    const [short] = labels(route(edges, boxes));
    const [long] = labels(route(edges, boxes, "为研究结论提供支持"));
    expect(short!.labelX).toBeCloseTo((short!.targetX + short!.targetJunction!.x) / 2, 0);
    expect(long!.targetX - long!.targetJunction!.x).toBeGreaterThan(short!.targetX - short!.targetJunction!.x);
    expect(long!.labelMaxWidth).toBeUndefined();
  });

  it("主干不穿过挡在旁边的节点，文字也不压上去", () => {
    const boxes = { a: node(700, 150), b: node(0, 0), c: node(0, 300), near: node(440, 150) };
    const result = route([edge("ba", "b", "a", LR), edge("ca", "c", "a", LR)], boxes);
    const [owner] = labels(result);
    expect(owner!.targetJunction!.x).toBeGreaterThan(630);
    expectOnSharedTrunk(result, owner!);
  });

  it("拖动冻结路由时，主干和文字跟着所在节点走，不换到分支", () => {
    const boxes = { a: node(900, 150), b: node(0, 0), c: node(0, 300) };
    const result = route([edge("ba", "b", "a", LR), edge("ca", "c", "a", LR)], boxes);
    const [owner] = labels(result);
    const moved = translateFrozenRoute(owner!, { x: 5, y: 5 }, { x: 40, y: -30 });
    expect(moved.label).toBe("trunk");
    expect(moved.labelX).toBeCloseTo(owner!.labelX! + 40);
    expect(moved.labelY).toBeCloseTo(owner!.labelY! - 30);
    expect(moved.targetJunction).toEqual({ x: owner!.targetJunction!.x + 40, y: owner!.targetJunction!.y - 30 });
    expect(moved.sourceX).toBe(owner!.sourceX + 5);
  });
});
