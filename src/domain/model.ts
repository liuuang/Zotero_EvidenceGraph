import type { NodeType, Provenance, RelationType, ReviewStatus } from "./vocabulary";

/**
 * 实体类型。字段名与数据库列一一对应（camelCase ↔ snake_case），见 storage/tables.ts。
 * 约定见开发规划第 3 节：持久化存 libraryKey；证据与节点的关系只存 EvidenceLink；
 * 所有实体软删除，撤销和版本恢复才能找回。
 */

/** 可跨设备迁移的文献库标识：个人库为 "u"，群组库为 "g:<groupID>"。 */
export type LibraryKey = "u" | `g:${number}`;

export const isLibraryKey = (value: unknown): value is LibraryKey =>
  typeof value === "string" && /^(u|g:\d+)$/.test(value);

export interface PaperKey {
  library: LibraryKey;
  itemKey: string;
}

export const paperKeyId = (paper: PaperKey): string => `${paper.library}/${paper.itemKey}`;

interface Timestamps {
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Project extends Timestamps {
  id: string;
  title: string;
  description: string;
  stage: string;
  /** 图层定义与成员归属，旧项目缺省为单一默认层。 */
  layers?: string;
}

export const NODE_STATUSES = ["draft", "confirmed", "archived"] as const;
export type NodeStatus = (typeof NODE_STATUSES)[number];

export interface GraphNode extends Timestamps {
  id: string;
  projectId: string;
  type: NodeType;
  title: string;
  body: string;
  status: NodeStatus;
  provenance: Provenance;
  /** EvidenceRecord 节点指向的证据。节点只负责“在图上出现”。 */
  evidenceId: string | null;
  /** Paper 节点指向的 Zotero 文献。 */
  paperLibrary: LibraryKey | null;
  paperItemKey: string | null;
}

export interface GraphEdge extends Timestamps {
  id: string;
  projectId: string;
  sourceId: string;
  targetId: string;
  type: RelationType;
  rationale: string;
  reviewStatus: ReviewStatus;
  provenance: Provenance;
}

/** 节点与 Zotero 文献的关联。批量关联默认 cites，不能未经核查就标为“支持”。 */
export interface PaperLink extends Timestamps {
  id: string;
  projectId: string;
  nodeId: string;
  library: LibraryKey;
  itemKey: string;
  relation: RelationType;
  rationale: string;
  reviewStatus: ReviewStatus;
  provenance: Provenance;
}

/** 证据全局共享，只存原文事实；项目内的解释放在 EvidenceLink。 */
export interface Evidence extends Timestamps {
  id: string;
  library: LibraryKey;
  itemKey: string;
  attachmentKey: string | null;
  annotationKey: string | null;
  pageIndex: number | null;
  pageLabel: string | null;
  quote: string;
  finding: string;
  population: string;
  design: string;
  outcome: string;
  resultValue: string;
  /** 用户自定义字段的值，JSON 对象 {字段 ID: 值}。字段的名称和形式在设置里定义。 */
  fields: string;
  extractedBy: Provenance;
  reviewStatus: ReviewStatus;
  reviewer: string;
}

export interface EvidenceLink extends Timestamps {
  id: string;
  projectId: string;
  evidenceId: string;
  nodeId: string;
  relation: RelationType;
  rationale: string;
  reviewedBy: string;
  provenance: Provenance;
}

/** 文献元数据快照：文献失效时仍能告诉用户原来引用的是哪一篇。 */
export interface PaperSnapshot {
  title: string;
  creators: string;
  year: string;
  publication: string;
  doi: string;
}

export interface PaperRef extends PaperKey {
  snapshot: PaperSnapshot;
}

export interface LayoutPosition {
  nodeId: string;
  x: number;
  y: number;
}

export interface EntityTypes {
  project: Project;
  node: GraphNode;
  edge: GraphEdge;
  paperLink: PaperLink;
  evidence: Evidence;
  evidenceLink: EvidenceLink;
}
export type EntityName = keyof EntityTypes;

export const ENTITY_NAMES = [
  "project",
  "node",
  "edge",
  "paperLink",
  "evidence",
  "evidenceLink",
] as const satisfies readonly EntityName[];

export type NewEntity<E extends EntityName> = Partial<EntityTypes[E]>;

type CreateOp<E extends EntityName> = { kind: `${E}.create`; value: NewEntity<E> };
type UpdateOp<E extends EntityName> = {
  kind: `${E}.update`;
  id: string;
  patch: Partial<EntityTypes[E]>;
};
type DeleteOp<E extends EntityName> = { kind: `${E}.delete`; id: string };
type OpsOf<E extends EntityName> = CreateOp<E> | UpdateOp<E> | DeleteOp<E>;

/** 所有写入都转成 Operation，由 MutationService 执行。 */
export type Operation = { [E in EntityName]: OpsOf<E> }[EntityName];

export type Origin = "human" | "ai" | "import" | "undo" | "redo";

export interface OpLogEntry {
  batchId: number;
  origin: Origin;
  reason: string;
  at: number;
  reverts: number | null;
  revertedBy: number | null;
  ops: { entity: EntityName; entityId: string; action: string; title: string }[];
  /** 这一批还改了哪些节点的位置；“只看选中节点”的历史筛选也要能找到它。 */
  layoutNodeIds?: string[];
}

export class ValidationError extends Error {
  override name = "ValidationError";
  constructor(
    /** l10n 消息 ID，不带插件前缀。 */
    readonly code: string,
    readonly detail: string = "",
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
}
