import { routeEdges, bezierControls, bezierAt } from "./edgeRouting";
import type { LayoutPosition } from "./model";
import { hierarchyRelation } from "./structure";

/** 节点宽 190、高约 70（三行标题时约 95），间距要给连线和关系名称留出位置。 */
const SPACING = {
  vertical: { layer: 170, size: 190, margin: 60 },
  horizontal: { layer: 340, size: 90, margin: 40 },
} as const;
/** 跨层连线经过的中间层占的宽度，只用来让线绕开节点，不画出来。 */
const DUMMY_SIZE = 16;
const ORDER_SWEEPS = 8;
const POSITION_SWEEPS = 6;
const TRANSPOSE_PASSES = 12;

/** 线性布局：主线按研究阶段从左到右，辅助内容在主线上下展开。 */
const LINEAR_X_GAP = 330;
const LINEAR_PARALLEL_GAP = 150;
const LINEAR_COMPONENT_GAP = 260;
const LINEAR_SUPPORT_GAP = 160;
const LINEAR_SUPPORT_X_GAP = 120;
const LINEAR_SUPPORT_FOLLOW_GAP = 70;
const LINEAR_NODE = { width: 190, height: 90 } as const;
/** 多个独立子问题各占一条横向轨道；间距要容纳轨道上下的辅助节点。 */
const LINEAR_LANE_GAP = 300;
const MAX_LINEAR_LANES = 64;
const MAINLINE_TYPES = new Set(["Question", "Idea", "Method"]);
const ABOVE_MAIN_TYPES = new Set(["Warrant", "Concept"]);
const BELOW_MAIN_TYPES = new Set(["EvidenceRecord", "Paper"]);
const SUPPORT_COLUMN = new Map([
  ["Paper", 3],
  ["EvidenceRecord", 2],
  ["Warrant", 1],
  ["Concept", 1],
]);
const LINEAR_TYPE_ORDER = new Map(
  ["Question", "Idea", "Method"].map((type, index) => [
    type,
    index,
  ]),
);

/** 新建子节点时用的固定间距。 */
const CHILD_X_GAP = 240;
const CHILD_Y_GAP = 110;

export type LayoutDirection = "vertical" | "horizontal";

export interface LayoutLink {
  source: string;
  target: string;
  /** 只有“包含”决定上下级；不给关系时所有连线都按方向分层。 */
  relation?: string;
}

export interface LinearLayoutNode {
  id: string;
  type: string;
}

export interface LinearBranchAnalysis {
  hub: string;
  laneRoots: string[];
}

/** 按实际直线算交叉时的规模上限（连线条数）；更大的图只用前面的排序，避免卡顿。 */
const GEOMETRIC_LIMIT = 400;
const SIFT_PASSES = 4;
/** 最后一步局部搜索的工作量上限：评分次数 = 这个数 / 连线数的平方。 */
const SCORE_BUDGET = 200000;

/** 两条线段（层号, 层内相对位置）是否相交；只在端点相碰不算。 */
function segmentsCross(
  ax1: number, ay1: number, ax2: number, ay2: number,
  bx1: number, by1: number, bx2: number, by2: number,
): boolean {
  const d = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = d(bx1, by1, bx2, by2, ax1, ay1);
  const d2 = d(bx1, by1, bx2, by2, ax2, ay2);
  const d3 = d(ax1, ay1, ax2, ay2, bx1, by1);
  const d4 = d(ax1, ay1, ax2, ay2, bx2, by2);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** 层级关系按设置（默认“包含”），见 structure.ts。 */
const HIERARCHY_OF = hierarchyRelation;

/**
 * 自动排版：分层排列（上下排版从上到下，左右排版从左到右）。
 *
 * 1. 分层：有“包含”关系时，层级只由“包含”决定；其他节点挂在离它最近的已分层节点的下一层，
 *    这样“支持”“依赖”等关系不会把研究问题推到很深的层。没有“包含”关系的一组按连线方向分层，
 *    只往外连、没有上级的节点放到它所连节点的上一层，而不是都挤在第一层。
 * 2. 跨多层的连线经过的每一层都占一个小位置，同层按相邻层的平均位置反复排序，减少交叉。
 * 3. 每个节点尽量对准相连的节点，同层之间保持间距。
 * 4. 互不相连的几组分开摆放。
 *
 * 只生成位置，不改变任何科研关系。
 */
export function treeLayout(
  nodeIds: readonly string[],
  links: readonly LayoutLink[],
  direction: LayoutDirection = "vertical",
): LayoutPosition[] {
  const spacing = SPACING[direction];
  const known = new Set(nodeIds);
  const seen = new Set<string>();
  const edges: LayoutLink[] = [];
  for (const link of links) {
    const key = `${link.source}\n${link.target}`;
    if (!known.has(link.source) || !known.has(link.target) || link.source === link.target) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push(link);
  }

  const positions: LayoutPosition[] = [];
  let offset = 0;
  for (const component of components(nodeIds, edges)) {
    const members = new Set(component);
    const own = edges.filter((e) => members.has(e.source));
    const placed = layoutComponent(component, own, spacing);
    const crosses = placed.map((p) => p.cross);
    const min = Math.min(...crosses);
    const max = Math.max(...crosses);
    for (const p of placed) {
      const cross = p.cross - min + offset;
      const main = p.rank * spacing.layer;
      positions.push(
        direction === "vertical"
          ? { nodeId: p.id, x: cross, y: main }
          : { nodeId: p.id, x: main, y: cross },
      );
    }
    offset += max - min + spacing.size + spacing.margin * 2;
  }
  return positions;
}

/** 不分方向的连通分量。大的在前，同样大小按输入顺序。 */
function components(nodeIds: readonly string[], edges: readonly LayoutLink[]): string[][] {
  const neighbors = new Map(nodeIds.map((id) => [id, [] as string[]]));
  for (const { source, target } of edges) {
    neighbors.get(source)!.push(target);
    neighbors.get(target)!.push(source);
  }
  const visited = new Set<string>();
  const result: string[][] = [];
  for (const start of nodeIds) {
    if (visited.has(start)) continue;
    const group: string[] = [];
    const stack = [start];
    visited.add(start);
    while (stack.length > 0) {
      const id = stack.pop()!;
      group.push(id);
      for (const next of neighbors.get(id)!) {
        if (!visited.has(next)) {
          visited.add(next);
          stack.push(next);
        }
      }
    }
    const order = new Map(nodeIds.map((id, index) => [id, index]));
    group.sort((a, b) => order.get(a)! - order.get(b)!);
    result.push(group);
  }
  return result.sort((a, b) => b.length - a.length);
}

interface Placed {
  id: string;
  rank: number;
  cross: number;
}

interface LayerItem {
  id: string;
  dummy: boolean;
}

/** 按方向分层：去掉成环的连线，最长路径分层，再把没有上级的节点拉到所连节点的上一层。 */
function rankByDirection(ids: readonly string[], edges: readonly LayoutLink[]): Map<string, number> {
  const out = new Map(ids.map((id) => [id, [] as string[]]));
  for (const { source, target } of edges) out.get(source)!.push(target);
  const hasIncoming = new Set(edges.map((e) => e.target));
  const state = new Map<string, "open" | "done">();
  const dag: LayoutLink[] = [];
  const visit = (id: string) => {
    state.set(id, "open");
    for (const next of out.get(id)!) {
      const s = state.get(next);
      if (s === "open") continue;
      dag.push({ source: id, target: next });
      if (!s) visit(next);
    }
    state.set(id, "done");
  };
  for (const id of ids) if (!hasIncoming.has(id) && !state.has(id)) visit(id);
  for (const id of ids) if (!state.has(id)) visit(id);

  const preds = new Map(ids.map((id) => [id, [] as string[]]));
  const succs = new Map(ids.map((id) => [id, [] as string[]]));
  for (const { source, target } of dag) {
    succs.get(source)!.push(target);
    preds.get(target)!.push(source);
  }
  const indegree = new Map(ids.map((id) => [id, preds.get(id)!.length]));
  const topo: string[] = [];
  const queue = ids.filter((id) => indegree.get(id) === 0);
  while (queue.length > 0) {
    const id = queue.shift()!;
    topo.push(id);
    for (const next of succs.get(id)!) {
      indegree.set(next, indegree.get(next)! - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }

  const rank = new Map<string, number>();
  for (const id of topo) {
    rank.set(id, Math.max(0, ...preds.get(id)!.map((p) => rank.get(p)! + 1)));
  }
  for (const id of [...topo].reverse()) {
    if (preds.get(id)!.length > 0 || succs.get(id)!.length === 0) continue;
    rank.set(id, Math.min(...succs.get(id)!.map((s) => rank.get(s)!)) - 1);
  }
  return rank;
}

/** 有“包含”关系时：层级只由它决定，其余节点挂到离它最近的已分层节点下一层。 */
function rankByHierarchy(ids: readonly string[], edges: readonly LayoutLink[]): Map<string, number> {
  const tree = edges.filter((e) => e.relation === HIERARCHY_OF());
  const members = [...new Set(tree.flatMap((e) => [e.source, e.target]))];
  const order = new Map(ids.map((id, index) => [id, index]));
  members.sort((a, b) => order.get(a)! - order.get(b)!);
  const rank = rankByDirection(members, tree);
  // 包含关系里只有往外连的节点也按根处理，不往下拉。
  const lowest = Math.min(...rank.values());
  for (const id of members) rank.set(id, rank.get(id)! - lowest);

  const neighbors = new Map(ids.map((id) => [id, [] as string[]]));
  for (const { source, target } of edges) {
    neighbors.get(source)!.push(target);
    neighbors.get(target)!.push(source);
  }
  // 从浅的层开始逐层向外，每个节点挂在最先碰到它的那个节点下面。
  const queue = [...members].sort((a, b) => rank.get(a)! - rank.get(b)!);
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]!;
    for (const next of neighbors.get(id)!) {
      if (rank.has(next)) continue;
      rank.set(next, rank.get(id)! + 1);
      queue.push(next);
    }
  }
  return rank;
}

function layoutComponent(
  ids: readonly string[],
  edges: readonly LayoutLink[],
  spacing: { size: number; margin: number },
): Placed[] {
  if (ids.length === 1) return [{ id: ids[0]!, rank: 0, cross: 0 }];

  // 1. 分层。
  const rank = edges.some((e) => e.relation === HIERARCHY_OF())
    ? rankByHierarchy(ids, edges)
    : rankByDirection(ids, edges);
  const lowest = Math.min(...rank.values());
  for (const id of ids) rank.set(id, rank.get(id)! - lowest);

  // 连线按层的先后定方向，同层的连线不参与排序。
  const dag: LayoutLink[] = [];
  for (const { source, target } of edges) {
    const a = rank.get(source)!;
    const b = rank.get(target)!;
    if (a < b) dag.push({ source, target });
    else if (b < a) dag.push({ source: target, target: source });
  }
  const preds = new Map(ids.map((id) => [id, [] as string[]]));
  const succs = new Map(ids.map((id) => [id, [] as string[]]));
  for (const { source, target } of dag) {
    succs.get(source)!.push(target);
    preds.get(target)!.push(source);
  }
  const topo = [...ids].sort((a, b) => rank.get(a)! - rank.get(b)!);

  // 2. 跨层的连线在中间每层放一个占位点。
  const layerCount = Math.max(...rank.values()) + 1;
  const layers: LayerItem[][] = Array.from({ length: layerCount }, () => []);
  const up = new Map<string, string[]>();
  const down = new Map<string, string[]>();
  const link = (from: string, to: string) => {
    (down.get(from) ?? down.set(from, []).get(from)!).push(to);
    (up.get(to) ?? up.set(to, []).get(to)!).push(from);
  };
  // 初始顺序：从没有上级的节点深度优先，相连的节点自然挨在一起；“包含”的子节点优先。
  const isChild = new Set(
    edges.filter((e) => e.relation === HIERARCHY_OF()).map((e) => `${e.source}\n${e.target}`),
  );
  const firstSeen = new Map<string, number>();
  const walk = (id: string) => {
    if (firstSeen.has(id)) return;
    firstSeen.set(id, firstSeen.size);
    const next = [...succs.get(id)!].sort(
      (a, b) => Number(isChild.has(`${id}\n${b}`)) - Number(isChild.has(`${id}\n${a}`)),
    );
    for (const child of next) walk(child);
  };
  for (const id of topo) if (preds.get(id)!.length === 0) walk(id);
  for (const id of ids) walk(id);

  for (const id of [...ids].sort((a, b) => firstSeen.get(a)! - firstSeen.get(b)!)) {
    layers[rank.get(id)!]!.push({ id, dummy: false });
  }
  let dummyCount = 0;
  for (const { source, target } of dag) {
    let previous = source;
    for (let r = rank.get(source)! + 1; r < rank.get(target)!; r++) {
      const dummy = `\u0000dummy${dummyCount++}`;
      layers[r]!.push({ id: dummy, dummy: true });
      link(previous, dummy);
      previous = dummy;
    }
    link(previous, target);
  }

  // 同层按相邻层的平均位置排序，上下交替多轮。
  const indexOf = new Map<string, number>();
  const reindex = () =>
    layers.forEach((layer) => layer.forEach((item, index) => indexOf.set(item.id, index)));
  reindex();
  const barycenter = (id: string, neighbors: Map<string, string[]>) => {
    const list = neighbors.get(id) ?? [];
    if (list.length === 0) return null;
    return list.reduce((sum, n) => sum + indexOf.get(n)!, 0) / list.length;
  };
  // 相邻两层之间的交叉数：两条线在上一层和下一层的先后顺序相反就交叉一次。
  const crossingsBetween = (r: number) => {
    if (r < 0 || r + 1 >= layers.length) return 0;
    const pairs: [number, number][] = [];
    for (const item of layers[r]!) {
      for (const next of down.get(item.id) ?? []) pairs.push([indexOf.get(item.id)!, indexOf.get(next)!]);
    }
    let count = 0;
    for (let i = 0; i < pairs.length; i++) {
      for (let j = i + 1; j < pairs.length; j++) {
        const [a1, a2] = pairs[i]!;
        const [b1, b2] = pairs[j]!;
        if ((a1 - b1) * (a2 - b2) < 0) count++;
      }
    }
    return count;
  };
  const totalCrossings = () => layers.reduce((sum, _, r) => sum + crossingsBetween(r), 0);
  // 排序过程中交叉数会来回变，记下最少的那一次。
  let best = layers.map((layer) => [...layer]);
  let bestCrossings = totalCrossings();
  const keepIfBetter = () => {
    const now = totalCrossings();
    if (now < bestCrossings) {
      bestCrossings = now;
      best = layers.map((layer) => [...layer]);
    }
  };
  for (let sweep = 0; sweep < ORDER_SWEEPS; sweep++) {
    const downward = sweep % 2 === 0;
    const order = downward ? layers.keys() : [...layers.keys()].reverse();
    for (const r of order) {
      const layer = layers[r]!;
      const keyed = layer.map((item, index) => ({
        item,
        key: barycenter(item.id, downward ? up : down) ?? index,
        index,
      }));
      keyed.sort((a, b) => a.key - b.key || a.index - b.index);
      layers[r] = keyed.map((k) => k.item);
      layers[r]!.forEach((item, index) => indexOf.set(item.id, index));
    }
    keepIfBetter();
  }
  best.forEach((layer, r) => (layers[r] = layer));
  reindex();

  // 3. 微调：同层相邻两个对调后交叉更少就对调，直到不再变少。
  //    平均位置排序对“一对一、方向相反”的两条线常常无能为力，这一步专门解开这种交叉。
  for (let pass = 0; pass < TRANSPOSE_PASSES; pass++) {
    let improved = false;
    for (let r = 0; r < layers.length; r++) {
      const layer = layers[r]!;
      for (let i = 0; i + 1 < layer.length; i++) {
        const before = crossingsBetween(r - 1) + crossingsBetween(r);
        [layer[i], layer[i + 1]] = [layer[i + 1]!, layer[i]!];
        indexOf.set(layer[i]!.id, i);
        indexOf.set(layer[i + 1]!.id, i + 1);
        if (crossingsBetween(r - 1) + crossingsBetween(r) < before) {
          improved = true;
        } else {
          [layer[i], layer[i + 1]] = [layer[i + 1]!, layer[i]!];
          indexOf.set(layer[i]!.id, i);
          indexOf.set(layer[i + 1]!.id, i + 1);
        }
      }
    }
    if (!improved) break;
  }

  // 3b. 按实际画出来的样子再调一遍：画布上的连线是从起点直接连到终点的，不经过占位点，
  //     所以占位点只帮上面排了个大致顺序。这里去掉占位点，把每条线当作两端之间的直线，
  //     逐个把节点挪到本层里交叉最少的位置（“筛选”法），直到不再变少。图太大时跳过，避免卡顿。
  if (dag.length <= GEOMETRIC_LIMIT) {
    for (let r = 0; r < layers.length; r++) layers[r] = layers[r]!.filter((item) => !item.dummy);
    const place = new Map<string, number>();
    const renumber = (r: number) => {
      const layer = layers[r]!;
      // 用 0～1 之间的相对位置，层里节点多少不同也能比较。
      layer.forEach((item, i) => place.set(item.id, (i + 1) / (layer.length + 1)));
    };
    layers.forEach((_, r) => renumber(r));
    const segments = dag.map(({ source, target }) => ({ source, target }));
    /** 和 touched 里节点相连的线，与其他所有线之间的交叉数（挪动一个节点只影响这些）。 */
    const crossingsOf = (touched: Set<string>) => {
      let count = 0;
      for (let i = 0; i < segments.length; i++) {
        const a = segments[i]!;
        if (!touched.has(a.source) && !touched.has(a.target)) continue;
        for (let j = 0; j < segments.length; j++) {
          if (j === i) continue;
          const b = segments[j]!;
          if (a.source === b.source || a.source === b.target || a.target === b.source || a.target === b.target) continue;
          if (segmentsCross(
            rank.get(a.source)!, place.get(a.source)!, rank.get(a.target)!, place.get(a.target)!,
            rank.get(b.source)!, place.get(b.source)!, rank.get(b.target)!, place.get(b.target)!,
          )) count++;
        }
      }
      return count;
    };
    for (let pass = 0; pass < SIFT_PASSES; pass++) {
      let improved = false;
      for (let r = 0; r < layers.length; r++) {
        const layer = layers[r]!;
        for (const item of [...layer]) {
          const touched = new Set([item.id]);
          const from = layer.indexOf(item);
          let bestAt = from;
          let bestCount = crossingsOf(touched);
          layer.splice(from, 1);
          for (let at = 0; at <= layer.length; at++) {
            if (at === from) continue;
            layer.splice(at, 0, item);
            renumber(r);
            const count = crossingsOf(touched);
            if (count < bestCount) {
              bestCount = count;
              bestAt = at;
            }
            layer.splice(at, 1);
          }
          layer.splice(bestAt, 0, item);
          renumber(r);
          if (bestAt !== from) improved = true;
        }
      }
      if (!improved) break;
    }
    reindex();
    // 占位点去掉了，对齐时直接按真实的两端对齐。
    up.clear();
    down.clear();
    for (const { source, target } of dag) link(source, target);
  }

  // 4. 坐标：先按顺序排开，再让每个点对准相连的点，同时保持间距。
  const sizeOf = (item: LayerItem) => (item.dummy ? DUMMY_SIZE : spacing.size);
  const gap = (a: LayerItem, b: LayerItem) => (sizeOf(a) + sizeOf(b)) / 2 + spacing.margin;
  const cross = new Map<string, number>();
  for (const layer of layers) {
    let x = 0;
    layer.forEach((item, index) => {
      if (index > 0) x += gap(layer[index - 1]!, item);
      cross.set(item.id, x);
    });
  }

  /** 先尽量满足期望位置，再从两头各推一遍保证间距，取两者的平均。 */
  const settle = (layer: LayerItem[], wanted: number[]) => {
    const n = layer.length;
    const left = [...wanted];
    for (let i = 1; i < n; i++) left[i] = Math.max(left[i]!, left[i - 1]! + gap(layer[i - 1]!, layer[i]!));
    const right = [...wanted];
    for (let i = n - 2; i >= 0; i--) right[i] = Math.min(right[i]!, right[i + 1]! - gap(layer[i]!, layer[i + 1]!));
    layer.forEach((item, i) => cross.set(item.id, (left[i]! + right[i]!) / 2));
  };
  const align = (neighbors: Map<string, string[]>, order: number[]) => {
    for (const r of order) {
      const layer = layers[r]!;
      const wanted = layer.map((item) => {
        const list = neighbors.get(item.id) ?? [];
        return list.length === 0
          ? cross.get(item.id)!
          : list.reduce((sum, n) => sum + cross.get(n)!, 0) / list.length;
      });
      settle(layer, wanted);
    }
  };
  const forward = [...layers.keys()];
  const backward = [...forward].reverse();
  for (let sweep = 0; sweep < POSITION_SWEEPS; sweep++) {
    align(up, forward);
    align(down, backward);
  }

  // 最后按真实坐标优化：交叉优先，其次缩短长线；保持层号和节点间距。
  if (dag.length <= 60 && ids.length <= 40) {
    const horizontal = spacing.size === SPACING.horizontal.size;
    const relationOf = new Map(edges.map(link => [`${link.source}\n${link.target}`, link.relation ?? ""]));
    const routed = dag.map((e, i) => ({ ...e, id: String(i), relation: relationOf.get(`${e.source}\n${e.target}`) ?? relationOf.get(`${e.target}\n${e.source}`) ?? "" }));
    // 这一步在主线程上跑，按连线数限制评分次数（结果确定，不依赖机器快慢），点排版不能卡住。
    let budget = Math.ceil(SCORE_BUDGET / Math.max(1, dag.length * dag.length));
    const score = () => {
      budget--;
      const boxes = new Map(ids.map(id => [id, {
        x: horizontal ? rank.get(id)! * SPACING.horizontal.layer : cross.get(id)!,
        y: horizontal ? cross.get(id)! : rank.get(id)! * SPACING.vertical.layer,
        width: 190, height: 90,
      }]));
      const routes = routeEdges(routed, boxes, { bundle: true, avoidObstacles: false, skipLabels: true });
      const paths = dag.map((_, i) => {
        const r = routes.edges.get(String(i))!;
        const a = r.sourceJunction ?? { x: r.sourceX, y: r.sourceY }, b = r.targetJunction ?? { x: r.targetX, y: r.targetY };
        const [c, d] = bezierControls(a, r.sourceSide, b, r.targetSide, 0.5);
        const points = Array.from({ length: 9 }, (_, k) => bezierAt(a, c, d, b, k / 8));
        const xs = points.map(p => p.x), ys = points.map(p => p.y);
        return { points, minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
      });
      let result = 0;
      for (let i = 0; i < dag.length; i++) {
        const a = dag[i]!, p = paths[i]!;
        const delta = cross.get(a.source)! - cross.get(a.target)!;
        result += delta * delta;
        for (let j = i + 1; j < dag.length; j++) {
          const b = dag[j]!, q = paths[j]!;
          if (a.source === b.source || a.source === b.target || a.target === b.source || a.target === b.target) continue;
          // 外接框不相交的两条线不可能交叉，省掉 64 次线段判断。
          if (p.maxX < q.minX || q.maxX < p.minX || p.maxY < q.minY || q.maxY < p.minY) continue;
          if (p.points.some((u, k) => k > 0 && q.points.some((v, m) => m > 0 && segmentsCross(
            p.points[k - 1]!.x, p.points[k - 1]!.y, u.x, u.y,
            q.points[m - 1]!.x, q.points[m - 1]!.y, v.x, v.y)))) result += 1e8;
        }
      }
      return result;
    };
    let current = score();
    for (let pass = 0; pass < 8 && budget > 0; pass++) {
      let changed = false;
      for (const id of ids) {
        if (budget <= 0) break;
        const peers = ids.filter(other => other !== id && rank.get(other) === rank.get(id));
        const neighbors = [...preds.get(id)!, ...succs.get(id)!];
        if (!neighbors.length) continue;
        const original = cross.get(id)!;
        let best = original;
        const targets = neighbors.map(n => cross.get(n)!);
        targets.push(targets.reduce((a, b) => a + b, 0) / targets.length);
        for (const position of [...targets, original]) {
          for (const offset of [-2, -1, -0.5, 0.5, 1, 2]) targets.push(position + offset * (spacing.size + spacing.margin));
        }
        for (const peer of peers) targets.push(cross.get(peer)! - spacing.size - spacing.margin, cross.get(peer)! + spacing.size + spacing.margin);
        for (const target of new Set(targets)) {
          if (budget <= 0) break;
          if (target === original || peers.some(peer => Math.abs(cross.get(peer)! - target) < spacing.size + spacing.margin - 0.01)) continue;
          cross.set(id, target);
          const next = score();
          if (next < current) { current = next; best = target; }
        }
        cross.set(id, best);
        if (best !== original) changed = true;
      }
      // 同层直接交换也要试，避免逐点移动被间距约束困在局部最优。
      for (let i = 0; i < ids.length && budget > 0; i++) for (let j = i + 1; j < ids.length && budget > 0; j++) {
        const a = ids[i]!, b = ids[j]!;
        if (rank.get(a) !== rank.get(b)) continue;
        const x = cross.get(a)!, y = cross.get(b)!;
        cross.set(a, y); cross.set(b, x);
        const next = score();
        if (next < current) { current = next; changed = true; }
        else { cross.set(a, x); cross.set(b, y); }
      }
      if (!changed) break;
    }
  }
  return ids.map((id) => ({ id, rank: rank.get(id)!, cross: cross.get(id)! }));
}

/**
 * 线性研究布局：
 * - 问题、想法、行动组成主线，按研究阶段从左到右。
 * - 同一阶段有多条并行思路时上下错开，形成平行线。
 * - 依据和概念在主线之上；证据和文献在主线之下。
 * - 辅助节点靠近它所连接的主线节点，并沿同一侧继续错层，避免重叠。
 */
export function linearLayout(
  nodes: readonly LinearLayoutNode[],
  links: readonly LayoutLink[],
): LayoutPosition[] {
  const unique = [...new Map(nodes.map((node) => [node.id, node])).values()];
  if (unique.length === 0) return [];
  const known = new Set(unique.map((node) => node.id));
  const inputOrder = new Map(unique.map((node, index) => [node.id, index]));
  const typeOf = new Map(unique.map((node) => [node.id, node.type]));
  const edges: LayoutLink[] = [];
  const seen = new Set<string>();
  for (const link of links) {
    if (!known.has(link.source) || !known.has(link.target) || link.source === link.target) continue;
    const key = `${link.source}\n${link.target}\n${link.relation ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push(link);
  }
  const incident = new Map(unique.map((node) => [node.id, [] as LayoutLink[]]));
  for (const link of edges) {
    incident.get(link.source)!.push(link);
    incident.get(link.target)!.push(link);
  }

  const ignored = new Set(["contains", "cites", "informs"]);
  const branch = linearBranchBlock(unique, edges);
  if (branch) {
    return researchTrackLayout(unique, edges, incident, typeOf, inputOrder, branch);
  }
  const main = new Set(
    unique.filter((node) => MAINLINE_TYPES.has(node.type)).map((node) => node.id),
  );
  // 自定义节点如果同时连接两条以上主线，作为并行的研究步骤；其余放到侧边。
  for (const node of unique) {
    if (
      main.has(node.id) ||
      MAINLINE_TYPES.has(node.type) ||
      ABOVE_MAIN_TYPES.has(node.type) ||
      BELOW_MAIN_TYPES.has(node.type)
    )
      continue;
    const coreNeighbors = new Set(
      incident
        .get(node.id)!
        .filter((link) => !ignored.has(link.relation ?? ""))
        .flatMap((link) => [link.source, link.target])
        .filter((id) => id !== node.id && main.has(id)),
    );
    if (coreNeighbors.size >= 2) main.add(node.id);
  }
  const mainIds = unique.filter((node) => main.has(node.id)).map((node) => node.id);
  const sideIds = unique.filter((node) => !main.has(node.id)).map((node) => node.id);
  const mainEdges = edges.filter(
    (link) =>
      main.has(link.source) &&
      main.has(link.target) &&
      !ignored.has(link.relation ?? ""),
  );
  const mainComponents = components(mainIds, mainEdges);
  const componentLayouts = mainComponents.map((ids) => {
    const rank = linearRanks(ids, mainEdges, typeOf, inputOrder);
    const groups = new Map<number, string[]>();
    for (const id of ids) {
      const level = rank.get(id)!;
      const group = groups.get(level) ?? [];
      group.push(id);
      groups.set(level, group);
    }
    for (const group of groups.values()) {
      group.sort(
        (a, b) =>
          typeOrder(typeOf.get(a)!) - typeOrder(typeOf.get(b)!) ||
          inputOrder.get(a)! - inputOrder.get(b)!,
      );
    }
    const maxParallel = Math.max(1, ...[...groups.values()].map((group) => group.length));
    return { ids, rank, groups, maxParallel };
  });
  const totalHeight =
    componentLayouts.reduce(
      (sum, component) => sum + (component.maxParallel - 1) * LINEAR_PARALLEL_GAP,
      0,
    ) +
    Math.max(0, componentLayouts.length - 1) * LINEAR_COMPONENT_GAP;
  let cursorY = -totalHeight / 2;
  const positions = new Map<string, { x: number; y: number }>();
  for (const component of componentLayouts) {
    const height = (component.maxParallel - 1) * LINEAR_PARALLEL_GAP;
    const centerY = cursorY + height / 2;
    for (const [level, group] of [...component.groups].sort(([a], [b]) => a - b)) {
      group.forEach((id, index) => {
        positions.set(id, {
          x: level * LINEAR_X_GAP,
          y: centerY + (index - (group.length - 1) / 2) * LINEAR_PARALLEL_GAP,
        });
      });
    }
    cursorY += height + LINEAR_COMPONENT_GAP;
  }

  const boxes = [...positions].map(([id, point]) => ({ id, ...point, ...LINEAR_NODE }));
  const collides = (x: number, y: number) =>
    boxes.some(
      (box) =>
        Math.abs(box.x - x) < LINEAR_NODE.width + 20 &&
        Math.abs(box.y - y) < LINEAR_NODE.height + 20,
    );
  const placeSupport = (id: string, x: number, y: number, direction: -1 | 1) => {
    let candidateY = y;
    while (collides(x, candidateY)) candidateY += direction * LINEAR_SUPPORT_GAP;
    positions.set(id, { x, y: candidateY });
    boxes.push({ id, x, y: candidateY, ...LINEAR_NODE });
  };
  const anchorOf = (id: string): { id: string; depth: number } | null => {
    const visited = new Set([id]);
    let frontier = [id];
    for (let depth = 1; frontier.length > 0; depth++) {
      const next: string[] = [];
      for (const current of frontier) {
        for (const link of incident.get(current) ?? []) {
          if (link.relation === "contains") continue;
          const other = link.source === current ? link.target : link.source;
          if (visited.has(other)) continue;
          visited.add(other);
          if (main.has(other)) return { id: other, depth };
          next.push(other);
        }
      }
      frontier = next;
    }
    return null;
  };
  // 离主线近的先放，理由这类主线上方的节点又先于证据，后放的节点才能跟着已放好的邻居走。
  const placeOrder = sideIds
    .map((id, index) => ({ id, index, anchor: anchorOf(id) }))
    .filter((item): item is { id: string; index: number; anchor: { id: string; depth: number } } => item.anchor !== null)
    .sort((a, b) =>
      a.anchor.depth - b.anchor.depth ||
      Number(BELOW_MAIN_TYPES.has(typeOf.get(a.id)!)) - Number(BELOW_MAIN_TYPES.has(typeOf.get(b.id)!)) ||
      a.index - b.index);
  const supportSlots = new Map<string, number>();
  const anchored = new Set<string>();
  for (const { id, index, anchor } of placeOrder) {
    const point = positions.get(anchor.id)!;
    const type = typeOf.get(id)!;
    const typeDirection = BELOW_MAIN_TYPES.has(type)
      ? 1
      : ABOVE_MAIN_TYPES.has(type)
        ? -1
        : index % 2 === 0
          ? -1
          : 1;
    // 已放好的辅助邻居在哪一侧，这个节点就放哪一侧，否则连线要竖着穿过主线。
    // 证据对文献的引用只是出处，不决定证据放哪边；文献自己要跟着证据走。
    const placedNeighbors = (incident.get(id) ?? [])
      .filter(link => link.relation !== "contains" && (type === "Paper" || link.relation !== "cites"))
      .map(link => (link.source === id ? link.target : link.source))
      .filter(other => !main.has(other) && positions.has(other) && positions.get(other)!.y !== point.y);
    const votes = placedNeighbors.reduce((sum, other) => sum + Math.sign(positions.get(other)!.y - point.y), 0);
    const direction = (votes > 0 ? 1 : votes < 0 ? -1 : placedNeighbors.length ? Math.sign(positions.get(placedNeighbors[0]!)!.y - point.y) : typeDirection) as -1 | 1;
    const follow = placedNeighbors.find(other => Math.sign(positions.get(other)!.y - point.y) === direction);
    if (follow) {
      // 放在所跟节点的左边同一高度，放不下时沿同一侧继续向外错开。
      const reference = positions.get(follow)!;
      placeSupport(id, reference.x - LINEAR_NODE.width - LINEAR_SUPPORT_FOLLOW_GAP, reference.y, direction);
      anchored.add(id);
      continue;
    }
    const key = `${anchor.id}:${direction}`;
    const slot = supportSlots.get(key) ?? 0;
    supportSlots.set(key, slot + 1);
    const column = SUPPORT_COLUMN.get(type) ?? Math.min(3, anchor.depth);
    placeSupport(
      id,
      // 来源链从主线的左边汇入：文献最左，其次是证据，再是主题或理由。
      point.x - column * LINEAR_SUPPORT_X_GAP,
      point.y + direction * (LINEAR_SUPPORT_GAP + slot * (LINEAR_NODE.height + 34)),
      direction,
    );
    anchored.add(id);
  }

  const unanchored = sideIds.filter((id) => !anchored.has(id));
  const bottom = Math.max(0, ...boxes.map((box) => box.y)) + 190;
  unanchored.forEach((id, index) => {
    placeSupport(id, (index % 4) * LINEAR_X_GAP, bottom + Math.floor(index / 4) * 150, 1);
  });
  // 极少数自定义节点没有被识别为主线，也不会从结果里消失。
  for (const node of unique) {
    if (!positions.has(node.id)) {
      placeSupport(node.id, bottom, boxes.length * 120, 1);
    }
  }
  return unique.map((node) => ({ nodeId: node.id, ...positions.get(node.id)! }));
}

/** 给界面的分步排版预览使用：先只返回树杈枢纽和板块入口。 */
export function analyzeLinearBranches(
  nodes: readonly LinearLayoutNode[],
  links: readonly LayoutLink[],
): LinearBranchAnalysis | null {
  const unique = [...new Map(nodes.map((node) => [node.id, node])).values()];
  const known = new Set(unique.map((node) => node.id));
  const edges = links.filter(
    (link) => known.has(link.source) && known.has(link.target),
  );
  const branch = linearBranchBlock(unique, edges);
  return branch ? { hub: branch.hub, laneRoots: branch.lanes } : null;
}

interface LinearBranchBlock {
  hub: string;
  lanes: string[];
}

/**
 * 先识别树杈结构：一个枢纽节点下面至少有三个分支，且多数分支本身很短。
 * 这些直接子节点就是大板块入口；主板块优先，短小的枝叶板块随后。
 */
function linearBranchBlock(
  nodes: readonly LinearLayoutNode[],
  edges: readonly LayoutLink[],
): LinearBranchBlock | null {
  const known = new Set(nodes.map((node) => node.id));
  const typeOf = new Map(nodes.map((node) => [node.id, node.type]));
  const children = new Map<string, string[]>();
  for (const edge of edges) {
    if (
      edge.relation === HIERARCHY_OF() &&
      known.has(edge.source) &&
      known.has(edge.target) &&
      edge.source !== edge.target
    ) {
      const list = children.get(edge.source) ?? [];
      list.push(edge.target);
      children.set(edge.source, [...new Set(list)]);
    }
  }

  const subtreeSize = (root: string, seen = new Set<string>()): number => {
    if (seen.has(root)) return 0;
    seen.add(root);
    return 1 + (children.get(root) ?? []).reduce(
      (sum, child) => sum + subtreeSize(child, seen),
      0,
    );
  };
  const candidates = nodes
    .filter((node) => (children.get(node.id)?.length ?? 0) >= 3)
    .map((node) => {
      const branches = children.get(node.id)!;
      const sizes = branches.map((id) => subtreeSize(id));
      const small = sizes.filter((size) => size <= 5).length;
      const mainlineBranches = branches.filter((id) =>
        MAINLINE_TYPES.has(typeOf.get(id) ?? ""),
      ).length;
      const median = [...sizes].sort((a, b) => a - b)[Math.floor(sizes.length / 2)]!;
      return { hub: node.id, branches, small, mainlineBranches, median };
    })
    .filter(
      (candidate) =>
        candidate.small >= 3 &&
        candidate.mainlineBranches >= 3 &&
        candidate.median <= 8,
    )
    .sort(
      (a, b) =>
        b.mainlineBranches - a.mainlineBranches ||
        b.small - a.small ||
        b.branches.length - a.branches.length ||
        a.median - b.median,
    );
  const best = candidates[0];
  if (!best) return null;
  const order = new Map(nodes.map((node, index) => [node.id, index]));
  const priority = (id: string) => {
    const type = nodes.find((node) => node.id === id)?.type ?? "";
    return type === "Question"
      ? 0
      : type === "Idea" || type === "Method"
        ? 1
        : 2;
  };
  const lanes = [...best.branches].sort(
    (a, b) => priority(a) - priority(b) || order.get(a)! - order.get(b)!,
  );
  return { hub: best.hub, lanes };
}

/** 给轨道排序用的主次优先级：问题主线优先，普通思考节点其次，资料来源最后。 */
function lanePriority(
  id: string,
  nodes: readonly LinearLayoutNode[],
): number {
  const type = nodes.find((node) => node.id === id)?.type;
  if (type === "Question") return 3;
  if (type === "Idea" || type === "Method") return 2;
  if (type === "Concept" || type === "Warrant") return 1;
  return 0;
}

/**
 * 研究轨道布局：先由树杈枢纽分出大板块，再在每个板块内部做从左到右的线性排列。
 * 汇总节点和枢纽不参与板块内部 rank，避免把各板块重新串成一条全局链。
 */
function researchTrackLayout(
  nodes: readonly LinearLayoutNode[],
  edges: readonly LayoutLink[],
  incident: ReadonlyMap<string, LayoutLink[]>,
  typeOf: ReadonlyMap<string, string>,
  inputOrder: ReadonlyMap<string, number>,
  branch: LinearBranchBlock,
): LayoutPosition[] {
  const laneAnchors = [...branch.lanes].sort(
    (a, b) =>
      lanePriority(b, nodes) - lanePriority(a, nodes) ||
      inputOrder.get(a)! - inputOrder.get(b)!,
  );
  const ids = nodes.map((node) => node.id);
  const known = new Set(ids);
  const laneOf = new Map<string, string>();
  const shared = new Set<string>();
  const adjacency = new Map(ids.map((id) => [id, [] as string[]]));
  for (const edge of edges) {
    if (
      edge.relation === HIERARCHY_OF() ||
      !known.has(edge.source) ||
      !known.has(edge.target) ||
      edge.source === edge.target
    ) {
      continue;
    }
    adjacency.get(edge.source)!.push(edge.target);
    adjacency.get(edge.target)!.push(edge.source);
  }

  const distances = new Map<string, Map<string, number>>();
  for (const anchor of laneAnchors) {
    const distance = new Map<string, number>([[anchor, 0]]);
    const queue = [anchor];
    for (let head = 0; head < queue.length; head++) {
      const current = queue[head]!;
      const nextDistance = distance.get(current)! + 1;
      for (const next of adjacency.get(current) ?? []) {
        if (distance.has(next)) continue;
        distance.set(next, nextDistance);
        queue.push(next);
      }
    }
    distances.set(anchor, distance);
  }
  const minimumDistance = new Map(
    ids.map((id) => [
      id,
      Math.min(...laneAnchors.map((anchor) => distances.get(anchor)?.get(id) ?? Infinity)),
    ]),
  );
  for (const anchor of laneAnchors) laneOf.set(anchor, anchor);
  const maximumDistance = Math.max(
    0,
    ...[...minimumDistance.values()].filter(Number.isFinite),
  );
  for (let depth = 1; depth <= maximumDistance; depth++) {
    for (const id of ids) {
      if (minimumDistance.get(id) !== depth || laneOf.has(id)) continue;
      const previousLanes = new Set(
        (adjacency.get(id) ?? [])
          .filter((neighbor) => (minimumDistance.get(neighbor) ?? Infinity) < depth)
          .map((neighbor) => laneOf.get(neighbor))
          .filter((anchor): anchor is string => !!anchor),
      );
      if (previousLanes.size === 1) laneOf.set(id, [...previousLanes][0]!);
      else shared.add(id);
    }
  }
  for (const id of ids) if (!laneOf.has(id)) shared.add(id);

  const main = linearMainIds(nodes, incident);
  main.add(branch.hub);
  for (const anchor of laneAnchors) main.add(anchor);
  shared.add(branch.hub);
  const laneMain = new Map<string, Set<string>>(
    laneAnchors.map((anchor) => [anchor, new Set<string>()]),
  );
  for (const id of ids) {
    const anchor = laneOf.get(id);
    if (anchor && main.has(id)) laneMain.get(anchor)!.add(id);
  }

  const centers = new Map<string, number>();
  laneAnchors.forEach((anchor, index) => {
    centers.set(anchor, (index - (laneAnchors.length - 1) / 2) * LINEAR_LANE_GAP);
  });
  const positions = new Map<string, { x: number; y: number }>();
  let laneMaxX = 0;
  for (const anchor of laneAnchors) {
    const laneIds = [...laneMain.get(anchor)!];
    const laneEdges = edges.filter(
      (edge) =>
        laneIds.includes(edge.source) &&
        laneIds.includes(edge.target) &&
        !ignoredRelation(edge.relation),
    );
    const rank = linearRanks(laneIds, laneEdges, typeOf, inputOrder);
    const groups = new Map<number, string[]>();
    for (const id of laneIds) {
      const group = groups.get(rank.get(id)!) ?? [];
      group.push(id);
      groups.set(rank.get(id)!, group);
    }
    for (const group of groups.values()) {
      group.sort(
        (a, b) =>
          typeOrder(typeOf.get(a)!) - typeOrder(typeOf.get(b)!) ||
          inputOrder.get(a)! - inputOrder.get(b)!,
      );
    }
    const columns = new Map(
      [...groups.keys()]
        .sort((a, b) => a - b)
        .map((level, index) => [level, index]),
    );
    for (const [level, group] of groups) {
      group.forEach((id, index) => {
        const x = columns.get(level)! * LINEAR_X_GAP;
        laneMaxX = Math.max(laneMaxX, x);
        positions.set(id, {
          x,
          y:
            centers.get(anchor)! +
            (index - (group.length - 1) / 2) * LINEAR_PARALLEL_GAP,
        });
      });
    }
  }

  const sharedMain = [...shared].filter((id) => main.has(id));
  const sharedLeft = sharedMain.filter(
    (id) => id === branch.hub || typeOf.get(id) === "Question",
  );
  const sharedOthers = sharedMain.filter((id) => !sharedLeft.includes(id));
  const sharedEdges = edges.filter(
    (edge) =>
      sharedMain.includes(edge.source) &&
      sharedMain.includes(edge.target) &&
      !ignoredRelation(edge.relation),
  );
  const sharedRank = linearRanks(sharedOthers, sharedEdges, typeOf, inputOrder);
  const lowestShared = Math.min(0, ...sharedRank.values());
  const sharedColumns = new Map(
    [...new Set(sharedOthers.map((id) => sharedRank.get(id)! - lowestShared))]
      .sort((a, b) => a - b)
      .map((level, index) => [level, index]),
  );
  const sharedX = laneMaxX + LINEAR_X_GAP;
  sharedOthers.forEach((id, index) => {
    positions.set(id, {
      x:
        sharedX +
        sharedColumns.get(sharedRank.get(id)! - lowestShared)! * LINEAR_X_GAP,
      y: (index - (sharedOthers.length - 1) / 2) * LINEAR_PARALLEL_GAP,
    });
  });
  sharedLeft.forEach((id, index) => {
    positions.set(id, {
      x: -LINEAR_X_GAP,
      y: (index - (sharedLeft.length - 1) / 2) * LINEAR_PARALLEL_GAP,
    });
  });

  const boxes = [...positions].map(([id, point]) => ({
    id,
    ...point,
    ...LINEAR_NODE,
  }));
  const collides = (x: number, y: number) =>
    boxes.some(
      (box) =>
        Math.abs(box.x - x) < LINEAR_NODE.width + 20 &&
        Math.abs(box.y - y) < LINEAR_NODE.height + 20,
    );
  const placeSupport = (id: string, x: number, y: number, direction: -1 | 1) => {
    let candidateY = y;
    while (collides(x, candidateY)) candidateY += direction * LINEAR_SUPPORT_GAP;
    positions.set(id, { x, y: candidateY });
    boxes.push({ id, x, y: candidateY, ...LINEAR_NODE });
  };
  const anchorOf = (
    id: string,
    allowedMain: ReadonlySet<string>,
  ): { id: string; depth: number } | null => {
    const visited = new Set([id]);
    let frontier = [id];
    for (let depth = 1; frontier.length > 0; depth++) {
      const next: string[] = [];
      for (const current of frontier) {
        for (const link of incident.get(current) ?? []) {
          if (link.relation === "contains") continue;
          const other = link.source === current ? link.target : link.source;
          if (visited.has(other)) continue;
          visited.add(other);
          if (allowedMain.has(other)) return { id: other, depth };
          next.push(other);
        }
      }
      frontier = next;
    }
    return null;
  };

  const sideIds = ids.filter((id) => !main.has(id));
  const placeOrder = sideIds
    .map((id, index) => {
      const anchor = laneOf.get(id);
      const allowed = anchor
        ? laneMain.get(anchor)!
        : new Set([...sharedMain, ...sharedLeft]);
      return { id, index, anchor: anchorOf(id, allowed) };
    })
    .filter(
      (
        item,
      ): item is {
        id: string;
        index: number;
        anchor: { id: string; depth: number };
      } => item.anchor !== null,
    )
    .sort(
      (a, b) =>
        a.anchor.depth - b.anchor.depth ||
        Number(BELOW_MAIN_TYPES.has(typeOf.get(a.id)!)) -
          Number(BELOW_MAIN_TYPES.has(typeOf.get(b.id)!)) ||
        a.index - b.index,
    );
  const supportSlots = new Map<string, number>();
  const anchored = new Set<string>();
  for (const { id, index, anchor } of placeOrder) {
    const point = positions.get(anchor.id)!;
    const type = typeOf.get(id)!;
    const typeDirection = BELOW_MAIN_TYPES.has(type)
      ? 1
      : ABOVE_MAIN_TYPES.has(type)
        ? -1
        : index % 2 === 0
          ? -1
          : 1;
    const placedNeighbors = (incident.get(id) ?? [])
      .filter(
        (link) =>
          link.relation !== "contains" &&
          (type === "Paper" || link.relation !== "cites"),
      )
      .map((link) => (link.source === id ? link.target : link.source))
      .filter(
        (other) =>
          !main.has(other) &&
          positions.has(other) &&
          positions.get(other)!.y !== point.y,
      );
    const votes = placedNeighbors.reduce(
      (sum, other) => sum + Math.sign(positions.get(other)!.y - point.y),
      0,
    );
    const direction = (
      votes > 0
        ? 1
        : votes < 0
          ? -1
          : placedNeighbors.length
            ? Math.sign(positions.get(placedNeighbors[0]!)!.y - point.y)
            : typeDirection
    ) as -1 | 1;
    const follow = placedNeighbors.find(
      (other) => Math.sign(positions.get(other)!.y - point.y) === direction,
    );
    if (follow) {
      const reference = positions.get(follow)!;
      placeSupport(
        id,
        reference.x - LINEAR_NODE.width - LINEAR_SUPPORT_FOLLOW_GAP,
        reference.y,
        direction,
      );
      anchored.add(id);
      continue;
    }
    const key = `${anchor.id}:${direction}`;
    const slot = supportSlots.get(key) ?? 0;
    supportSlots.set(key, slot + 1);
    const column = SUPPORT_COLUMN.get(type) ?? Math.min(3, anchor.depth);
    placeSupport(
      id,
      BELOW_MAIN_TYPES.has(type)
        ? point.x + LINEAR_SUPPORT_X_GAP
        : point.x - column * LINEAR_SUPPORT_X_GAP,
      point.y + direction * (LINEAR_SUPPORT_GAP + slot * (LINEAR_NODE.height + 34)),
      direction,
    );
    anchored.add(id);
  }

  const unanchored = sideIds.filter((id) => !anchored.has(id));
  const bottom = Math.max(0, ...boxes.map((box) => box.y)) + 190;
  unanchored.forEach((id, index) => {
    placeSupport(id, (index % 4) * LINEAR_X_GAP, bottom + Math.floor(index / 4) * 150, 1);
  });
  for (const id of ids) {
    if (!positions.has(id)) placeSupport(id, bottom, boxes.length * 120, 1);
  }
  return ids.map((id) => ({ nodeId: id, ...positions.get(id)! }));
}

function ignoredRelation(relation?: string): boolean {
  return relation === "contains" || relation === "cites" || relation === "informs";
}

function linearMainIds(
  nodes: readonly LinearLayoutNode[],
  incident: ReadonlyMap<string, LayoutLink[]>,
): Set<string> {
  const main = new Set(
    nodes.filter((node) => MAINLINE_TYPES.has(node.type)).map((node) => node.id),
  );
  for (const node of nodes) {
    if (
      main.has(node.id) ||
      ABOVE_MAIN_TYPES.has(node.type) ||
      BELOW_MAIN_TYPES.has(node.type)
    ) {
      continue;
    }
    const coreNeighbors = new Set(
      (incident.get(node.id) ?? [])
        .filter((link) => !ignoredRelation(link.relation))
        .flatMap((link) => [link.source, link.target])
        .filter((id) => id !== node.id && main.has(id)),
    );
    if (coreNeighbors.size >= 2) main.add(node.id);
  }
  return main;
}

const typeOrder = (type: string) => LINEAR_TYPE_ORDER.get(type) ?? LINEAR_TYPE_ORDER.size;

/** 主线的阶段由节点类型给出；同类节点之间再用关系调整先后。 */
function linearRanks(
  ids: readonly string[],
  edges: readonly LayoutLink[],
  typeOf: ReadonlyMap<string, string>,
  inputOrder: ReadonlyMap<string, number>,
): Map<string, number> {
  const rank = new Map(ids.map((id) => [id, typeOrder(typeOf.get(id)!)]));
  const reverse = new Set(["derived_from", "addresses", "depends_on", "qualifies", "contradicts"]);
  const constraints: [string, string][] = [];
  for (const link of edges) {
    if (!rank.has(link.source) || !rank.has(link.target)) continue;
    const sourceOrder = typeOrder(typeOf.get(link.source)!);
    const targetOrder = typeOrder(typeOf.get(link.target)!);
    constraints.push(
      reverse.has(link.relation ?? "")
        ? [link.target, link.source]
        : sourceOrder <= targetOrder
          ? [link.source, link.target]
          : [link.target, link.source],
    );
  }
  let changed = false;
  for (let pass = 0; pass < ids.length; pass++) {
    changed = false;
    for (const [before, after] of constraints) {
      const wanted = rank.get(before)! + 1;
      if (wanted > rank.get(after)!) {
        rank.set(after, wanted);
        changed = true;
      }
    }
    if (!changed) break;
  }
  // 环形关系无法形成阶段时退回稳定的人工顺序，避免无限拉开。
  if (changed) {
    [...ids]
      .sort(
        (a, b) =>
          typeOrder(typeOf.get(a)!) - typeOrder(typeOf.get(b)!) ||
          inputOrder.get(a)! - inputOrder.get(b)!,
      )
      .forEach((id, index) => rank.set(id, index));
  }
  return rank;
}

/** 没有保存位置时选更紧凑的方向：上下排版会摊得很宽时，改用左右排版。 */
export function compactLayout(
  nodeIds: readonly string[],
  links: readonly LayoutLink[],
): LayoutPosition[] {
  const vertical = treeLayout(nodeIds, links, "vertical");
  const xs = vertical.map((p) => p.x);
  const ys = vertical.map((p) => p.y);
  const width = Math.max(0, ...xs) - Math.min(0, ...xs);
  const height = Math.max(0, ...ys) - Math.min(0, ...ys);
  return width > height * 2 ? treeLayout(nodeIds, links, "horizontal") : vertical;
}

/** 给新节点找一个不与现有节点重叠的位置，放在父节点下方。 */
export function childPosition(
  parent: { x: number; y: number } | undefined,
  taken: readonly { x: number; y: number }[],
): { x: number; y: number } {
  const base = parent ? { x: parent.x, y: parent.y + CHILD_Y_GAP } : { x: 0, y: 0 };
  const free = (x: number, y: number) =>
    !taken.some((p) => Math.abs(p.x - x) < 200 && Math.abs(p.y - y) < 70);
  for (let step = 0; step < 200; step++) {
    const x = base.x + CHILD_X_GAP * step;
    if (free(x, base.y)) return { x, y: base.y };
  }
  return base;
}
