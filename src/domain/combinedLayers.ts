import { layerPatch, layersFor, projectLayer } from "./layers";
import type { Operation } from "./model";
import type { ProjectGraph } from "../services/GraphRepository";

export interface CombinedLayers {
  graph: ProjectGraph;
  /** 每个节点实际显示的是哪一层的位置；拖动、删除都回写到这一层。 */
  nodeLayers: Map<string, string>;
}

/** 多个可见图层合成一张画布：共享节点只画一次，主图层的位置优先。 */
export function combineLayers(
  graph: ProjectGraph,
  layerIds: readonly string[],
  primary: string,
  hiddenTypes: readonly string[] = [],
): CombinedLayers {
  const order = layersFor(graph)
    .layers.filter((layer) => layerIds.includes(layer.id))
    .sort((a, b) => Number(b.id === primary) - Number(a.id === primary));
  const scopes = order.map((layer) => projectLayer(graph, layer.id, hiddenTypes));
  const nodeLayers = new Map<string, string>();
  scopes.forEach((scope, index) =>
    scope.nodes.forEach((node) => {
      if (!nodeLayers.has(node.id)) nodeLayers.set(node.id, order[index]!.id);
    }),
  );
  const unique = <T extends { id: string }>(items: T[]) => [
    ...new Map(items.map((item) => [item.id, item])).values(),
  ];
  const layout = new Map<string, ProjectGraph["layout"][number]>();
  scopes.forEach((scope) =>
    scope.layout.forEach((point) => {
      if (!layout.has(point.nodeId)) layout.set(point.nodeId, point);
    }),
  );
  return {
    nodeLayers,
    graph: {
      ...graph,
      nodes: unique(scopes.flatMap((scope) => scope.nodes)),
      edges: unique(scopes.flatMap((scope) => scope.edges)),
      paperLinks: unique(scopes.flatMap((scope) => scope.paperLinks)),
      evidenceLinks: unique(scopes.flatMap((scope) => scope.evidenceLinks)),
      evidence: unique(scopes.flatMap((scope) => scope.evidence)),
      layout: [...layout.values()],
    },
  };
}

/**
 * 一批操作该落在哪个图层。
 * 新建的连线、文献或证据关联必须和它引用的已有节点在同一层：优先主图层，
 * 其次是同时包含这些节点的可见图层。没有引用已有节点时落在主图层。
 * 找不到同时包含全部端点的图层时仍返回主图层，由写入入口报“端点不在同一图层”。
 */
export function targetLayerFor(
  graph: ProjectGraph,
  ops: readonly Operation[],
  primary: string,
  visible: readonly string[],
  extraNodeIds: readonly string[] = [],
): string {
  const created = new Set<string>();
  for (const op of ops) if (op.kind === "node.create" && op.value.id) created.add(op.value.id);
  const referenced = new Set<string>(extraNodeIds);
  for (const op of ops) {
    if (op.kind === "edge.create") {
      if (op.value.sourceId) referenced.add(op.value.sourceId);
      if (op.value.targetId) referenced.add(op.value.targetId);
    } else if (op.kind === "paperLink.create" || op.kind === "evidenceLink.create") {
      if (op.value.nodeId) referenced.add(op.value.nodeId);
    }
  }
  const existing = [...referenced].filter((id) => !created.has(id));
  if (!existing.length) return primary;
  const layers = layersFor(graph).layers;
  const holds = (layerId: string) => {
    const layer = layers.find((item) => item.id === layerId);
    return !!layer && existing.every((id) => layer.nodeIds.includes(id));
  };
  if (holds(primary)) return primary;
  return (
    visible.find(holds) ??
    layers.find((layer) => holds(layer.id))?.id ??
    primary
  );
}

/**
 * 删除画布上的节点。节点还在别的图层时只从它显示所在的那一层移除（连同该层里它的连线和关联），
 * 其他图层的内容不动；只在这一层时才删除实体。多层一起处理，只生成一份图层归属。
 */
export function removeNodesOps(
  graph: ProjectGraph,
  ids: readonly string[],
  ownerOf: (nodeId: string) => string,
): Operation[] {
  const state = layersFor(graph);
  const ops: Operation[] = [];
  const perLayer = new Map<string, Set<string>>();
  for (const id of new Set(ids)) {
    if (!graph.nodes.some((node) => node.id === id)) continue;
    const owner = state.layers.find((layer) => layer.id === ownerOf(id) && layer.nodeIds.includes(id))
      ?? state.layers.find((layer) => layer.nodeIds.includes(id));
    const elsewhere = owner && state.layers.some((layer) => layer.id !== owner.id && layer.nodeIds.includes(id));
    if (!owner || !elsewhere) {
      ops.push({ kind: "node.delete", id });
      continue;
    }
    const set = perLayer.get(owner.id) ?? new Set<string>();
    set.add(id);
    perLayer.set(owner.id, set);
  }
  if (!perLayer.size) return ops;
  const removedEverywhere = new Set<string>();
  for (const [layerId, remove] of perLayer) {
    const layer = state.layers.find((item) => item.id === layerId)!;
    for (const edge of graph.edges)
      if (layer.edgeIds.includes(edge.id) && (remove.has(edge.sourceId) || remove.has(edge.targetId)))
        ops.push({ kind: "edge.delete", id: edge.id });
    const removedSources = graph.nodes.filter(node => remove.has(node.id));
    for (const link of graph.paperLinks)
      if (layer.paperLinkIds.includes(link.id) && (remove.has(link.nodeId) || removedSources.some(node => node.paperLibrary === link.library && node.paperItemKey === link.itemKey)))
        ops.push({ kind: "paperLink.delete", id: link.id });
    for (const link of graph.evidenceLinks)
      if (layer.evidenceLinkIds.includes(link.id) && (remove.has(link.nodeId) || removedSources.some(node => node.evidenceId === link.evidenceId)))
        ops.push({ kind: "evidenceLink.delete", id: link.id });
    layer.nodeIds = layer.nodeIds.filter((id) => !remove.has(id));
    for (const id of remove) removedEverywhere.add(id);
  }
  // 同一批里整个删除的节点（连同它的连线和关联）也要从这份归属里去掉，否则会把刚删的 id 又写回去。
  const deleted = new Set(ops.flatMap((op) => (op.kind === "node.delete" ? [op.id] : [])));
  if (deleted.size) {
    const gone = {
      nodeIds: deleted,
      edgeIds: new Set(graph.edges.filter((e) => deleted.has(e.sourceId) || deleted.has(e.targetId)).map((e) => e.id)),
      paperLinkIds: new Set(graph.paperLinks.filter((l) => deleted.has(l.nodeId)).map((l) => l.id)),
      evidenceLinkIds: new Set(graph.evidenceLinks.filter((l) => deleted.has(l.nodeId)).map((l) => l.id)),
    };
    for (const layer of state.layers)
      for (const key of ["nodeIds", "edgeIds", "paperLinkIds", "evidenceLinkIds"] as const)
        layer[key] = layer[key].filter((id) => !gone[key].has(id));
    if (state.rootId && deleted.has(state.rootId)) delete state.rootId;
  }
  // 不再出现在所有图层的节点不能继续标成全局穿透。
  if (state.globalNodeIds)
    state.globalNodeIds = state.globalNodeIds.filter((id) => !removedEverywhere.has(id) && !deleted.has(id));
  ops.push(layerPatch(graph.project.id, state));
  return ops;
}
