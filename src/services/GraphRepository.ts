import { DEFAULT_LAYER, defaultLayerId, layersFor, type LayerPosition } from "../domain/layers";
import { isSide, type EdgeAnchor, type Side } from "../domain/edgeRouting";
import { lastEditors, type NodeEditor } from "../domain/editors";
import type {
  Evidence,
  EvidenceLink,
  GraphEdge,
  GraphNode,
  LayoutPosition,
  PaperKey,
  PaperLink,
  PaperRef,
  PaperSnapshot,
  Project,
} from "../domain/model";
import { ValidationError, type LibraryKey } from "../domain/model";
import type { EntityStore } from "../storage/tables";

export interface ProjectGraph {
  project: Project;
  nodes: GraphNode[];
  edges: GraphEdge[];
  paperLinks: PaperLink[];
  evidence: Evidence[];
  evidenceLinks: EvidenceLink[];
  paperRefs: PaperRef[];
  layout: LayoutPosition[];
  layerLayouts?: LayerPosition[];
  anchors: EdgeAnchor[];
  /** 每个节点最后是 AI 还是用户改的；导入后没再改过的节点不在这里。 */
  editors: NodeEditor[];
}

export interface PaperUsage {
  paper: PaperKey;
  links: {
    projectId: string;
    projectTitle: string;
    nodeId: string;
    nodeTitle: string;
    relation: string;
  }[];
  evidence: {
    evidence: Evidence;
    nodes: { projectId: string; projectTitle: string; nodeId: string; nodeTitle: string }[];
  }[];
}

/** 读取侧。写入一律走 MutationService，布局和文献快照除外（它们不是科研决策）。 */
export class GraphRepository {
  constructor(
    private readonly store: EntityStore,
    private readonly now: () => number,
  ) {}

  listProjects(): Promise<Project[]> {
    return this.store.list("project");
  }

  async listDeletedProjects(): Promise<Project[]> {
    const all = await this.store.list("project", {}, { includeDeleted: true });
    return all.filter((project) => project.deletedAt !== null);
  }

  /**
   * 彻底删除一个已删除的项目：节点、关系、文献和证据关联、布局、连接面、操作历史和版本记录都删掉，
   * 不能撤销也不能恢复。证据是各项目共用的：只删没有被别的项目（包括别的已删除项目）用到的。
   * 文献快照留着，它只是标题、作者这些显示信息，别的项目也可能在用。
   * 还没删除（在回收站之外）的项目不允许彻底删除，必须先删除。
   */
  async purgeProject(projectId: string): Promise<{ evidence: number }> {
    const project = await this.store.get("project", projectId);
    if (!project) return { evidence: 0 };
    if (project.deletedAt === null) {
      throw new ValidationError("error-purge-not-deleted", `project/${projectId}`);
    }
    const sql = this.store.sql;
    return sql.transaction(async () => {
      const ids = (query: string, params: string[]) =>
        sql.query<{ id: string }>(query, ["id"], params).then((rows) => rows.map((r) => r.id));
      // 这个项目用到的证据，和别的项目也用到的证据。
      const used = new Set([
        ...(await ids("SELECT evidence_id AS id FROM evidence_link WHERE project_id = ?", [projectId])),
        ...(await ids(
          "SELECT evidence_id AS id FROM node WHERE project_id = ? AND evidence_id IS NOT NULL",
          [projectId],
        )),
      ]);
      const shared = new Set([
        ...(await ids("SELECT evidence_id AS id FROM evidence_link WHERE project_id <> ?", [projectId])),
        ...(await ids(
          "SELECT evidence_id AS id FROM node WHERE project_id <> ? AND evidence_id IS NOT NULL",
          [projectId],
        )),
      ]);
      const orphaned = [...used].filter((id) => !shared.has(id));

      const batches = `SELECT id FROM op_batch WHERE project_id = ?`;
      const statements: [string, string[]][] = [
        ["DELETE FROM version_commit WHERE project_id = ?", [projectId]],
        [`DELETE FROM op_log WHERE batch_id IN (${batches})`, [projectId]],
        // 撤销链在同一个项目内：先断开互相引用，再删。
        ["UPDATE op_batch SET reverts = NULL, reverted_by = NULL WHERE project_id = ?", [projectId]],
        ["DELETE FROM op_batch WHERE project_id = ?", [projectId]],
        ["DELETE FROM edge_anchor WHERE project_id = ?", [projectId]],
        ["DELETE FROM layer_layout WHERE project_id = ?", [projectId]],
        ["DELETE FROM layout WHERE project_id = ?", [projectId]],
        ["DELETE FROM evidence_link WHERE project_id = ?", [projectId]],
        ["DELETE FROM paper_link WHERE project_id = ?", [projectId]],
        ["DELETE FROM edge WHERE project_id = ?", [projectId]],
        ["DELETE FROM node WHERE project_id = ?", [projectId]],
        ["DELETE FROM project WHERE id = ?", [projectId]],
      ];
      for (const [statement, params] of statements) await sql.run(statement, params);
      for (const id of orphaned) await sql.run("DELETE FROM evidence WHERE id = ?", [id]);
      return { evidence: orphaned.length };
    });
  }

  async getGraph(projectId: string): Promise<ProjectGraph | null> {
    const project = await this.store.get("project", projectId);
    if (!project || project.deletedAt !== null) return null;
    const scope = { projectId };
    const nodes = await this.store.list("node", scope);
    const edges = await this.store.list("edge", scope);
    const paperLinks = await this.store.list("paperLink", scope);
    const evidenceLinks = await this.store.list("evidenceLink", scope);
    // 证据被引用的路径有两条：节点（EvidenceRecord）和关联。
    const evidenceIds = new Set<string>([
      ...nodes.flatMap((node) => (node.evidenceId ? [node.evidenceId] : [])),
      ...evidenceLinks.map((link) => link.evidenceId),
    ]);
    const evidence: Evidence[] = [];
    for (const id of evidenceIds) {
      const row = await this.store.get("evidence", id);
      if (row && row.deletedAt === null) evidence.push(row);
    }
    evidence.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

    const keys = new Map<string, PaperKey>();
    const addKey = (library: LibraryKey | null, itemKey: string | null) => {
      if (library && itemKey) keys.set(`${library}/${itemKey}`, { library, itemKey });
    };
    for (const n of nodes) addKey(n.paperLibrary, n.paperItemKey);
    for (const l of paperLinks) addKey(l.library, l.itemKey);
    for (const e of evidence) addKey(e.library, e.itemKey);
    const paperRefs: PaperRef[] = [];
    for (const key of keys.values()) {
      const snapshot = await this.getSnapshot(key);
      if (snapshot) paperRefs.push({ ...key, snapshot });
    }
    paperRefs.sort((a, b) =>
      `${a.library}/${a.itemKey}`.localeCompare(`${b.library}/${b.itemKey}`),
    );

    const layerLayouts = await this.getLayerLayouts(projectId);
    return {
      project,
      nodes,
      edges,
      paperLinks,
      evidence,
      evidenceLinks,
      paperRefs,
      layout: await this.getLayout(projectId),
      ...(layerLayouts.length ? { layerLayouts } : {}),
      anchors: await this.getAnchors(projectId),
      editors: await this.getEditors(projectId),
    };
  }

  async countNodesByType(): Promise<Record<string, number>> {
    const rows = await this.store.sql.query<{ type: string; count: number }>(
      "SELECT type, COUNT(*) AS count FROM node WHERE deleted_at IS NULL GROUP BY type",
      ["type", "count"],
    );
    return Object.fromEntries(rows.map((row) => [row.type, row.count]));
  }

  async getEditors(projectId: string): Promise<NodeEditor[]> {
    const batches = await this.store.sql.query<{
      id: number;
      origin: string;
      reverted_by: number | null;
    }>(
      "SELECT id, origin, reverted_by FROM op_batch WHERE project_id = ?",
      ["id", "origin", "reverted_by"],
      [projectId],
    );
    const entries = await this.store.sql.query<{
      seq: number;
      batch_id: number;
      entity_id: string;
    }>(
      `SELECT l.seq, l.batch_id, l.entity_id FROM op_log l
       JOIN op_batch b ON b.id = l.batch_id
       WHERE b.project_id = ? AND l.entity = 'node'`,
      ["seq", "batch_id", "entity_id"],
      [projectId],
    );
    return lastEditors(
      batches.map((b) => ({ id: b.id, origin: b.origin, revertedBy: b.reverted_by })),
      entries.map((e) => ({ seq: e.seq, batchId: e.batch_id, entityId: e.entity_id })),
    );
  }

  async getAnchors(projectId: string): Promise<EdgeAnchor[]> {
    const rows = await this.store.sql.query<{
      edge_key: string;
      source_side: string | null;
      target_side: string | null;
    }>(
      "SELECT edge_key, source_side, target_side FROM edge_anchor WHERE project_id = ? ORDER BY edge_key",
      ["edge_key", "source_side", "target_side"],
      [projectId],
    );
    return rows.map((row) => ({
      edgeKey: row.edge_key,
      sourceSide: isSide(row.source_side) ? row.source_side : null,
      targetSide: isSide(row.target_side) ? row.target_side : null,
    }));
  }

  /** 两端都设为自动时删除这一行。关系被删除后保留设置，撤销删除时连接面还在。 */
  async setAnchor(
    projectId: string,
    edgeKey: string,
    sourceSide: Side | null,
    targetSide: Side | null,
  ): Promise<void> {
    if (!sourceSide && !targetSide) {
      await this.store.sql.run("DELETE FROM edge_anchor WHERE project_id = ? AND edge_key = ?", [
        projectId,
        edgeKey,
      ]);
      return;
    }
    await this.store.sql.run(
      `INSERT INTO edge_anchor (project_id, edge_key, source_side, target_side) VALUES (?, ?, ?, ?)
       ON CONFLICT (project_id, edge_key) DO UPDATE SET
         source_side = excluded.source_side, target_side = excluded.target_side`,
      [projectId, edgeKey, sourceSide, targetSide],
    );
  }

  async getLayout(projectId: string): Promise<LayoutPosition[]> {
    return this.store.sql
      .query<{ node_id: string; x: number; y: number }>(
        "SELECT node_id, x, y FROM layout WHERE project_id = ? ORDER BY node_id",
        ["node_id", "x", "y"],
        [projectId],
      )
      .then((rows) => rows.map((r) => ({ nodeId: r.node_id, x: r.x, y: r.y })));
  }

  /** 内部初始化、导入和版本恢复直接写布局；界面上的位置变化走 MutationService，才能撤销。 */
  async setLayout(projectId: string, positions: readonly LayoutPosition[], layerId?: string): Promise<void> {
    if (!layerId) {
      const graph=await this.getGraph(projectId);
      if(graph) layerId=defaultLayerId(graph);
    }
    if (layerId && layerId !== DEFAULT_LAYER) {
      const graph = await this.getGraph(projectId);
      const layer = graph && layersFor(graph).layers.find((layer) => layer.id === layerId);
      if (!layer || positions.some(p => !layer.nodeIds.includes(p.nodeId) || !Number.isFinite(p.x) || !Number.isFinite(p.y))) throw new ValidationError("error-layer-data");
      await this.store.sql.transaction(async () => {
        for (const p of positions) await this.store.sql.run(
          "INSERT INTO layer_layout (project_id, layer_id, node_id, x, y) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, layer_id, node_id) DO UPDATE SET x=excluded.x,y=excluded.y",
          [projectId, layerId, p.nodeId, p.x, p.y]);
      });
      return;
    }
    await this.store.sql.transaction(async () => {
      for (const { nodeId, x, y } of positions) {
        await this.store.sql.run(
          `INSERT INTO layout (project_id, node_id, x, y) VALUES (?, ?, ?, ?)
           ON CONFLICT (project_id, node_id) DO UPDATE SET x = excluded.x, y = excluded.y`,
          [projectId, nodeId, x, y],
        );
      }
    });
  }

  async getLayerLayouts(projectId: string): Promise<LayerPosition[]> {
    const rows = await this.store.sql.query<{layer_id:string;node_id:string;x:number;y:number}>(
      "SELECT layer_id, node_id, x, y FROM layer_layout WHERE project_id = ? ORDER BY layer_id, node_id",
      ["layer_id","node_id","x","y"],[projectId]);
    return rows.map(p=>({layerId:p.layer_id,nodeId:p.node_id,x:p.x,y:p.y}));
  }

  async getSnapshot(paper: PaperKey): Promise<PaperSnapshot | null> {
    const [row] = await this.store.sql.query<{ snapshot: string }>(
      "SELECT snapshot FROM paper_ref WHERE library = ? AND item_key = ?",
      ["snapshot"],
      [paper.library, paper.itemKey],
    );
    return row ? JSON.parse(row.snapshot) : null;
  }

  async saveSnapshots(refs: readonly PaperRef[]): Promise<void> {
    if (refs.length === 0) return;
    const at = this.now();
    await this.store.sql.transaction(async () => {
      for (const ref of refs) {
        await this.store.sql.run(
          `INSERT INTO paper_ref (library, item_key, snapshot, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (library, item_key) DO UPDATE SET snapshot = excluded.snapshot, updated_at = excluded.updated_at`,
          [ref.library, ref.itemKey, JSON.stringify(ref.snapshot), at],
        );
      }
    });
  }

  /** 反向查询：一篇文献被哪些项目、节点引用，有哪些证据卡。 */
  async getPaperUsage(paper: PaperKey): Promise<PaperUsage> {
    const projects = new Map((await this.store.list("project")).map((p) => [p.id, p]));
    const nodeOf = async (id: string) => {
      const node = await this.store.get("node", id);
      const project = node && projects.get(node.projectId);
      return node && node.deletedAt === null && project ? { node, project } : null;
    };
    const links: PaperUsage["links"] = [];
    const paperLinks = await this.store.list("paperLink", {
      library: paper.library,
      itemKey: paper.itemKey,
    });
    for (const link of paperLinks) {
      const found = await nodeOf(link.nodeId);
      if (!found) continue;
      links.push({
        projectId: found.project.id,
        projectTitle: found.project.title,
        nodeId: found.node.id,
        nodeTitle: found.node.title,
        relation: link.relation,
      });
    }

    const evidence: PaperUsage["evidence"] = [];
    const rows = await this.store.list("evidence", {
      library: paper.library,
      itemKey: paper.itemKey,
    });
    for (const row of rows) {
      const nodes: PaperUsage["evidence"][number]["nodes"] = [];
      for (const link of await this.store.list("evidenceLink", { evidenceId: row.id })) {
        const found = await nodeOf(link.nodeId);
        if (!found) continue;
        nodes.push({
          projectId: found.project.id,
          projectTitle: found.project.title,
          nodeId: found.node.id,
          nodeTitle: found.node.title,
        });
      }
      evidence.push({ evidence: row, nodes });
    }
    return { paper, links, evidence };
  }
}
