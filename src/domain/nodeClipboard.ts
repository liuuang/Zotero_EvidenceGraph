import { ValidationError, type LayoutPosition, type Operation } from "./model";
import type { ProjectGraph } from "../shared/api";
import { layerPatch, layersFor } from "./layers";

export interface NodeClipboard {
  projectId: string;
  sourceLayerId: string;
  nodeIds: string[];
  positions: LayoutPosition[];
  mode: "copy" | "cut";
  token: string;
}

/** Prepare membership and layout together; MutationService commits and undoes them atomically. */
export function pasteNodePlan(graph: ProjectGraph, clip: NodeClipboard, targetLayerId: string, at: {x:number;y:number}) {
  if (clip.projectId !== graph.project.id || !Number.isFinite(at.x) || !Number.isFinite(at.y)) throw new ValidationError("error-layer-data");
  const state = layersFor(graph);
  const source = state.layers.find(l => l.id === clip.sourceLayerId);
  const target = state.layers.find(l => l.id === targetLayerId);
  if (!source || !target) throw new ValidationError("error-layer-data");
  const ids = clip.nodeIds.filter(id => graph.nodes.some(n => n.id === id) && (clip.mode !== "cut" || source.nodeIds.includes(id)));
  if (!ids.length) throw new ValidationError("error-entity-missing");
  const selected = new Set(ids);
  const positions = ids.map(nodeId => clip.positions.find(p => p.nodeId === nodeId) ?? {nodeId,x:0,y:0});
  const minX = Math.min(...positions.map(p => p.x)), minY = Math.min(...positions.map(p => p.y));
  const layout = positions.map(p => ({nodeId:p.nodeId,x:at.x+p.x-minX,y:at.y+p.y-minY}));
  const ops: Operation[] = [];
  target.nodeIds = [...new Set([...target.nodeIds,...ids])];
  if (clip.mode === "cut" && source !== target) {
    source.nodeIds = source.nodeIds.filter(id => !selected.has(id));
    state.globalNodeIds = (state.globalNodeIds ?? []).filter(id => !selected.has(id));
    for (const edge of graph.edges.filter(e => source.edgeIds.includes(e.id) && (selected.has(e.sourceId) || selected.has(e.targetId)))) {
      source.edgeIds = source.edgeIds.filter(id => id !== edge.id);
      if (target.nodeIds.includes(edge.sourceId) && target.nodeIds.includes(edge.targetId)) target.edgeIds.push(edge.id);
      else ops.push({kind:"edge.delete",id:edge.id});
    }
    for (const [key, links] of [["paperLinkIds",graph.paperLinks],["evidenceLinkIds",graph.evidenceLinks]] as const) {
      const moved = links.filter(l => source[key].includes(l.id) && selected.has(l.nodeId)).map(l => l.id);
      source[key] = source[key].filter(id => !moved.includes(id));
      target[key] = [...new Set([...target[key],...moved])];
    }
  }
  ops.push(layerPatch(graph.project.id,state));
  return {ops,layout,nodeIds:ids};
}
