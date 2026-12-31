import { ValidationError, type LayoutPosition, type Operation } from "./model";
import type { ProjectGraph } from "../services/GraphRepository";

export const DEFAULT_LAYER = "default";
export interface GraphLayer {
  id: string;
  title: string;
  nodeIds: string[];
  edgeIds: string[];
  paperLinkIds: string[];
  evidenceLinkIds: string[];
  /** 父图层；没有则直接挂在“全部”下面。只是组织方式，不影响各层的内容。 */
  parentId?: string;
}
/** rootId：项目的根节点（“根节点”插件用）。和图层一起存，所以能撤销、能随项目导出。 */
export interface LayerState { version: 1; layers: GraphLayer[]; rootId?: string; globalNodeIds?: string[] }
export interface LayerPosition extends LayoutPosition { layerId: string }
const keys = ["nodeIds", "edgeIds", "paperLinkIds", "evidenceLinkIds"] as const;

export function decodeLayers(raw?: string): LayerState | null {
  if (raw === undefined || raw === "{}") return null;
  let state: LayerState;
  try { state = JSON.parse(raw); } catch { throw new ValidationError("error-layer-data"); }
  if (state?.version !== 1 || !Array.isArray(state.layers) || !state.layers.length || state.layers.length > 100) throw new ValidationError("error-layer-data");
  const ids = new Set<string>();
  for (const layer of state.layers) {
    if (!layer || typeof layer.id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(layer.id) || ids.has(layer.id) || typeof layer.title !== "string" || layer.title.length > 100) throw new ValidationError("error-layer-data");
    ids.add(layer.id);
    for (const key of keys) if (!Array.isArray(layer[key]) || layer[key].length > 100000 || layer[key].some((id) => typeof id !== "string" || !id) || new Set(layer[key]).size !== layer[key].length) throw new ValidationError("error-layer-data");
  }
  if (state.globalNodeIds !== undefined && (!Array.isArray(state.globalNodeIds) || state.globalNodeIds.length > 100000 || state.globalNodeIds.some(id => typeof id !== "string" || !id) || new Set(state.globalNodeIds).size !== state.globalNodeIds.length)) throw new ValidationError("error-layer-data");
  if (state.rootId !== undefined && (typeof state.rootId !== "string" || !state.rootId)) throw new ValidationError("error-layer-data");
  // 父图层必须存在，且不能成环。
  const parent = new Map(state.layers.map((l) => [l.id, l.parentId]));
  for (const layer of state.layers) {
    if (layer.parentId === undefined) continue;
    if (typeof layer.parentId !== "string" || !ids.has(layer.parentId)) throw new ValidationError("error-layer-data");
    const seen = new Set<string>([layer.id]);
    for (let p: string | undefined = layer.parentId; p; p = parent.get(p)) {
      if (seen.has(p)) throw new ValidationError("error-layer-data");
      seen.add(p);
    }
  }
  return state;
}

/** 项目的根节点；没设过或那个节点已删除时为 null。 */
export function projectRoot(graph: ProjectGraph): string | null {
  const id = layersFor(graph).rootId;
  return id && graph.nodes.some((n) => n.id === id) ? id : null;
}

/** 把某个节点设为根节点（nodeId 为 null 时取消）。 */
export function setRootOps(graph: ProjectGraph, nodeId: string | null): Operation[] {
  const state = layersFor(graph);
  if (nodeId && !graph.nodes.some((n) => n.id === nodeId)) throw new ValidationError("error-entity-missing");
  const { rootId: _old, ...rest } = state;
  return [layerPatch(graph.project.id, nodeId ? { ...rest, rootId: nodeId } : rest)];
}

/** 按树的顺序排好的图层，带层级深度；同级按原顺序。 */
export function layerTree(state: LayerState): { layer: GraphLayer; depth: number }[] {
  const out: { layer: GraphLayer; depth: number }[] = [];
  const walk = (parentId: string | undefined, depth: number) => {
    for (const layer of state.layers.filter((l) => l.parentId === parentId)) {
      out.push({ layer, depth });
      walk(layer.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return out;
}

/** 某图层和它的所有子孙图层。 */
export function layerWithDescendants(state: LayerState, id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++)
    for (const l of state.layers) if (l.parentId === out[i]) out.push(l.id);
  return out;
}

/** 改父图层；parentId 为 undefined 时挂到“全部”下。不能挂到自己或自己的子孙下面。 */
export function setLayerParentOps(graph: ProjectGraph, id: string, parentId: string | undefined): Operation[] {
  const state = layersFor(graph);
  if (!state.layers.some((l) => l.id === id)) throw new ValidationError("error-layer-data");
  if (parentId !== undefined && layerWithDescendants(state, id).includes(parentId)) throw new ValidationError("error-layer-cycle");
  return [layerPatch(graph.project.id, { ...state, layers: state.layers.map((l) => {
    if (l.id !== id) return l;
    const { parentId: _old, ...rest } = l;
    return parentId ? { ...rest, parentId } : rest;
  }) })];
}
export function layersFor(graph: ProjectGraph): LayerState {
  return decodeLayers(graph.project.layers) ?? { version: 1, layers: [{ id: DEFAULT_LAYER, title: "", nodeIds: graph.nodes.map(n=>n.id), edgeIds: graph.edges.map(e=>e.id), paperLinkIds: graph.paperLinks.map(e=>e.id), evidenceLinkIds: graph.evidenceLinks.map(e=>e.id) }] };
}
/** 默认层被删除后，首个现存图层作为未指定图层时的落点。 */
export function defaultLayerId(graph: ProjectGraph): string {
  const layers=layersFor(graph).layers;
  return layers.find(layer=>layer.id===DEFAULT_LAYER)?.id ?? layers[0]!.id;
}
export function layerPatch(projectId: string, state: LayerState): Operation {
  decodeLayers(JSON.stringify(state));
  return { kind:"project.update", id:projectId, patch:{layers:JSON.stringify(state)} };
}
export function createLayerOps(graph: ProjectGraph, id: string, title: string, parentId?: string): Operation[] {
  const state=layersFor(graph);
  if(state.layers.some(l=>l.id===id)) throw new ValidationError("error-layer-data");
  return [layerPatch(graph.project.id,{...state,layers:[...state.layers,{id,title:title.trim(),nodeIds:(state.globalNodeIds ?? []).filter(id=>graph.nodes.some(n=>n.id===id)),edgeIds:[],paperLinkIds:[],evidenceLinkIds:[],...(parentId?{parentId}:{})}]})];
}
export function shareNodesOps(graph: ProjectGraph, ids: readonly string[], to: string): Operation[] {
  const state=layersFor(graph);const layer=state.layers.find(l=>l.id===to);
  if(!layer || ids.some(id=>!graph.nodes.some(n=>n.id===id))) throw new ValidationError("error-layer-data");
  layer.nodeIds=[...new Set([...layer.nodeIds,...ids])];
  return [layerPatch(graph.project.id,state)];
}
/** 穿透：节点出现在所有图层，内容同步，各层位置和连线独立。 */
export function pierceOps(graph: ProjectGraph, ids: readonly string[]): Operation[] {
  const state=layersFor(graph);
  if(ids.some(id=>!graph.nodes.some(n=>n.id===id))) throw new ValidationError("error-layer-data");
  state.globalNodeIds=[...new Set([...(state.globalNodeIds ?? []),...ids])];
  for(const layer of state.layers) layer.nodeIds=[...new Set([...layer.nodeIds,...ids])];
  return [layerPatch(graph.project.id,state)];
}
/** 取消穿透：只保留在 keep 图层，其他层里这些节点的连线和关联一并移除。 */
export function unpierceOps(graph: ProjectGraph, ids: readonly string[], keep: string): Operation[] {
  const state=layersFor(graph);
  if(!state.layers.some(l=>l.id===keep)) throw new ValidationError("error-layer-data");
  state.globalNodeIds=(state.globalNodeIds ?? []).filter(id=>!ids.includes(id));
  const ops:Operation[]=[];
  for(const layer of state.layers){
    if(layer.id===keep)continue;
    const remove=new Set(ids.filter(id=>layer.nodeIds.includes(id)));if(!remove.size)continue;
    for(const edge of graph.edges) if(layer.edgeIds.includes(edge.id) && (remove.has(edge.sourceId)||remove.has(edge.targetId))) ops.push({kind:"edge.delete",id:edge.id});
    for(const link of graph.paperLinks) if(layer.paperLinkIds.includes(link.id)&&remove.has(link.nodeId)) ops.push({kind:"paperLink.delete",id:link.id});
    for(const link of graph.evidenceLinks) if(layer.evidenceLinkIds.includes(link.id)&&remove.has(link.nodeId)) ops.push({kind:"evidenceLink.delete",id:link.id});
    layer.nodeIds=layer.nodeIds.filter(id=>!remove.has(id));
  }
  const base=state.layers.find(l=>l.id===keep)!;base.nodeIds=[...new Set([...base.nodeIds,...ids])];
  ops.push(layerPatch(graph.project.id,state));return ops;
}
/** 全局标记不依赖当前图层数量。旧项目的多层归属作为指定穿透保留。 */
export function isGloballyPierced(graph: ProjectGraph, id: string): boolean {
  return (layersFor(graph).globalNodeIds ?? []).includes(id);
}
export function isPierced(graph: ProjectGraph, id: string): boolean {
  return isGloballyPierced(graph,id) || layersFor(graph).layers.filter(l=>l.nodeIds.includes(id)).length>1;
}
export function removeFromLayerOps(graph: ProjectGraph, ids: readonly string[], layerId: string): Operation[] {
  const state=layersFor(graph);const layer=state.layers.find(l=>l.id===layerId);
  if(!layer || ids.some(id=>!layer.nodeIds.includes(id)) || ids.some(id=>!state.layers.some(l=>l.id!==layerId && l.nodeIds.includes(id)))) throw new ValidationError("error-layer-last-membership");
  state.globalNodeIds=(state.globalNodeIds ?? []).filter(id=>!ids.includes(id));
  const remove=new Set(ids);const ops:Operation[]=[];
  const removedSources=graph.nodes.filter(node=>remove.has(node.id));
  for(const edge of graph.edges) if(layer.edgeIds.includes(edge.id) && (remove.has(edge.sourceId)||remove.has(edge.targetId))) ops.push({kind:"edge.delete",id:edge.id});
  for(const link of graph.paperLinks) if(layer.paperLinkIds.includes(link.id)&&(remove.has(link.nodeId)||removedSources.some(node=>node.paperLibrary===link.library&&node.paperItemKey===link.itemKey))) ops.push({kind:"paperLink.delete",id:link.id});
  for(const link of graph.evidenceLinks) if(layer.evidenceLinkIds.includes(link.id)&&(remove.has(link.nodeId)||removedSources.some(node=>node.evidenceId===link.evidenceId))) ops.push({kind:"evidenceLink.delete",id:link.id});
  layer.nodeIds=layer.nodeIds.filter(id=>!remove.has(id));
  ops.push(layerPatch(graph.project.id,state));return ops;
}
export function deleteLayerOps(graph: ProjectGraph, layerId: string): Operation[] {
  const state=layersFor(graph),layer=state.layers.find(l=>l.id===layerId);
  if(state.layers.length===1) throw new ValidationError("error-layer-last");
  const base=state.layers.find(l=>l.id===DEFAULT_LAYER && l.id!==layerId) ?? state.layers.find(l=>l.id!==layerId)!;
  if(!layer) throw new ValidationError("error-layer-data");
  // 删除层只转移归属，不删除研究实体；关系端点也一并保留到接收图层。
  for(const key of keys) base[key]=[...new Set([...base[key],...layer[key]])];
  // 子图层上移一级，挂到被删图层的父图层下。
  state.layers=state.layers.filter(l=>l.id!==layerId).map(l=>{
    if(l.parentId!==layerId)return l;
    const {parentId:_old,...rest}=l;
    return layer.parentId?{...rest,parentId:layer.parentId}:rest;
  });
  return [layerPatch(graph.project.id,state)];
}
export function projectLayer(
  graph: ProjectGraph,
  layerId = defaultLayerId(graph),
  hiddenTypes: readonly string[] = [],
): ProjectGraph {
  const layer=layersFor(graph).layers.find(l=>l.id===layerId);
  if(!layer) throw new ValidationError("error-layer-data");
  const hidden=new Set(hiddenTypes),nodes=graph.nodes.filter(n=>layer.nodeIds.includes(n.id) && !hidden.has(n.type));
  const live=new Set(nodes.map(n=>n.id));
  const evidenceLinks=graph.evidenceLinks.filter(l=>layer.evidenceLinkIds.includes(l.id)&&live.has(l.nodeId));
  const evidenceIds=new Set([...nodes.flatMap(n=>n.evidenceId?[n.evidenceId]:[]),...evidenceLinks.map(l=>l.evidenceId)]);
  const own=graph.layerLayouts?.filter(p=>p.layerId===layerId) ?? [];
  const placed=new Map(own.map(p=>[p.nodeId,p]));
  return {...graph,nodes,edges:graph.edges.filter(e=>layer.edgeIds.includes(e.id)&&live.has(e.sourceId)&&live.has(e.targetId)),paperLinks:graph.paperLinks.filter(l=>layer.paperLinkIds.includes(l.id)&&live.has(l.nodeId)),evidenceLinks,evidence:graph.evidence.filter(e=>evidenceIds.has(e.id)),layout:nodes.map(n=>placed.get(n.id) ?? (layerId===DEFAULT_LAYER ? graph.layout.find(p=>p.nodeId===n.id) : undefined) ?? {nodeId:n.id,x:(nodes.indexOf(n)%4)*260,y:Math.floor(nodes.indexOf(n)/4)*160})};
}
/** 层归属与业务操作在同一个批次提交；现有节点的内容不复制。 */
export function routeLayerOps(graph: ProjectGraph | null, operations: readonly Operation[], layerId: string | undefined, newId:()=>string): Operation[] {
  if(!graph || operations.some(op=>op.kind==="project.update" && op.patch.layers!==undefined)) return [...operations];
  if(!layerId && !decodeLayers(graph.project.layers)) return [...operations];
  const state=layersFor(graph),layer=state.layers.find(l=>l.id===(layerId??defaultLayerId(graph)));
  if(!layer) throw new ValidationError("error-layer-data");
  let changed=false;
  const ops=operations.map(original=>{
    let op=original;
    if(op.kind==="node.create" || op.kind==="edge.create" || op.kind==="paperLink.create" || op.kind==="evidenceLink.create") {
      const id=op.value.id??newId(); op={...op,value:{...op.value,id}} as Operation;
      const key=op.kind==="node.create"?"nodeIds":op.kind==="edge.create"?"edgeIds":op.kind==="paperLink.create"?"paperLinkIds":"evidenceLinkIds";
      if(!layer[key].includes(id)){layer[key].push(id);changed=true;}
    }
    return op;
  });
  const live=new Set(layer.nodeIds);
  for(const op of ops) {
    if(op.kind==="edge.create" && (!live.has(op.value.sourceId!)||!live.has(op.value.targetId!))) throw new ValidationError("error-layer-endpoint");
    if((op.kind==="paperLink.create"||op.kind==="evidenceLink.create")&&!live.has(op.value.nodeId!)) throw new ValidationError("error-layer-endpoint");
  }
  if(changed)ops.unshift(layerPatch(graph.project.id,state));return ops;
}
export function remapLayers(raw: string|undefined, map:(id:string)=>string, graph:ProjectGraph): string|undefined {
  if(!decodeLayers(raw))return raw;
  const state=layersFor(graph);
  const live={nodeIds:new Set(graph.nodes.map(n=>n.id)),edgeIds:new Set(graph.edges.map(e=>e.id)),paperLinkIds:new Set(graph.paperLinks.map(l=>l.id)),evidenceLinkIds:new Set(graph.evidenceLinks.map(l=>l.id))};
  for(const layer of state.layers)for(const key of keys)layer[key]=layer[key].filter(id=>live[key].has(id)).map(map);
  if(state.globalNodeIds) state.globalNodeIds=state.globalNodeIds.filter(id=>live.nodeIds.has(id)).map(map);
  if(state.rootId){if(live.nodeIds.has(state.rootId))state.rootId=map(state.rootId);else delete state.rootId;}
  return JSON.stringify(state);
}

/** 在原子批次（包括导入）结束后校验完整图谱。 */
export function validateLayerGraph(graph:ProjectGraph):void {
  const state=decodeLayers(graph.project.layers);if(!state)return;
  for (const id of state.globalNodeIds ?? []) {
    if (graph.nodes.some(n=>n.id===id) && state.layers.some(layer=>!layer.nodeIds.includes(id))) throw new ValidationError("error-layer-data");
  }
  const entities={nodeIds:graph.nodes,edgeIds:graph.edges,paperLinkIds:graph.paperLinks,evidenceLinkIds:graph.evidenceLinks};
  for(const key of keys)for(const row of entities[key]){
    const owners=state.layers.filter(layer=>layer[key].includes(row.id));
    if(!owners.length || (key!=="nodeIds"&&owners.length!==1))throw new ValidationError("error-layer-data");
  }
  for(const layer of state.layers){
    const nodes=new Set(layer.nodeIds);
    if(graph.edges.some(e=>layer.edgeIds.includes(e.id)&&(!nodes.has(e.sourceId)||!nodes.has(e.targetId))))throw new ValidationError("error-layer-endpoint");
    if([...graph.paperLinks,...graph.evidenceLinks].some(e=>("evidenceId" in e?layer.evidenceLinkIds:layer.paperLinkIds).includes(e.id)&&!nodes.has(e.nodeId)))throw new ValidationError("error-layer-endpoint");
  }
}
