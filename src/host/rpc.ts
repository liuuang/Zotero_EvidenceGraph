import { exportPluginSettings, importPluginSettings, isPluginSettingsFile } from "../domain/pluginSettingsFile";
import { exportTypeScheme, importTypeScheme } from "../domain/typeScheme";
import { assertEnabledCreation, assertEnabledLayerSharing } from "../domain/typeAvailability";
import { isSide } from "../domain/edgeRouting";
import { mergeCustomTypes, usedCustomTypes } from "../domain/nodeTypes";
import { installPlugin, parsePluginFile, pluginFileText } from "../domain/plugins";
import { parseSettings, sanitizeSettings } from "../domain/settings";
import type { Operation, PaperKey, PaperRef } from "../domain/model";
import { ValidationError, paperKeyId } from "../domain/model";
import type { SourceHealth } from "../domain/source";
import type { BackupService } from "../services/BackupService";
import type { GraphRepository } from "../services/GraphRepository";
import type { MutationService } from "../services/MutationService";
import type { VersionService } from "../services/VersionService";
import type {
  AiStatus,
  DevInfo,
  PendingAction,
  RpcMethod,
  SourceReport,
  UiStateKey,
  WorkbenchApi,
} from "../shared/api";
import type { ZoteroAdapter } from "../zotero/ZoteroAdapter";
import type { PluginUpdateService } from "./updateService";

export interface RpcDeps {
  example?: { initialize(): Promise<string | null>; restore(): Promise<string> };
  mutation: MutationService;
  repository: GraphRepository;
  backup: BackupService;
  adapter: ZoteroAdapter;
  versions: VersionService;
  files: {
    pickSavePath(defaultName: string, extension?: "json" | "csv"): Promise<string | null>;
    pickOpenPath(): Promise<string | null>;
    write(path: string, text: string): Promise<void>;
    read(path: string): Promise<string>;
  };
  takePendingAction(): PendingAction | null;
  uiState: {
    get(key: UiStateKey): string | null;
    set(key: UiStateKey, value: string): void;
  };
  system: {
    aiStatus(): AiStatus;
    connectAi(): Promise<void>;
    disconnectAi(): Promise<void>;
    reveal(folder: "ai" | "data"): void;
    devInfo(): DevInfo;
    databaseLocation(mode: "move" | "select"): Promise<boolean>;
    cancelDatabaseLocation(): void;
    userName(): string;
    updates: PluginUpdateService;
  };
  /** 定位和打开原文后界面在 Zotero 那边，工作台里的提示看不到，要另外告知。 */
  notify(messageId: string, args?: Record<string, unknown>): void;
}

type Handlers = {
  [M in RpcMethod]: (
    args: Parameters<WorkbenchApi[M]>[0],
  ) => Promise<ReturnType<WorkbenchApi[M]>> | ReturnType<WorkbenchApi[M]>;
};

/** 操作里出现的文献：写入前刷新快照，文献以后失效时还能显示原来是哪一篇。 */
export function papersInOps(ops: readonly Operation[]): PaperKey[] {
  const found = new Map<string, PaperKey>();
  for (const op of ops) {
    const value = ((op as { value?: unknown }).value ??
      (op as { patch?: unknown }).patch) as Record<string, any> | undefined;
    if (!value) continue;
    if (value.library && value.itemKey) {
      found.set(paperKeyId(value as PaperKey), {
        library: value.library,
        itemKey: value.itemKey,
      });
    }
    if (value.paperLibrary && value.paperItemKey) {
      const key = { library: value.paperLibrary, itemKey: value.paperItemKey };
      found.set(paperKeyId(key), key);
    }
  }
  return [...found.values()];
}

export async function refreshSnapshots(
  adapter: ZoteroAdapter,
  repository: GraphRepository,
  papers: readonly PaperKey[],
): Promise<void> {
  const refs: PaperRef[] = [];
  for (const paper of papers) {
    const snapshot = await adapter.getSnapshot(paper);
    if (snapshot) refs.push({ ...paper, snapshot });
  }
  await repository.saveSnapshots(refs);
}

export function createRpcHandlers(deps: RpcDeps): Handlers {
  const { mutation, repository, backup, adapter, files, versions } = deps;

  const paperRefs = async (papers: readonly PaperKey[]): Promise<PaperRef[]> => {
    const refs: PaperRef[] = [];
    for (const paper of papers) {
      const snapshot =
        (await adapter.getSnapshot(paper)) ?? (await repository.getSnapshot(paper));
      refs.push({
        ...paper,
        snapshot: snapshot ?? {
          title: "",
          creators: "",
          year: "",
          publication: "",
          doi: "",
        },
      });
    }
    return refs;
  };

  return {
    initializeExample: () => deps.example?.initialize() ?? null,
    restoreExample: () => {
      if (!deps.example) throw new Error("Example service unavailable");
      return deps.example.restore();
    },
    status: () => ({ ready: true, error: null }),
    listProjects: () => repository.listProjects(),
    getGraph: ({ projectId }) => repository.getGraph(projectId),

    /** 按完整标题在所有文献库里找一篇文献（示例用）。只认标题完全相同的。 */
    findPaperByTitle: async ({ title }) => {
      const hits = await adapter.searchPapers(title, 10);
      const hit = hits.find((paper) => paper.title.trim() === title.trim());
      return hit
        ? { library: hit.library, itemKey: hit.itemKey, title: hit.title }
        : null;
    },

    applyOps: async ({ projectId, ops, layout, reason, layerId }) => {
      if (!Array.isArray(ops)) throw new ValidationError("error-empty-operation");
      const settings=parseSettings(deps.uiState.get("settings"));
      assertEnabledCreation(settings, ops);
      assertEnabledLayerSharing(settings,await repository.getGraph(projectId),ops);
      await refreshSnapshots(adapter, repository, papersInOps(ops));
      const result = await mutation.apply(ops, {
        projectId,
        origin: "human",
        reason,
        layerId,
        layout,
      });
      return result;
    },

    setEdgeAnchor: async ({ projectId, edgeKey, sourceSide, targetSide }) => {
      await repository.setAnchor(
        projectId,
        edgeKey,
        isSide(sourceSide) ? sourceSide : null,
        isSide(targetSide) ? targetSide : null,
      );
      return null;
    },

    undo: async ({ projectId }) => ({ batchId: await mutation.undo(projectId) }),
    redo: async ({ projectId }) => ({ batchId: await mutation.redo(projectId) }),
    history: ({ projectId }) => mutation.history(projectId),

    setLayout: ({ projectId, positions, layerId, reason }) =>
      mutation.setLayout(projectId, positions, { layerId, reason }),

    exportToFile: async ({ projectId }) => {
      const data = await backup.exportProject(projectId);
      // 带上用到的自定义类型，别的电脑导入后名称和颜色还在。
      const customTypes = usedCustomTypes(
        parseSettings(deps.uiState.get("settings")),
        data.nodes.map((node) => node.type),
      );
      const file = customTypes.length > 0 ? { ...data, customTypes } : data;
      const safeName = data.project.title.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80);
      const path = await files.pickSavePath(`${safeName}.researchgraph.json`);
      if (!path) return { path: null };
      await files.write(path, JSON.stringify(file, null, 2));
      return { path };
    },

    duplicateProject: ({ projectId, title }) =>
      backup.duplicateProject(projectId, title.trim().slice(0, 200) || "copy"),

    importFromFile: async () => {
      const path = await files.pickOpenPath();
      if (!path) return null;
      let data: unknown;
      try {
        data = JSON.parse(await files.read(path));
      } catch (error) {
        throw new ValidationError("error-import-invalid", String(error));
      }
      const result = await backup.importProject(data);
      // 文件里的类型定义来自别人，按设置的规则校验后再合并；本机已有同一 ID 时保留本机的。
      const incoming = sanitizeSettings({
        nodeTypes: { custom: (data as { customTypes?: unknown })?.customTypes },
      }).nodeTypes.custom;
      if (incoming.length > 0) {
        const settings = parseSettings(deps.uiState.get("settings"));
        const custom = mergeCustomTypes(settings.nodeTypes.custom, incoming);
        if (custom.length !== settings.nodeTypes.custom.length) {
          deps.uiState.set(
            "settings",
            JSON.stringify({ ...settings, nodeTypes: { ...settings.nodeTypes, custom } }),
          );
          return { ...result, settingsChanged: true };
        }
      }
      return result;
    },

    selectedPapers: async () => paperRefs(await adapter.getSelectedPapers()),
    pickPapers: async ({ multiple }) => paperRefs(await adapter.pickPapers(multiple)),
    evidenceFromDrop: ({ annotations }) => adapter.draftsFromDroppedAnnotations(annotations),
    papersFromDrop: async ({ itemIds, paths }) => paperRefs(await adapter.papersFromDrop(itemIds, paths)),
    paperRefs: ({ papers }) => paperRefs(papers),
    locatePapers: async ({ papers, library }) => {
      const report = await adapter.locatePapers(papers, library);
      const unselected = papers.length - report.selected.length;
      if (unselected > 0) {
        deps.notify("notice-locate-summary", {
          selected: report.selected.length,
          unselected,
        });
      }
      return report;
    },
    previewSource: ({ locator }) => adapter.previewSource(locator),

    openSource: async ({ locator }) => {
      const result = await adapter.openSource(locator);
      if (result.status === "opened" && result.degraded) {
        deps.notify("open-degraded-annotation");
      }
      return result;
    },

    checkSources: async ({ projectId }) => {
      const graph = await repository.getGraph(projectId);
      const report: SourceReport = { papers: {}, evidence: {} };
      if (!graph) return report;
      const checked = new Map<string, SourceHealth>();
      const checkPaper = async (paper: PaperKey) => {
        const id = paperKeyId(paper);
        if (!checked.has(id)) checked.set(id, await adapter.checkSource({ paper }));
        report.papers[id] = checked.get(id)!;
      };
      for (const link of graph.paperLinks) await checkPaper(link);
      for (const node of graph.nodes) {
        if (node.paperLibrary && node.paperItemKey) {
          await checkPaper({ library: node.paperLibrary, itemKey: node.paperItemKey });
        }
      }
      for (const evidence of graph.evidence) {
        report.evidence[evidence.id] = await adapter.checkSource({
          paper: { library: evidence.library, itemKey: evidence.itemKey },
          attachmentKey: evidence.attachmentKey,
          annotationKey: evidence.annotationKey,
          pageIndex: evidence.pageIndex,
        });
      }
      return report;
    },

    libraryNames: ({ libraries }) =>
      Object.fromEntries(libraries.map((key) => [key, adapter.libraryName(key)])),

    takePendingAction: () => deps.takePendingAction(),

    listCommits: ({ projectId }) => versions.listCommits(projectId),
    createCommit: ({ projectId, message, frozen }) =>
      versions.commit(projectId, { message, frozen, author: "human" }),
    versionDiff: ({ projectId, batchId }) => versions.diff(projectId, { to: batchId }),
    versionRestorePreview: ({ projectId, batchId }) =>
      versions.restorePreview(projectId, batchId),
    versionState: ({ projectId, batchId }) => versions.stateAt(projectId, batchId),
    restoreVersion: ({ projectId, batchId, reason }) =>
      versions.restore(projectId, batchId, { origin: "human", reason }),
    exportHistoryToFile: async ({ projectId }) => {
      const data = await versions.exportHistory(projectId);
      const safeName = data.project.title.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80);
      const path = await files.pickSavePath(`${safeName}.history.json`);
      if (!path) return { path: null };
      await files.write(path, JSON.stringify(data, null, 2));
      return { path };
    },
    saveCsv: async ({ defaultName, text }) => {
      const path = await files.pickSavePath(defaultName, "csv");
      if (!path) return { path: null };
      await files.write(path, text);
      return { path };
    },
    listDeletedProjects: () => repository.listDeletedProjects(),
    restoreProject: ({ projectId }) => mutation.restoreProject(projectId, "human"),
    purgeProject: ({ projectId }) => repository.purgeProject(projectId),
    getUiState: ({ key }) => deps.uiState.get(key),
    setUiState: ({ key, value }) => {
      deps.uiState.set(key, value);
      return null;
    },
    getAiStatus: () => deps.system.aiStatus(),
    connectAi: async () => {
      await deps.system.connectAi();
      return deps.system.aiStatus();
    },
    disconnectAi: async () => {
      await deps.system.disconnectAi();
      return deps.system.aiStatus();
    },
    // 只接受固定的两个位置，工作台页面不能让插件打开任意路径。
    revealFolder: ({ folder }) => {
      deps.system.reveal(folder === "ai" ? "ai" : "data");
      return null;
    },
    getDevInfo: () => deps.system.devInfo(),
    getAutomaticUpdates: () => deps.system.updates.getAutomaticUpdates(),
    setAutomaticUpdates: ({ enabled }) => deps.system.updates.setAutomaticUpdates(enabled),
    checkPluginUpdate: () => deps.system.updates.check(),
    installPluginUpdate: () => deps.system.updates.install(),
    changeDatabaseLocation: async ({ mode }) => {
      if (mode !== "move" && mode !== "select") throw new ValidationError("error-db-invalid");
      return await deps.system.databaseLocation(mode) ? deps.system.devInfo() : null;
    },
    cancelDatabaseLocation: () => {
      deps.system.cancelDatabaseLocation();
      return deps.system.devInfo();
    },
    getDefaultUserName: () => deps.system.userName(),
    countNodesByType: () => repository.countNodesByType(),

    exportNodeTypesToFile: async (params) => {
      const kind=params?.kind ?? "nodes";
      const file = exportTypeScheme(parseSettings(deps.uiState.get("settings")),kind);
      const path = await files.pickSavePath(kind === "nodes" ? "节点设置.researchgraph-nodes.json" : "关系设置.researchgraph-relations.json");
      if (!path) return { path: null };
      await files.write(path, JSON.stringify(file, null, 2));
      return { path };
    },

    importNodeTypesFromFile: async (params) => {
      const kind=params?.kind ?? "nodes";
      const path = await files.pickOpenPath();
      if (!path) return null;
      let data: unknown;
      try {
        data = JSON.parse(await files.read(path));
      } catch (error) {
        throw new ValidationError("error-node-types-file", String(error));
      }
      const result = importTypeScheme(parseSettings(deps.uiState.get("settings")), data,kind);
      if (!result.ok) throw new ValidationError("error-node-types-file", result.reason);
      deps.uiState.set("settings", JSON.stringify(result.settings));
      return { added: result.added, replaced: result.replaced };
    },

    // 外部插件只是一份类型和关系的清单，读进来校验后存进设置；不加载也不执行任何代码。
    installPluginFromFile: async () => {
      const path = await files.pickOpenPath();
      if (!path) return null;
      const text=await files.read(path);
      let data:unknown;
      try{data=JSON.parse(text);}catch{throw new ValidationError("error-plugin-file");}
      if(isPluginSettingsFile(data)){
        const settings=importPluginSettings(parseSettings(deps.uiState.get("settings")),data);
        deps.uiState.set("settings",JSON.stringify(settings));
        return {id:"plugin-settings",name:"",replaced:true};
      }
      const parsed = parsePluginFile(text);
      if (!parsed.ok) throw new ValidationError("error-plugin-file", parsed.error);
      const result = installPlugin(parseSettings(deps.uiState.get("settings")), parsed.manifest);
      if (!result.ok)
        throw new ValidationError(`error-plugin-${result.error}`, result.detail ?? parsed.manifest.id);
      deps.uiState.set("settings", JSON.stringify(result.settings));
      return { id: parsed.manifest.id, name: parsed.manifest.name, replaced: result.replaced };
    },

    exportPluginsToFile: async () => {
      const path=await files.pickSavePath("插件设置.researchgraph-plugins.json");
      if(!path)return {path:null};
      await files.write(path,JSON.stringify(exportPluginSettings(parseSettings(deps.uiState.get("settings"))),null,2));
      return {path};
    },

    exportPluginToFile: async ({ id }) => {
      const manifest = parseSettings(deps.uiState.get("settings")).plugins.find((p) => p.id === id);
      if (!manifest) throw new ValidationError("error-plugin-file", id);
      const path = await files.pickSavePath(`${id}.researchgraph-plugin.json`);
      if (!path) return { path: null };
      await files.write(path, pluginFileText(manifest));
      return { path };
    },
  };
}
