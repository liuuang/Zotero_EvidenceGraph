import { GraphRepository } from "./GraphRepository";
import {
  DEFAULT_LAYER,
  decodeLayers,
  defaultLayerId,
  layersFor,
  routeLayerOps,
  validateLayerGraph,
} from "../domain/layers";
import {
  ValidationError,
  type EntityName,
  type EntityTypes,
  type Evidence,
  type EvidenceLink,
  type GraphEdge,
  type GraphNode,
  type LayoutPosition,
  type NewEntity,
  type OpLogEntry,
  type Operation,
  type Origin,
  type PaperLink,
  NODE_STATUSES,
} from "../domain/model";
import {
  isNodeType,
  isProvenance,
  isRelationType,
  isReviewStatus,
} from "../domain/vocabulary";
import type { VersionState } from "../domain/version";
import type { EntityStore } from "../storage/tables";

export interface MutationDeps {
  store: EntityStore;
  newId: () => string;
  now: () => number;
}

export interface ApplyOptions {
  /** 操作归属的项目，撤销按项目进行。 */
  projectId: string;
  origin?: "human" | "ai" | "import";
  layerId?: string;
  reason?: string;
  /** 和这批实体修改一起保存、一起撤销的节点位置。 */
  layout?: readonly LayoutPosition[];
}

export interface ApplyResult {
  batchId: number;
  /** 与传入 ops 对应的实体 ID。 */
  ids: string[];
}

type Change = {
  entity: EntityName;
  id: string;
  action: "create" | "update" | "delete" | "restore";
  before: unknown | null;
  after: unknown | null;
};

type LayoutPoint = { x: number; y: number };
type LayoutChange = {
  layerId: string;
  changes: {
    nodeId: string;
    before: LayoutPoint | null;
    after: LayoutPoint | null;
  }[];
};

const DEFAULTS: { [E in EntityName]: () => Partial<EntityTypes[E]> } = {
  project: () => ({ description: "", stage: "exploring", layers: "{}" }),
  node: () => ({
    body: "",
    status: "draft",
    provenance: "human",
    evidenceId: null,
    paperLibrary: null,
    paperItemKey: null,
  }),
  edge: () => ({ rationale: "", reviewStatus: "suggested", provenance: "human" }),
  paperLink: () => ({
    relation: "cites",
    rationale: "",
    reviewStatus: "suggested",
    provenance: "human",
  }),
  evidence: () => ({
    attachmentKey: null,
    annotationKey: null,
    pageIndex: null,
    pageLabel: null,
    quote: "",
    finding: "",
    population: "",
    design: "",
    outcome: "",
    resultValue: "",
    fields: "{}",
    extractedBy: "human",
    reviewStatus: "suggested",
    reviewer: "",
  }),
  evidenceLink: () => ({
    relation: "supports",
    rationale: "",
    reviewedBy: "",
    provenance: "human",
  }),
};

/** updatedAt 每次写入都变，不算内容变化。 */
function sameContent(a: object, b: object): boolean {
  const content = (row: object) =>
    JSON.stringify(Object.entries(row).filter(([key]) => key !== "updatedAt").sort());
  return content(a) === content(b);
}

const IMMUTABLE_FIELDS = new Set(["id", "projectId", "createdAt", "deletedAt"]);
const ACTIONS = new Set(["create", "update", "delete"]);
const parseKind = (kind: Operation["kind"]) => {
  const [entity, action] = String(kind).split(".");
  // 操作也可能来自导入文件和 AI 提案，不能把不认识的动作落到删除分支。
  if (!entity || !Object.hasOwn(DEFAULTS, entity) || !ACTIONS.has(action ?? "")) {
    throw new ValidationError("error-unknown-method", String(kind));
  }
  return [entity, action] as [EntityName, "create" | "update" | "delete"];
};

/**
 * 所有写入的唯一入口。人工编辑、JSON 导入、AI 提案都走这里：
 * 在一个事务内校验、写入、记录 op_log，提交后通知 UI。
 */
export class MutationService {
  private readonly listeners = new Set<(projectId: string) => void>();

  constructor(private readonly deps: MutationDeps) {}

  onChange(listener: (projectId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(projectId: string): void {
    for (const listener of this.listeners) listener(projectId);
  }

  async apply(ops: readonly Operation[], options: ApplyOptions): Promise<ApplyResult> {
    if (ops.length === 0) throw new ValidationError("error-empty-operation");
    const origin = options.origin ?? "human";
    const { store } = this.deps;
    const result = await store.sql.transaction(async () => {
      const graph = await new GraphRepository(store, this.deps.now).getGraph(options.projectId);
      const inputCount = ops.length;
      ops = routeLayerOps(graph, ops, options.layerId, this.deps.newId);
      const routed = ops.length > inputCount;
      const changes: Change[] = [];
      const ids: string[] = [];
      for (const op of ops) ids.push(await this.applyOne(op, origin, changes));
      const afterGraph=await new GraphRepository(store,this.deps.now).getGraph(options.projectId);
      if(afterGraph)validateLayerGraph(afterGraph);
      const layoutChange = options.layout?.length
        ? await this.prepareLayoutChange(options.projectId, options.layout, options.layerId)
        : null;
      if (layoutChange) await this.applyLayoutChange(options.projectId, layoutChange, "after");
      const batchId = await this.recordBatch(
        options.projectId,
        origin,
        options.reason ?? "",
        null,
        changes,
        layoutChange,
      );
      return { batchId, ids: routed ? ids.slice(1) : ids };
    });
    this.notify(options.projectId);
    return result;
  }

  /** 单独保存一次位置变化，拖动节点、方向键微移和自动排版都走这里。 */
  async setLayout(
    projectId: string,
    positions: readonly LayoutPosition[],
    options: { layerId?: string; reason?: string } = {},
  ): Promise<{ batchId: number | null; moved: number }> {
    if (positions.length === 0) return { batchId: null, moved: 0 };
    let batchId: number | null = null;
    let moved = 0;
    await this.deps.store.sql.transaction(async () => {
      const layoutChange = await this.prepareLayoutChange(
        projectId,
        positions,
        options.layerId,
      );
      if (!layoutChange) return;
      await this.applyLayoutChange(projectId, layoutChange, "after");
      moved = layoutChange.changes.length;
      batchId = await this.recordBatch(
        projectId,
        "human",
        options.reason ?? "",
        null,
        [],
        layoutChange,
      );
    });
    if (batchId !== null) this.notify(projectId);
    return { batchId, moved };
  }

  private async prepareLayoutChange(
    projectId: string,
    positions: readonly LayoutPosition[],
    requestedLayerId?: string,
  ): Promise<LayoutChange | null> {
    const store = this.deps.store;
    const graph = await new GraphRepository(store, this.deps.now).getGraph(projectId);
    if (!graph) throw new ValidationError("error-entity-missing", `project/${projectId}`);
    const layerId = requestedLayerId ?? defaultLayerId(graph);
    const layer = layersFor(graph).layers.find((item) => item.id === layerId);
    if (!layer) throw new ValidationError("error-layer-data");

    const unique = new Map<string, LayoutPosition>();
    for (const position of positions) {
      if (
        !layer.nodeIds.includes(position.nodeId) ||
        !Number.isFinite(position.x) ||
        !Number.isFinite(position.y)
      ) {
        throw new ValidationError("error-layer-data");
      }
      unique.set(position.nodeId, position);
    }

    const current =
      layerId === DEFAULT_LAYER
        ? await this.deps.store.sql.query<{ node_id: string; x: number; y: number }>(
            "SELECT node_id, x, y FROM layout WHERE project_id = ?",
            ["node_id", "x", "y"],
            [projectId],
          )
        : await this.deps.store.sql.query<{ node_id: string; x: number; y: number }>(
            "SELECT node_id, x, y FROM layer_layout WHERE project_id = ? AND layer_id = ?",
            ["node_id", "x", "y"],
            [projectId, layerId],
          );
    const before = new Map(current.map((row) => [row.node_id, { x: row.x, y: row.y }]));
    const changes: LayoutChange["changes"] = [];
    for (const [nodeId, position] of unique) {
      const old = before.get(nodeId) ?? null;
      if (old?.x === position.x && old?.y === position.y) continue;
      changes.push({
        nodeId,
        before: old,
        after: { x: position.x, y: position.y },
      });
    }
    return changes.length ? { layerId, changes } : null;
  }

  private async applyLayoutChange(
    projectId: string,
    layout: LayoutChange,
    side: "before" | "after",
  ): Promise<void> {
    const sql = this.deps.store.sql;
    const defaultLayout = layout.layerId === DEFAULT_LAYER;
    for (const change of layout.changes) {
      const point = change[side];
      if (!point) {
        await sql.run(
          defaultLayout
            ? "DELETE FROM layout WHERE project_id = ? AND node_id = ?"
            : "DELETE FROM layer_layout WHERE project_id = ? AND layer_id = ? AND node_id = ?",
          defaultLayout
            ? [projectId, change.nodeId]
            : [projectId, layout.layerId, change.nodeId],
        );
        continue;
      }
      await sql.run(
        defaultLayout
          ? `INSERT INTO layout (project_id, node_id, x, y) VALUES (?, ?, ?, ?)
             ON CONFLICT(project_id, node_id) DO UPDATE SET x = excluded.x, y = excluded.y`
          : `INSERT INTO layer_layout (project_id, layer_id, node_id, x, y) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(project_id, layer_id, node_id) DO UPDATE SET x = excluded.x, y = excluded.y`,
        defaultLayout
          ? [projectId, change.nodeId, point.x, point.y]
          : [projectId, layout.layerId, change.nodeId, point.x, point.y],
      );
    }
  }

  private reverseLayoutChange(layout: LayoutChange): LayoutChange {
    return {
      layerId: layout.layerId,
      changes: layout.changes.map((change) => ({
        nodeId: change.nodeId,
        before: change.after,
        after: change.before,
      })),
    };
  }

  private async applyOne(
    op: Operation,
    origin: Origin,
    changes: Change[],
  ): Promise<string> {
    const [entity, action] = parseKind(op.kind);
    if (action === "create") {
      const value = (op as { value: NewEntity<EntityName> }).value;
      return this.create(entity, value, origin, changes);
    }
    const id = (op as { id: string }).id;
    if (action === "update") {
      const patch = (op as { patch: Record<string, unknown> }).patch;
      await this.update(entity, id, patch, origin, changes);
    } else {
      await this.remove(entity, id, origin, changes);
    }
    return id;
  }

  private async create(
    entity: EntityName,
    input: NewEntity<EntityName>,
    origin: Origin,
    changes: Change[],
  ): Promise<string> {
    const now = this.deps.now();
    const value = {
      ...DEFAULTS[entity](),
      ...input,
      id: (input as { id?: string }).id ?? this.deps.newId(),
      // 只有导入可以保留原有时间；其他来源不能伪造时间。
      createdAt: origin === "import" ? ((input as any).createdAt ?? now) : now,
      updatedAt: origin === "import" ? ((input as any).updatedAt ?? now) : now,
      deletedAt: null,
    } as unknown as EntityTypes[EntityName];

    await this.validate(entity, value);
    await this.deps.store.insert(entity, value);
    changes.push({ entity, id: value.id, action: "create", before: null, after: value });
    return value.id;
  }

  private async update(
    entity: EntityName,
    id: string,
    patch: Record<string, unknown>,
    origin: Origin,
    changes: Change[],
  ): Promise<void> {
    const before = await this.requireLive(entity, id);
    const clean = Object.fromEntries(
      Object.entries(patch).filter(([key]) => !IMMUTABLE_FIELDS.has(key)),
    );
    const after = {
      ...before,
      ...clean,
      updatedAt: this.deps.now(),
    } as EntityTypes[EntityName];
    await this.validate(entity, after);
    await this.deps.store.write(entity, after);
    changes.push({ entity, id, action: "update", before, after });
  }

  private async remove(
    entity: EntityName,
    id: string,
    origin: Origin,
    changes: Change[],
  ): Promise<void> {
    const before = await this.requireLive(entity, id);
    const now = this.deps.now();
    const after = { ...before, deletedAt: now, updatedAt: now };
    await this.deps.store.write(entity, after);
    changes.push({ entity, id, action: "delete", before, after });
    if (entity === "node") await this.cascadeNode(before as GraphNode, origin, changes);
  }

  /**
   * 删除节点时一并删除它在本项目的关系（不碰 Zotero，也不碰共享的 Evidence）。
   * 证据节点和文献节点代表“本项目对它的引用”，它们的关联也随之移除。
   */
  private async cascadeNode(
    node: GraphNode,
    origin: Origin,
    changes: Change[],
  ): Promise<void> {
    const { store } = this.deps;
    const project = { projectId: node.projectId };
    const seen = new Set<string>();
    const drop = async (entity: EntityName, items: { id: string }[]) => {
      for (const item of items) {
        const key = `${entity}/${item.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        await this.remove(entity, item.id, origin, changes);
      }
    };
    await drop("edge", await store.list("edge", { ...project, sourceId: node.id }));
    await drop("edge", await store.list("edge", { ...project, targetId: node.id }));
    await drop("paperLink", await store.list("paperLink", { ...project, nodeId: node.id }));
    await drop(
      "evidenceLink",
      await store.list("evidenceLink", { ...project, nodeId: node.id }),
    );
    if (node.evidenceId) {
      await drop(
        "evidenceLink",
        await store.list("evidenceLink", { ...project, evidenceId: node.evidenceId }),
      );
    }
    if (node.paperItemKey) {
      await drop(
        "paperLink",
        await store.list("paperLink", {
          ...project,
          library: node.paperLibrary,
          itemKey: node.paperItemKey,
        }),
      );
    }
  }

  private async requireLive<E extends EntityName>(entity: E, id: string) {
    const row = await this.deps.store.get(entity, id);
    if (!row || row.deletedAt !== null) {
      throw new ValidationError("error-entity-missing", `${entity}/${id}`);
    }
    return row;
  }

  private async validate(entity: EntityName, value: EntityTypes[EntityName]): Promise<void> {
    switch (entity) {
      case "project":
        decodeLayers((value as EntityTypes["project"]).layers);
        if (!(value as EntityTypes["project"]).title.trim?.()) {
          throw new ValidationError("error-title-required");
        }
        return;
      case "node":
        return this.validateNode(value as GraphNode);
      case "edge":
        return this.validateEdge(value as GraphEdge);
      case "paperLink":
        return this.validatePaperLink(value as PaperLink);
      case "evidence":
        return this.validateEvidence(value as Evidence);
      case "evidenceLink":
        return this.validateEvidenceLink(value as EvidenceLink);
    }
  }

  private async requireProject(projectId: unknown): Promise<void> {
    const project =
      typeof projectId === "string" ? await this.deps.store.get("project", projectId) : null;
    if (!project || project.deletedAt !== null) {
      throw new ValidationError("error-entity-missing", `project/${String(projectId)}`);
    }
  }

  private async requireNodeIn(projectId: string, nodeId: string): Promise<GraphNode> {
    const node = await this.deps.store.get("node", nodeId);
    if (!node || node.deletedAt !== null) {
      throw new ValidationError("error-entity-missing", `node/${nodeId}`);
    }
    if (node.projectId !== projectId) throw new ValidationError("error-cross-project");
    return node;
  }

  private async validateNode(node: GraphNode): Promise<void> {
    await this.requireProject(node.projectId);
    if (!isNodeType(node.type)) throw new ValidationError("error-node-type", String(node.type));
    if (!node.title?.trim()) throw new ValidationError("error-title-required");
    if (!NODE_STATUSES.includes(node.status)) {
      throw new ValidationError("error-node-status", String(node.status));
    }
    if (!isProvenance(node.provenance)) throw new ValidationError("error-provenance");
    if (node.type === "EvidenceRecord" && !node.evidenceId) {
      throw new ValidationError("error-evidence-node-needs-evidence");
    }
    if (node.type === "Paper" && !(node.paperItemKey && node.paperLibrary)) {
      throw new ValidationError("error-paper-node-needs-paper");
    }
    if (node.evidenceId) {
      const evidence = await this.deps.store.get("evidence", node.evidenceId);
      if (!evidence || evidence.deletedAt !== null) {
        throw new ValidationError("error-entity-missing", `evidence/${node.evidenceId}`);
      }
    }
  }

  private async hasLayerDuplicate(projectId:string, key:"edgeIds"|"paperLinkIds"|"evidenceLinkIds", id:string, rows:readonly {id:string}[]):Promise<boolean> {
    const project=await this.deps.store.get("project",projectId);
    const state=decodeLayers(project?.layers);
    if(!state)return rows.some(row=>row.id!==id);
    const owners=state.layers.filter(layer=>layer[key].includes(id));
    if(!owners.length)throw new ValidationError("error-layer-data");
    return rows.some(row=>row.id!==id && owners.some(layer=>layer[key].includes(row.id)));
  }

  private async validateEdge(edge: GraphEdge): Promise<void> {
    await this.requireProject(edge.projectId);
    if (!isRelationType(edge.type)) {
      throw new ValidationError("error-relation-type", String(edge.type));
    }
    // cites 连线由证据和文献派生，不单独存储（开发规划第 3 节）。
    if (edge.type === "cites") throw new ValidationError("error-cites-derived");
    if (!isReviewStatus(edge.reviewStatus)) throw new ValidationError("error-review-status");
    if (!isProvenance(edge.provenance)) throw new ValidationError("error-provenance");
    if (edge.sourceId === edge.targetId) throw new ValidationError("error-self-loop");
    const source = await this.requireNodeIn(edge.projectId, edge.sourceId);
    const target = await this.requireNodeIn(edge.projectId, edge.targetId);
    for (const node of [source, target]) {
      if (
        (node.type === "EvidenceRecord" && node.evidenceId) ||
        (node.type === "Paper" && node.paperItemKey)
      ) {
        throw new ValidationError("error-edge-to-source-node");
      }
    }
    const duplicates = await this.deps.store.list("edge", {
      projectId: edge.projectId,
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      type: edge.type,
    });
    if (await this.hasLayerDuplicate(edge.projectId, "edgeIds", edge.id, duplicates)) {
      throw new ValidationError("error-duplicate-relation");
    }
  }

  private async validatePaperLink(link: PaperLink): Promise<void> {
    await this.requireProject(link.projectId);
    await this.requireNodeIn(link.projectId, link.nodeId);
    if (!link.itemKey || !link.library) throw new ValidationError("error-paper-required");
    if (!isRelationType(link.relation)) {
      throw new ValidationError("error-relation-type", String(link.relation));
    }
    if (!isReviewStatus(link.reviewStatus)) throw new ValidationError("error-review-status");
    if (!isProvenance(link.provenance)) throw new ValidationError("error-provenance");
    const duplicates = await this.deps.store.list("paperLink", {
      nodeId: link.nodeId,
      library: link.library,
      itemKey: link.itemKey,
    });
    if (await this.hasLayerDuplicate(link.projectId, "paperLinkIds", link.id, duplicates)) {
      throw new ValidationError("error-duplicate-relation");
    }
  }

  private async validateEvidence(evidence: Evidence): Promise<void> {
    if (!evidence.itemKey || !evidence.library) {
      throw new ValidationError("error-paper-required");
    }
    if (!evidence.finding?.trim() && !evidence.quote?.trim()) {
      throw new ValidationError("error-evidence-empty");
    }
    if (!isReviewStatus(evidence.reviewStatus)) {
      throw new ValidationError("error-review-status");
    }
    if (!isProvenance(evidence.extractedBy)) throw new ValidationError("error-provenance");
  }

  private async validateEvidenceLink(link: EvidenceLink): Promise<void> {
    await this.requireProject(link.projectId);
    await this.requireNodeIn(link.projectId, link.nodeId);
    const evidence = await this.deps.store.get("evidence", link.evidenceId);
    if (!evidence || evidence.deletedAt !== null) {
      throw new ValidationError("error-entity-missing", `evidence/${link.evidenceId}`);
    }
    if (!isRelationType(link.relation)) {
      throw new ValidationError("error-relation-type", String(link.relation));
    }
    if (!isProvenance(link.provenance)) throw new ValidationError("error-provenance");
    const duplicates = await this.deps.store.list("evidenceLink", {
      evidenceId: link.evidenceId,
      nodeId: link.nodeId,
    });
    if (await this.hasLayerDuplicate(link.projectId, "evidenceLinkIds", link.id, duplicates)) {
      throw new ValidationError("error-duplicate-relation");
    }
  }

  private async recordBatch(
    projectId: string,
    origin: Origin,
    reason: string,
    reverts: number | null,
    changes: readonly Change[],
    layoutChange: LayoutChange | null = null,
  ): Promise<number> {
    const { sql } = this.deps.store;
    await sql.run(
      "INSERT INTO op_batch (project_id, origin, reason, at, reverts, layout_change_json) VALUES (?, ?, ?, ?, ?, ?)",
      [
        projectId,
        origin,
        reason,
        this.deps.now(),
        reverts,
        layoutChange ? JSON.stringify(layoutChange) : null,
      ],
    );
    const [row] = await sql.query<{ id: number }>("SELECT last_insert_rowid() AS id", ["id"]);
    const batchId = row!.id;
    for (const change of changes) {
      await sql.run(
        "INSERT INTO op_log (batch_id, entity, entity_id, action, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)",
        [
          batchId,
          change.entity,
          change.id,
          change.action,
          change.before === null ? null : JSON.stringify(change.before),
          change.after === null ? null : JSON.stringify(change.after),
        ],
      );
    }
    return batchId;
  }

  /** 把一个批次的改动反向写回，本身也记录为新批次。 */
  private async revert(
    projectId: string,
    target: number,
    origin: "undo" | "redo",
  ): Promise<number> {
    const { store } = this.deps;
    const { sql } = store;
    const rows = await sql.query<{
      entity: EntityName;
      entity_id: string;
      before_json: string | null;
      after_json: string;
      layout_change_json: string | null;
    }>(
      `SELECT l.entity, l.entity_id, l.before_json, l.after_json, b.layout_change_json
       FROM op_log l JOIN op_batch b ON b.id = l.batch_id
       WHERE l.batch_id = ? ORDER BY l.seq DESC`,
      ["entity", "entity_id", "before_json", "after_json", "layout_change_json"],
      [target],
    );
    const [layoutRow] = await sql.query<{ layout_change_json: string | null }>(
      "SELECT layout_change_json FROM op_batch WHERE id = ?",
      ["layout_change_json"],
      [target],
    );
    const targetLayout = layoutRow?.layout_change_json
      ? (JSON.parse(layoutRow.layout_change_json) as LayoutChange)
      : null;
    if (targetLayout) await this.applyLayoutChange(projectId, targetLayout, "before");
    const changes: Change[] = [];
    for (const row of rows) {
      const current = await store.get(row.entity, row.entity_id);
      let next: EntityTypes[EntityName];
      if (row.before_json !== null) {
        next = JSON.parse(row.before_json);
      } else {
        // 撤销“创建”：行不做物理删除，保留以便重做。
        const now = this.deps.now();
        next = { ...JSON.parse(row.after_json), deletedAt: now, updatedAt: now };
      }
      await store.write(row.entity, next);
      changes.push({
        entity: row.entity,
        id: row.entity_id,
        action: next.deletedAt === null ? "restore" : "delete",
        before: current,
        after: next,
      });
    }
    const inverseLayout = targetLayout ? this.reverseLayoutChange(targetLayout) : null;
    const batchId = await this.recordBatch(
      projectId,
      origin,
      "",
      target,
      changes,
      inverseLayout,
    );
    await sql.run("UPDATE op_batch SET reverted_by = ? WHERE id = ?", [batchId, target]);
    return batchId;
  }

  /**
   * 把项目写成给定的状态（版本恢复），作为一批新操作记录，可以撤销。
   * 不走校验：这是曾经合法的状态，而逐条校验可能拒绝它，比如相互引用的对象要一起恢复。
   */
  async restoreState(
    projectId: string,
    target: VersionState,
    options: { origin: "human" | "ai"; reason: string },
  ): Promise<{ batchId: number }> {
    const { store } = this.deps;
    const batchId = await store.sql.transaction(async () => {
      const changes: Change[] = [];
      const now = this.deps.now();
      const put = async (entity: EntityName, wanted: readonly { id: string }[], scoped: boolean) => {
        const wantedIds = new Set(wanted.map((row) => row.id));
        for (const row of wanted) {
          const current = await store.get(entity, row.id);
          if (current && sameContent(current, row)) continue;
          const next = { ...(entity === "project" ? { layers: "{}" } : {}), ...row, updatedAt: now } as EntityTypes[EntityName];
          await store.write(entity, next);
          changes.push({
            entity,
            id: row.id,
            action: current?.deletedAt === null ? "update" : "restore",
            before: current,
            after: next,
          });
        }
        // 证据跨项目共享：这个版本没引用，不代表别的项目也不用。
        if (!scoped) return;
        for (const current of await store.list(entity, { projectId })) {
          if (wantedIds.has(current.id)) continue;
          const after = { ...current, deletedAt: now, updatedAt: now };
          await store.write(entity, after);
          changes.push({ entity, id: current.id, action: "delete", before: current, after });
        }
      };
      await put("project", target.project ? [target.project] : [], false);
      await put("evidence", target.evidence, false);
      await put("node", target.nodes, true);
      await put("edge", target.edges, true);
      await put("paperLink", target.paperLinks, true);
      await put("evidenceLink", target.evidenceLinks, true);
      if (changes.length === 0) throw new ValidationError("error-version-same");
      return this.recordBatch(projectId, options.origin, options.reason, null, changes);
    });
    this.notify(projectId);
    return { batchId };
  }

  /** 恢复已删除的项目。项目删除后不在列表里，无法再用撤销。 */
  async restoreProject(id: string, origin: "human" | "ai"): Promise<{ batchId: number }> {
    const { store } = this.deps;
    const batchId = await store.sql.transaction(async () => {
      const before = await store.get("project", id);
      if (!before || before.deletedAt === null) {
        throw new ValidationError("error-entity-missing", `project/${id}`);
      }
      const after = { ...before, deletedAt: null, updatedAt: this.deps.now() };
      await store.write("project", after);
      return this.recordBatch(id, origin, "", null, [
        { entity: "project", id, action: "restore", before, after },
      ]);
    });
    this.notify(id);
    return { batchId };
  }

  private async undoTarget(projectId: string): Promise<number | null> {
    const [row] = await this.deps.store.sql.query<{ id: number | null }>(
      "SELECT MAX(id) AS id FROM op_batch WHERE project_id = ? AND origin != 'undo' AND reverted_by IS NULL",
      ["id"],
      [projectId],
    );
    return row?.id ?? null;
  }

  /** 只有最新的普通操作之后的撤销才能重做；有新操作后，重做历史作废。 */
  private async redoTarget(projectId: string): Promise<number | null> {
    const [row] = await this.deps.store.sql.query<{ id: number | null }>(
      `SELECT MAX(id) AS id FROM op_batch
       WHERE project_id = ? AND origin = 'undo' AND reverted_by IS NULL
         AND id > COALESCE(
           (SELECT MAX(id) FROM op_batch
            WHERE project_id = ? AND origin NOT IN ('undo', 'redo')), 0)`,
      ["id"],
      [projectId, projectId],
    );
    return row?.id ?? null;
  }

  async undo(projectId: string): Promise<number | null> {
    const batchId = await this.deps.store.sql.transaction(async () => {
      const target = await this.undoTarget(projectId);
      return target === null ? null : this.revert(projectId, target, "undo");
    });
    if (batchId !== null) this.notify(projectId);
    return batchId;
  }

  async redo(projectId: string): Promise<number | null> {
    const batchId = await this.deps.store.sql.transaction(async () => {
      const target = await this.redoTarget(projectId);
      return target === null ? null : this.revert(projectId, target, "redo");
    });
    if (batchId !== null) this.notify(projectId);
    return batchId;
  }

  async history(
    projectId: string,
    limit = 100,
  ): Promise<{ entries: OpLogEntry[]; canUndo: boolean; canRedo: boolean }> {
    const { store } = this.deps;
    const batches = await store.sql.query<{
      id: number;
      origin: Origin;
      reason: string;
      at: number;
      reverts: number | null;
      reverted_by: number | null;
      layout_change_json: string | null;
    }>(
      "SELECT id, origin, reason, at, reverts, reverted_by, layout_change_json FROM op_batch WHERE project_id = ? ORDER BY id DESC LIMIT ?",
      ["id", "origin", "reason", "at", "reverts", "reverted_by", "layout_change_json"],
      [projectId, limit],
    );
    const entries: OpLogEntry[] = [];
    for (const batch of batches) {
      const ops = await store.sql.query<{
        entity: EntityName;
        entity_id: string;
        action: string;
        before_json: string | null;
        after_json: string | null;
      }>(
        "SELECT entity, entity_id, action, before_json, after_json FROM op_log WHERE batch_id = ? ORDER BY seq",
        ["entity", "entity_id", "action", "before_json", "after_json"],
        [batch.id],
      );
      const layout = batch.layout_change_json
        ? (JSON.parse(batch.layout_change_json) as LayoutChange)
        : null;
      entries.push({
        batchId: batch.id,
        origin: batch.origin,
        reason: batch.reason,
        at: batch.at,
        reverts: batch.reverts,
        revertedBy: batch.reverted_by,
        ops: ops.map((op) => {
          const row = JSON.parse(op.after_json ?? op.before_json ?? "{}");
          return {
            entity: op.entity,
            entityId: op.entity_id,
            action: op.action,
            title: row.title ?? row.finding ?? row.quote ?? row.relation ?? row.type ?? "",
          };
        }),
        ...(layout
          ? { layoutNodeIds: layout.changes.map((change) => change.nodeId) }
          : {}),
      });
    }
    return {
      entries,
      canUndo: (await this.undoTarget(projectId)) !== null,
      canRedo: (await this.redoTarget(projectId)) !== null,
    };
  }
}
