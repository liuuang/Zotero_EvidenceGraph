import { remapLayers, layersFor } from "../domain/layers";
import {
  EXPORT_FORMAT,
  SCHEMA_VERSION,
  validateExport,
  type ProjectExport,
} from "../domain/exchange";
import { ValidationError, type Operation } from "../domain/model";
import type { EntityStore } from "../storage/tables";
import type { GraphRepository } from "./GraphRepository";
import type { MutationService } from "./MutationService";

export interface ImportResult {
  projectId: string;
  /** 文件中的项目 ID 已被占用，导入成了一份副本。 */
  copied: boolean;
}

export class BackupService {
  constructor(
    private readonly deps: {
      store: EntityStore;
      repository: GraphRepository;
      mutation: MutationService;
      newId: () => string;
      now: () => number;
    },
  ) {}

  async exportProject(projectId: string): Promise<ProjectExport> {
    const graph = await this.deps.repository.getGraph(projectId);
    if (!graph) throw new ValidationError("error-entity-missing", `project/${projectId}`);
    // 布局只导出还存在的节点。连接面和修改者只是本机的显示信息，不进导出文件。
    const live = new Set(graph.nodes.map((node) => node.id));
    const { anchors: _anchors, editors: _editors, ...content } = graph;
    return {
      format: EXPORT_FORMAT,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: this.deps.now(),
      ...content,
      project: { ...graph.project, layers: remapLayers(graph.project.layers, id=>id, graph) },
      layerLayouts: graph.layerLayouts?.filter(p=>live.has(p.nodeId)&&layersFor(graph).layers.some(l=>l.id===p.layerId&&l.nodeIds.includes(p.nodeId))),
      layout: graph.layout.filter((position) => live.has(position.nodeId)),
    };
  }

  /**
   * 导入项目。先做完整性校验，有问题整份拒绝；通过后作为一个批次写入，可以撤销。
   * 文件里的 ID 已存在时（包括已软删除的）换新 ID 导入为副本，绝不覆盖现有数据。
   * 证据全局共享：相同 ID 已存在时保留库里的版本（可能已被审核），只新增缺失的。
   */
  async importProject(data: unknown): Promise<ImportResult> {
    const errors = validateExport(data);
    if (errors.length > 0) {
      throw new ValidationError("error-import-invalid", errors.slice(0, 20).join("; "));
    }
    const file = data as ProjectExport;
    const copied = (await this.deps.store.get("project", file.project.id)) !== null;
    const result = await this.write(file, copied, copied ? `${file.project.title} (2)` : file.project.title);
    return { projectId: result.projectId, copied };
  }

  /**
   * 生成副本：节点、关系、文献关联、证据关联和布局都换新 ID 复制一份，连接面也带上。
   * 证据全局共享，副本引用同一条证据，和导入一样。整个副本是新项目里的一个批次，可以撤销。
   */
  async duplicateProject(projectId: string, title: string): Promise<{ projectId: string }> {
    const graph = await this.deps.repository.getGraph(projectId);
    if (!graph) throw new ValidationError("error-entity-missing", `project/${projectId}`);
    const result = await this.write(await this.exportProject(projectId), true, title);
    for (const anchor of graph.anchors) {
      const [kind, id] = anchor.edgeKey.split(":");
      if (!kind || !id) continue;
      await this.deps.repository.setAnchor(
        result.projectId,
        `${kind}:${result.map(id)}`,
        anchor.sourceSide,
        anchor.targetSide,
      );
    }
    return { projectId: result.projectId };
  }

  private async write(
    file: ProjectExport,
    copied: boolean,
    title: string,
  ): Promise<{ projectId: string; map: (id: string) => string }> {
    const { store, mutation, repository, newId } = this.deps;
    const ids = new Map<string, string>();
    const map = (id: string) => {
      if (!copied) return id;
      if (!ids.has(id)) ids.set(id, newId());
      return ids.get(id)!;
    };
    const projectId = map(file.project.id);

    const ops: Operation[] = [
      {
        kind: "project.create",
        value: {
          ...file.project,
          id: projectId,
          title,
          layers: remapLayers(file.project.layers, map, file as any),
        },
      },
    ];
    // 同 ID 的证据已被软删除（比如撤销过上一次导入）时不能引用它，也不能改动它
    // （重做要用），所以换新 ID 另存一份。
    const evidenceIds = new Map<string, string>();
    for (const evidence of file.evidence) {
      const existing = await store.get("evidence", evidence.id);
      if (!existing) {
        ops.push({ kind: "evidence.create", value: evidence });
      } else if (existing.deletedAt !== null) {
        const id = newId();
        evidenceIds.set(evidence.id, id);
        ops.push({ kind: "evidence.create", value: { ...evidence, id } });
      }
    }
    const mapEvidence = (id: string) => evidenceIds.get(id) ?? id;
    for (const node of file.nodes) {
      ops.push({
        kind: "node.create",
        value: {
          ...node,
          id: map(node.id),
          projectId,
          evidenceId: node.evidenceId ? mapEvidence(node.evidenceId) : node.evidenceId,
        },
      });
    }
    for (const edge of file.edges) {
      ops.push({
        kind: "edge.create",
        value: {
          ...edge,
          id: map(edge.id),
          projectId,
          sourceId: map(edge.sourceId),
          targetId: map(edge.targetId),
        },
      });
    }
    for (const link of file.paperLinks) {
      ops.push({
        kind: "paperLink.create",
        value: { ...link, id: map(link.id), projectId, nodeId: map(link.nodeId) },
      });
    }
    for (const link of file.evidenceLinks) {
      ops.push({
        kind: "evidenceLink.create",
        value: {
          ...link,
          id: map(link.id),
          projectId,
          nodeId: map(link.nodeId),
          evidenceId: mapEvidence(link.evidenceId),
        },
      });
    }

    await mutation.apply(ops, { projectId, origin: "import" });
    await repository.saveSnapshots(file.paperRefs);
    await repository.setLayout(
      projectId,
      file.layout.map((position) => ({ ...position, nodeId: map(position.nodeId) })),
    );
    for (const layerId of new Set((file.layerLayouts ?? []).map(p=>p.layerId)))
      await repository.setLayout(projectId, file.layerLayouts!.filter(p=>p.layerId===layerId).map(p=>({...p,nodeId:map(p.nodeId)})), layerId);
    return { projectId, map };
  }
}
