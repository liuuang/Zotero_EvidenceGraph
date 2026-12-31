import type { LayerPosition } from "../domain/layers";
import { ValidationError, type EntityName, type LayoutPosition } from "../domain/model";
import {
  EMPTY_VERSION,
  diffVersions,
  type VersionChange,
  type VersionCommit,
  type VersionState,
} from "../domain/version";
import type { EntityStore } from "../storage/tables";
import type { GraphRepository } from "./GraphRepository";
import type { MutationService } from "./MutationService";

export interface VersionDeps {
  store: EntityStore;
  repository: GraphRepository;
  mutation: MutationService;
  now: () => number;
}

const COMMIT_COLUMNS = ["id", "project_id", "batch_id", "message", "frozen", "author", "at"];

type CommitRow = {
  id: number;
  project_id: string;
  batch_id: number;
  message: string;
  frozen: number;
  author: "human" | "ai";
  at: number;
};

const toCommit = (row: CommitRow): VersionCommit => ({
  id: row.id,
  projectId: row.project_id,
  batchId: row.batch_id,
  message: row.message,
  frozen: row.frozen === 1,
  author: row.author,
  at: row.at,
});

const PROJECT_ENTITIES = {
  node: "nodes",
  edge: "edges",
  paperLink: "paperLinks",
  evidenceLink: "evidenceLinks",
} as const;

/**
 * 类 Git 的版本管理。op_log 记录了每次修改前后的内容，
 * 所以任何一批操作之后的状态都能反推出来，不必为每个版本存一份快照。
 * 恢复也写入 op_log，所以恢复本身可以撤销。只碰插件数据，不碰 Zotero。
 */
export class VersionService {
  constructor(private readonly deps: VersionDeps) {}

  private get sql() {
    return this.deps.store.sql;
  }

  private async latestBatch(projectId: string): Promise<number | null> {
    const [row] = await this.sql.query<{ id: number | null }>(
      "SELECT MAX(id) AS id FROM op_batch WHERE project_id = ?",
      ["id"],
      [projectId],
    );
    return row?.id ?? null;
  }

  private async requireBatch(projectId: string, batchId: number): Promise<void> {
    const rows = await this.sql.query<{ id: number }>(
      "SELECT id FROM op_batch WHERE id = ? AND project_id = ?",
      ["id"],
      [batchId, projectId],
    );
    if (rows.length === 0) {
      throw new ValidationError("error-entity-missing", `version/${batchId}`);
    }
  }

  /** 项目在 batchId 这批操作结束时的内容。不传时返回当前内容。 */
  async stateAt(projectId: string, batchId?: number | null): Promise<VersionState> {
    if (batchId !== undefined && batchId !== null) await this.requireBatch(projectId, batchId);
    const rows = await this.sql.query<{
      entity: EntityName;
      entity_id: string;
      before_json: string | null;
    }>(
      `SELECT l.entity, l.entity_id, l.before_json FROM op_log l
       JOIN op_batch b ON b.id = l.batch_id
       WHERE b.project_id = ? AND b.id > ?
       ORDER BY l.seq DESC`,
      ["entity", "entity_id", "before_json"],
      [projectId, batchId ?? Number.MAX_SAFE_INTEGER],
    );
    // 从新到旧覆盖，留下的就是那批操作之后第一次修改之前的内容。
    const rolledBack = new Map<string, Record<string, any> | null>();
    for (const row of rows) {
      rolledBack.set(
        `${row.entity}/${row.entity_id}`,
        row.before_json === null ? null : JSON.parse(row.before_json),
      );
    }
    const live = <T extends { id: string; deletedAt: number | null }>(
      entity: EntityName,
      current: readonly T[],
    ): T[] => {
      const result = new Map<string, T>(current.map((row) => [row.id, row]));
      const prefix = `${entity}/`;
      for (const [key, value] of rolledBack) {
        if (!key.startsWith(prefix)) continue;
        const id = key.slice(prefix.length);
        if (value && value.deletedAt === null) result.set(id, value as T);
        else result.delete(id);
      }
      return [...result.values()].sort(
        (a, b) => (a as any).createdAt - (b as any).createdAt || a.id.localeCompare(b.id),
      );
    };

    const { store } = this.deps;
    const scope = { projectId };
    const state: VersionState = { ...EMPTY_VERSION };
    const project = await store.get("project", projectId);
    [state.project = null] = live("project", project && !project.deletedAt ? [project] : []);
    for (const [entity, field] of Object.entries(PROJECT_ENTITIES)) {
      (state as any)[field] = live(entity as EntityName, await store.list(entity as any, scope));
    }

    // 证据全局共享，只取这个版本引用到的。
    const ids = new Set<string>([
      ...state.nodes.flatMap((node) => (node.evidenceId ? [node.evidenceId] : [])),
      ...state.evidenceLinks.map((link) => link.evidenceId),
    ]);
    const evidence = [];
    for (const id of ids) {
      const key = `evidence/${id}`;
      const row = rolledBack.has(key) ? rolledBack.get(key) : await store.get("evidence", id);
      if (row && row.deletedAt === null) evidence.push(row);
    }
    state.evidence = (evidence as VersionState["evidence"]).sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    );
    return state;
  }

  /** 这一批的前一批。第一批之前是空状态。 */
  private async previousBatch(projectId: string, batchId: number): Promise<number | null> {
    const [row] = await this.sql.query<{ id: number | null }>(
      "SELECT MAX(id) AS id FROM op_batch WHERE project_id = ? AND id < ?",
      ["id"],
      [projectId, batchId],
    );
    return row?.id ?? null;
  }

  /** 比较两个版本。to 不传表示当前内容；from 不传表示 to 的前一个版本。 */
  async diff(
    projectId: string,
    options: { from?: number | null; to?: number | null } = {},
  ): Promise<VersionChange[]> {
    const to = await this.stateAt(projectId, options.to);
    let fromBatch = options.from ?? null;
    if (fromBatch === null) {
      const anchor = options.to ?? (await this.latestBatch(projectId));
      fromBatch = anchor === null ? null : await this.previousBatch(projectId, anchor);
      if (fromBatch === null) return diffVersions(EMPTY_VERSION, to);
    }
    return diffVersions(await this.stateAt(projectId, fromBatch), to);
  }

  /** 恢复到这个版本会造成的变化：从当前内容到这个版本，方向和“比较版本”相反。 */
  async restorePreview(projectId: string, batchId: number): Promise<VersionChange[]> {
    return diffVersions(await this.stateAt(projectId), await this.stateAt(projectId, batchId));
  }

  async commit(
    projectId: string,
    input: { message: string; frozen?: boolean; author: "human" | "ai" },
  ): Promise<VersionCommit> {
    const message = input.message.trim();
    if (!message) throw new ValidationError("error-commit-message");
    const graph = await this.deps.repository.getGraph(projectId);
    if (!graph) throw new ValidationError("error-entity-missing", `project/${projectId}`);
    const batchId = await this.latestBatch(projectId);
    if (batchId === null) throw new ValidationError("error-version-empty");
    const at = this.deps.now();
    await this.sql.run(
      `INSERT INTO version_commit (project_id, batch_id, message, frozen, author, at, layout_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        projectId,
        batchId,
        message,
        input.frozen ? 1 : 0,
        input.author,
        at,
        JSON.stringify({layout:graph.layout,layerLayouts:graph.layerLayouts??[]}),
      ],
    );
    const [row] = await this.sql.query<CommitRow>(
      `SELECT ${COMMIT_COLUMNS.join(", ")} FROM version_commit WHERE id = last_insert_rowid()`,
      COMMIT_COLUMNS,
    );
    this.deps.mutation.notify(projectId);
    return toCommit(row!);
  }

  async listCommits(projectId: string): Promise<VersionCommit[]> {
    const rows = await this.sql.query<CommitRow>(
      `SELECT ${COMMIT_COLUMNS.join(", ")} FROM version_commit WHERE project_id = ? ORDER BY id DESC`,
      COMMIT_COLUMNS,
      [projectId],
    );
    return rows.map(toCommit);
  }

  /**
   * 回到某个版本。缺失的文献引用照常保留，由来源校验提示修复（PRD 9.4）。
   * 布局不进 op_log，只有保存过版本的那一批才能恢复布局。
   */
  async restore(
    projectId: string,
    batchId: number,
    options: { origin: "human" | "ai"; reason: string },
  ): Promise<{ batchId: number }> {
    const target = await this.stateAt(projectId, batchId);
    if (!target.project) throw new ValidationError("error-version-empty");
    const result = await this.deps.mutation.restoreState(projectId, target, options);
    const [row] = await this.sql.query<{ layout_json: string }>(
      "SELECT layout_json FROM version_commit WHERE project_id = ? AND batch_id = ? ORDER BY id DESC LIMIT 1",
      ["layout_json"],
      [projectId, batchId],
    );
    if (row) {
      const saved:LayoutPosition[]|{layout:LayoutPosition[];layerLayouts:LayerPosition[]} = JSON.parse(row.layout_json);
      const layout=Array.isArray(saved)?saved:saved.layout;
      await this.deps.repository.setLayout(projectId, layout);
      await this.sql.run("DELETE FROM layer_layout WHERE project_id = ?",[projectId]);
      if(!Array.isArray(saved))for(const layerId of new Set(saved.layerLayouts.map(p=>p.layerId)))
        await this.deps.repository.setLayout(projectId,saved.layerLayouts.filter(p=>p.layerId===layerId),layerId);
      this.deps.mutation.notify(projectId);
    }
    return result;
  }

  /** 完整的决策记录：版本和每一批操作。 */
  async exportHistory(projectId: string) {
    const graph = await this.deps.repository.getGraph(projectId);
    if (!graph) throw new ValidationError("error-entity-missing", `project/${projectId}`);
    const { entries } = await this.deps.mutation.history(projectId, Number.MAX_SAFE_INTEGER);
    return {
      schemaVersion: 1,
      project: graph.project,
      commits: await this.listCommits(projectId),
      history: entries,
    };
  }
}
