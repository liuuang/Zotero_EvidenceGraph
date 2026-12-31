import { validateLayerGraph, decodeLayers, type LayerPosition } from "./layers";
import type {
  Evidence,
  EvidenceLink,
  GraphEdge,
  GraphNode,
  LayoutPosition,
  PaperLink,
  PaperRef,
  Project,
} from "./model";
import { NODE_STATUSES } from "./model";
import {
  isNodeType,
  isProvenance,
  isRelationType,
  isReviewStatus,
} from "./vocabulary";

/** 导出文件格式版本。结构变化时递增，导入时据此拒绝或转换。 */
export const SCHEMA_VERSION = "1.0";
export const EXPORT_FORMAT = "researchgraph-project";

export interface ProjectExport {
  format: typeof EXPORT_FORMAT;
  schemaVersion: string;
  exportedAt: number;
  project: Project;
  nodes: GraphNode[];
  edges: GraphEdge[];
  paperLinks: PaperLink[];
  evidence: Evidence[];
  evidenceLinks: EvidenceLink[];
  paperRefs: PaperRef[];
  layout: LayoutPosition[];
  layerLayouts?: LayerPosition[];
}

function isLibraryKey(value: unknown): boolean {
  return value === "u" || (typeof value === "string" && /^g:\d+$/.test(value));
}

/** 完整性校验。返回全部问题，而不是遇到第一个就停，方便一次修好导出文件。 */
export function validateExport(data: unknown): string[] {
  const errors: string[] = [];
  const file = data as Partial<ProjectExport> | null;
  if (typeof file !== "object" || file === null) return ["not an object"];
  if (file.format !== EXPORT_FORMAT) errors.push(`format: ${String(file.format)}`);
  if (file.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`schemaVersion: ${String(file.schemaVersion)}`);
  }
  const lists = [
    "nodes",
    "edges",
    "paperLinks",
    "evidence",
    "evidenceLinks",
    "paperRefs",
    "layout",
  ] as const;
  for (const key of lists) {
    if (!Array.isArray(file[key])) errors.push(`${key}: not an array`);
  }
  if (typeof file.project?.id !== "string" || !file.project?.title) {
    errors.push("project: missing id or title");
  }
  if (errors.length > 0) return errors;
  const f = file as ProjectExport;
  const projectId = f.project.id;

  const unique = (name: string, items: { id: string }[]) => {
    const seen = new Set<string>();
    for (const item of items) {
      if (typeof item.id !== "string" || !item.id) errors.push(`${name}: missing id`);
      if (seen.has(item.id)) errors.push(`${name}/${item.id}: duplicate id`);
      seen.add(item.id);
    }
    return seen;
  };
  const nodeIds = unique("node", f.nodes);
  unique("edge", f.edges);
  unique("paperLink", f.paperLinks);
  const evidenceIds = unique("evidence", f.evidence);
  unique("evidenceLink", f.evidenceLinks);

  const inProject = (name: string, item: { id: string; projectId: string }) => {
    if (item.projectId !== projectId) errors.push(`${name}/${item.id}: other project`);
  };

  for (const n of f.nodes) {
    inProject("node", n);
    if (!isNodeType(n.type)) errors.push(`node/${n.id}: type ${String(n.type)}`);
    if (!n.title) errors.push(`node/${n.id}: empty title`);
    if (!NODE_STATUSES.includes(n.status)) errors.push(`node/${n.id}: status`);
    if (!isProvenance(n.provenance)) errors.push(`node/${n.id}: provenance`);
    if (n.evidenceId && !evidenceIds.has(n.evidenceId)) {
      errors.push(`node/${n.id}: evidence ${n.evidenceId} not in file`);
    }
    if (n.paperItemKey && !isLibraryKey(n.paperLibrary)) {
      errors.push(`node/${n.id}: paperLibrary`);
    }
  }
  for (const e of f.edges) {
    inProject("edge", e);
    if (!isRelationType(e.type)) errors.push(`edge/${e.id}: type ${String(e.type)}`);
    if (!isReviewStatus(e.reviewStatus)) errors.push(`edge/${e.id}: reviewStatus`);
    if (!nodeIds.has(e.sourceId)) errors.push(`edge/${e.id}: source ${e.sourceId}`);
    if (!nodeIds.has(e.targetId)) errors.push(`edge/${e.id}: target ${e.targetId}`);
  }
  for (const l of f.paperLinks) {
    inProject("paperLink", l);
    if (!nodeIds.has(l.nodeId)) errors.push(`paperLink/${l.id}: node ${l.nodeId}`);
    if (!isLibraryKey(l.library)) errors.push(`paperLink/${l.id}: library`);
    if (!l.itemKey) errors.push(`paperLink/${l.id}: itemKey`);
    if (!isRelationType(l.relation)) errors.push(`paperLink/${l.id}: relation`);
    if (!isReviewStatus(l.reviewStatus)) errors.push(`paperLink/${l.id}: reviewStatus`);
  }
  for (const e of f.evidence) {
    if (!isLibraryKey(e.library)) errors.push(`evidence/${e.id}: library`);
    if (!e.itemKey) errors.push(`evidence/${e.id}: itemKey`);
    if (!isReviewStatus(e.reviewStatus)) errors.push(`evidence/${e.id}: reviewStatus`);
    if (!isProvenance(e.extractedBy)) errors.push(`evidence/${e.id}: extractedBy`);
  }
  for (const l of f.evidenceLinks) {
    inProject("evidenceLink", l);
    if (!nodeIds.has(l.nodeId)) errors.push(`evidenceLink/${l.id}: node ${l.nodeId}`);
    if (!evidenceIds.has(l.evidenceId)) {
      errors.push(`evidenceLink/${l.id}: evidence ${l.evidenceId}`);
    }
    if (!isRelationType(l.relation)) errors.push(`evidenceLink/${l.id}: relation`);
  }
  for (const p of f.layout) {
    if (!nodeIds.has(p.nodeId)) errors.push(`layout/${p.nodeId}: unknown node`);
    if (typeof p.x !== "number" || typeof p.y !== "number") {
      errors.push(`layout/${p.nodeId}: position`);
    }
  }
  try {
    validateLayerGraph(f as unknown as import("../services/GraphRepository").ProjectGraph);
    const state=decodeLayers(f.project.layers);
    if(state) {
      const members={nodeIds,edgeIds:new Set(f.edges.map(e=>e.id)),paperLinkIds:new Set(f.paperLinks.map(e=>e.id)),evidenceLinkIds:new Set(f.evidenceLinks.map(e=>e.id))};
      for(const layer of state.layers) for(const key of ["nodeIds","edgeIds","paperLinkIds","evidenceLinkIds"] as const)
        if(layer[key].some(id=>!members[key].has(id))) errors.push(`layer/${layer.id}: missing ${key}`);
    }
    if(f.layerLayouts!==undefined) {
      if(!Array.isArray(f.layerLayouts)) errors.push("layerLayouts: not an array");
      else for(const p of f.layerLayouts) if(!state?.layers.some(l=>l.id===p.layerId&&l.nodeIds.includes(p.nodeId)) || !Number.isFinite(p.x)||!Number.isFinite(p.y)) errors.push("layerLayouts: invalid position");
    }
  } catch {errors.push("project.layers: invalid");}
  return errors;
}
