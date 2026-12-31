import type {
  Evidence,
  EvidenceLink,
  GraphEdge,
  GraphNode,
  LibraryKey,
  PaperKey,
  PaperLink,
} from "./model";
import { paperKeyId } from "./model";
import { hierarchyRelation } from "./structure";

interface GraphLike {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  paperLinks: readonly PaperLink[];
  evidence: readonly Evidence[];
  evidenceLinks: readonly EvidenceLink[];
}

/** 从节点出发沿 contains 向下能到的全部节点（含自身），有环也能结束。 */
export function descendants(graph: GraphLike, nodeId: string): Set<string> {
  const result = new Set([nodeId]);
  const queue = [nodeId];
  while (queue.length > 0) {
    const current = queue.pop()!;
    for (const edge of graph.edges) {
      if (edge.type === hierarchyRelation() && edge.sourceId === current && !result.has(edge.targetId)) {
        result.add(edge.targetId);
        queue.push(edge.targetId);
      }
    }
  }
  return result;
}

/**
 * 节点关联的全部文献，用于批量定位：PRD 5.1“聚合所有关联文献”。
 * 来源有四条路径：节点自身是文献、PaperLink、证据节点、EvidenceLink。
 */
export function papersForNode(graph: GraphLike, nodeId: string): PaperKey[] {
  const scope = descendants(graph, nodeId);
  const evidenceById = new Map(graph.evidence.map((e) => [e.id, e]));
  const found = new Map<string, PaperKey>();
  const add = (library: LibraryKey | null, itemKey: string | null) => {
    if (!library || !itemKey) return;
    const key = { library, itemKey };
    found.set(paperKeyId(key), key);
  };
  const addEvidence = (id: string | null) => {
    const evidence = id ? evidenceById.get(id) : undefined;
    if (evidence) add(evidence.library, evidence.itemKey);
  };
  for (const node of graph.nodes) {
    if (!scope.has(node.id)) continue;
    add(node.paperLibrary, node.paperItemKey);
    addEvidence(node.evidenceId);
  }
  for (const link of graph.paperLinks) {
    if (scope.has(link.nodeId)) add(link.library, link.itemKey);
  }
  for (const link of graph.evidenceLinks) {
    if (scope.has(link.nodeId)) addEvidence(link.evidenceId);
  }
  return [...found.values()];
}

/** 对当前节点的立场：1 支持，-1 反驳，0 条件（限定或依赖）。 */
export type SourceStance = 1 | -1 | 0;
interface InheritedBase { via: string; depth: number; stance: SourceStance; path: string[] }
export interface InheritedPaper extends InheritedBase { paper: PaperKey }
export interface InheritedEvidence extends InheritedBase { evidence: Evidence }

const STANCE_OF: Readonly<Record<string, SourceStance>> = { supports: 1, contradicts: -1, qualifies: 0, depends_on: 0 };
/** 文献、证据挂到节点时的关系对应的立场；引用等其他关系按支持算。 */
export const linkStance = (relation?: string): SourceStance => STANCE_OF[relation ?? ""] ?? 1;
/** 路径上只要经过条件关系，整条就算条件；否则正负相乘。 */
const combine = (a: SourceStance, b: SourceStance): SourceStance => (a * b) as SourceStance;

/**
 * 传递来的文献和证据：沿“支持”“反驳”“限定”“依赖”往上游走，这几种关系才构成证据链。
 * “A 依赖 B”里 B 是 A 的条件，所以这一种要顺着箭头走，其余逆着箭头走。
 * 上游节点挂的文献、证据都汇总到这里。自己直接关联的不重复列出，有环也能结束。
 * path 是从当前节点往回走依次经过的节点（倒序地址），via 是最后一站，depth 是隔了几步。
 * stance 沿路相乘：支持的支持仍是支持，反驳的反驳算支持；来源挂上去时标了反驳也算一次。
 */
export function inheritedSources(
  graph: GraphLike,
  nodeId: string,
): { papers: InheritedPaper[]; evidence: InheritedEvidence[] } {
  const evidenceById = new Map(graph.evidence.map((e) => [e.id, e]));
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const directEvidence = new Set(graph.evidenceLinks.filter((l) => l.nodeId === nodeId).map((l) => l.evidenceId));
  const directPapers = new Set(graph.paperLinks.filter((l) => l.nodeId === nodeId).map((l) => paperKeyId(l)));
  for (const id of directEvidence) {
    const evidence = evidenceById.get(id);
    if (evidence) directPapers.add(paperKeyId(evidence));
  }
  const papers = new Map<string, InheritedPaper>();
  const evidence = new Map<string, InheritedEvidence>();
  const trail = new Map<string, { stance: SourceStance; path: string[] }>([[nodeId, { stance: 1, path: [] }]]);
  const info = (id: string, depth: number, relation?: string): InheritedBase => {
    const at = trail.get(id)!;
    return { via: id, depth, path: at.path, stance: combine(at.stance, linkStance(relation)) };
  };
  const addPaper = (paper: PaperKey, base: InheritedBase) => {
    const id = paperKeyId(paper);
    if (!directPapers.has(id) && !papers.has(id)) papers.set(id, { paper: { library: paper.library, itemKey: paper.itemKey }, ...base });
  };
  const addEvidence = (id: string | null | undefined, base: InheritedBase) => {
    const item = id ? evidenceById.get(id) : undefined;
    if (!item) return;
    if (!directEvidence.has(item.id) && !evidence.has(item.id)) evidence.set(item.id, { evidence: item, ...base });
    addPaper(item, base);
  };
  let frontier = [nodeId];
  for (let depth = 1; frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const edge of graph.edges) {
      const sign = STANCE_OF[edge.type];
      if (sign === undefined) continue;
      const [upstream, downstream] = edge.type === "depends_on" ? [edge.targetId, edge.sourceId] : [edge.sourceId, edge.targetId];
      if (!frontier.includes(downstream) || trail.has(upstream)) continue;
      const from = trail.get(downstream)!;
      trail.set(upstream, { stance: combine(from.stance, sign), path: [...from.path, upstream] });
      next.push(upstream);
      const node = nodeById.get(upstream);
      if (node?.paperLibrary && node.paperItemKey) addPaper({ library: node.paperLibrary, itemKey: node.paperItemKey }, info(node.id, depth));
      addEvidence(node?.evidenceId, info(upstream, depth));
    }
    for (const id of next) {
      for (const link of graph.paperLinks) if (link.nodeId === id) addPaper(link, info(id, depth, link.relation));
      for (const link of graph.evidenceLinks) if (link.nodeId === id) addEvidence(link.evidenceId, info(id, depth, link.relation));
    }
    frontier = next;
  }
  return { papers: [...papers.values()], evidence: [...evidence.values()] };
}

export interface DerivedEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
  kind: "edge" | "paperLink" | "evidenceLink" | "evidencePaper";
  /** 对应实体的 ID；派生的 cites 连线没有实体。 */
  entityId: string | null;
}

/**
 * 画布上的全部连线。证据和文献的连线都从关联派生（开发规划第 3 节）：
 * 只有节点存在时才画出来，关联本身不依赖画布。
 */
export function canvasEdges(graph: GraphLike): DerivedEdge[] {
  const paperNodes = new Map<string, string>();
  const evidenceNodes = new Map<string, string>();
  for (const node of graph.nodes) {
    if (node.paperLibrary && node.paperItemKey) {
      paperNodes.set(`${node.paperLibrary}/${node.paperItemKey}`, node.id);
    }
    if (node.evidenceId) evidenceNodes.set(node.evidenceId, node.id);
  }
  const live = new Set(graph.nodes.map((n) => n.id));
  const result: DerivedEdge[] = [];
  for (const edge of graph.edges) {
    if (!live.has(edge.sourceId) || !live.has(edge.targetId)) continue;
    result.push({
      id: `edge:${edge.id}`,
      source: edge.sourceId,
      target: edge.targetId,
      relation: edge.type,
      kind: "edge",
      entityId: edge.id,
    });
  }
  for (const link of graph.paperLinks) {
    const source = paperNodes.get(`${link.library}/${link.itemKey}`);
    if (!source || !live.has(link.nodeId) || source === link.nodeId) continue;
    result.push({
      id: `paperLink:${link.id}`,
      source,
      target: link.nodeId,
      relation: link.relation,
      kind: "paperLink",
      entityId: link.id,
    });
  }
  for (const link of graph.evidenceLinks) {
    const source = evidenceNodes.get(link.evidenceId);
    if (!source || !live.has(link.nodeId) || source === link.nodeId) continue;
    result.push({
      id: `evidenceLink:${link.id}`,
      source,
      target: link.nodeId,
      relation: link.relation,
      kind: "evidenceLink",
      entityId: link.id,
    });
  }
  for (const evidence of graph.evidence) {
    const source = evidenceNodes.get(evidence.id);
    const target = paperNodes.get(`${evidence.library}/${evidence.itemKey}`);
    if (!source || !target) continue;
    result.push({
      id: `evidencePaper:${evidence.id}`,
      source,
      target,
      relation: "cites",
      kind: "evidencePaper",
      entityId: null,
    });
  }
  return result;
}
