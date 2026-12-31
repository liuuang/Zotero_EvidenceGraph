import type { Side } from "../domain/edgeRouting";
import type { ProjectExport } from "../domain/exchange";
import type {
  LayoutPosition,
  LibraryKey,
  OpLogEntry,
  Operation,
  PaperKey,
  PaperRef,
  Project,
} from "../domain/model";
import type {
  EvidenceDraft,
  EvidenceLocator,
  LocateReport,
  OpenSourceResult,
  SourceHealth,
} from "../domain/source";
import type { VersionChange, VersionCommit, VersionState } from "../domain/version";
import type { ProjectGraph } from "../services/GraphRepository";

/** 工作台与插件之间的消息接口。两端只交换 JSON，不传对象引用。 */

export type { ProjectGraph, ProjectExport };

/** 其他入口交给工作台处理的动作。工作台可能还没打开，所以由它加载后主动来取。 */
export type PendingAction =
  | { type: "focusNode"; projectId: string; nodeId: string }
  | { type: "linkPapers"; papers: PaperRef[] }
  | { type: "createEvidence"; drafts: EvidenceDraft[] }
  | { type: "openSettings" };

export interface SourceReport {
  papers: Record<string, SourceHealth>;
  evidence: Record<string, SourceHealth>;
}

export interface WorkbenchApi {
  initializeExample(): string | null;
  restoreExample(): string;
  /** 拖进工作台：阅读器的选区或标注。 */
  evidenceFromDrop(args: { annotations: unknown[] }): EvidenceDraft[];
  /** 拖进工作台：Zotero 条目（ID）或电脑上的 PDF（路径）。 */
  papersFromDrop(args: { itemIds: number[]; paths: string[] }): PaperRef[];
  listProjects(): Project[];
  getGraph(args: { projectId: string }): ProjectGraph | null;
  applyOps(args: {
    projectId: string;
    ops: Operation[];
    layout?: LayoutPosition[];
    reason?: string;
    layerId?: string;
  }): { batchId: number; ids: string[] };
  undo(args: { projectId: string }): { batchId: number | null };
  redo(args: { projectId: string }): { batchId: number | null };
  history(args: { projectId: string }): {
    entries: OpLogEntry[];
    canUndo: boolean;
    canRedo: boolean;
  };
  setLayout(args: {
    projectId: string;
    positions: LayoutPosition[];
    layerId?: string;
    reason?: string;
  }): { batchId: number | null; moved: number };
  setEdgeAnchor(args: {
    projectId: string;
    edgeKey: string;
    sourceSide: Side | null;
    targetSide: Side | null;
  }): null;
  exportToFile(args: { projectId: string }): { path: string | null };
  duplicateProject(args: { projectId: string; title: string }): { projectId: string };
  /** 按完整标题找一篇文献，找不到返回 null。 */
  findPaperByTitle(args: { title: string }): (PaperKey & { title: string }) | null;
  /** 彻底删除一个已删除的项目，不能撤销。返回一起删掉的证据条数。 */
  purgeProject(args: { projectId: string }): { evidence: number };
  /** settingsChanged：导入的文件带来了本机没有的自定义类型，工作台要重新读取设置。 */
  importFromFile(): {
    projectId: string;
    copied: boolean;
    settingsChanged?: boolean;
  } | null;
  selectedPapers(): PaperRef[];
  pickPapers(args: { multiple: boolean }): PaperRef[];
  paperRefs(args: { papers: PaperKey[] }): PaperRef[];
  locatePapers(args: { papers: PaperKey[]; library?: LibraryKey }): LocateReport;
  openSource(args: { locator: EvidenceLocator }): OpenSourceResult;
  /** 悬停预览要画的 PDF 页。只用本机已有的文件，没有时返回 null。 */
  previewSource(args: { locator: EvidenceLocator }): {
    url: string;
    pageIndex: number;
    rects: number[][];
    pageKnown: boolean;
  } | null;
  checkSources(args: { projectId: string }): SourceReport;
  libraryNames(args: { libraries: LibraryKey[] }): Record<string, string | null>;
  takePendingAction(): PendingAction | null;
  status(): { ready: boolean; error: string | null };
  listCommits(args: { projectId: string }): VersionCommit[];
  createCommit(args: {
    projectId: string;
    message: string;
    frozen: boolean;
  }): VersionCommit;
  versionDiff(args: { projectId: string; batchId: number }): VersionChange[];
  /** 恢复到这个版本会造成的变化。 */
  versionRestorePreview(args: { projectId: string; batchId: number }): VersionChange[];
  versionState(args: { projectId: string; batchId: number }): VersionState;
  restoreVersion(args: { projectId: string; batchId: number; reason: string }): {
    batchId: number;
  };
  exportHistoryToFile(args: { projectId: string }): { path: string | null };
  saveCsv(args: { defaultName: string; text: string }): { path: string | null };
  listDeletedProjects(): Project[];
  restoreProject(args: { projectId: string }): { batchId: number };
  /** 工作台的显示偏好。工作台是 chrome:// 页面，那里 localStorage 不可用，所以存到 Zotero 偏好设置。 */
  getUiState(args: { key: UiStateKey }): string | null;
  setUiState(args: { key: UiStateKey; value: string }): null;
  getAiStatus(): AiStatus;
  connectAi(): AiStatus;
  disconnectAi(): AiStatus;
  revealFolder(args: { folder: "ai" | "data" }): null;
  getDevInfo(): DevInfo;
  getAutomaticUpdates(): boolean;
  setAutomaticUpdates(args: { enabled: boolean }): boolean;
  checkPluginUpdate(): PluginUpdateCheck;
  installPluginUpdate(): PluginUpdateInstall;
  changeDatabaseLocation(args: { mode: "move" | "select" }): DevInfo | null;
  cancelDatabaseLocation(): DevInfo;
  /** Zotero 同步账号的名字，没有登录时为空。 */
  getDefaultUserName(): string;
  /** 各类型的节点数，包括已删除项目里的节点（它们还能恢复）。 */
  countNodesByType(): Record<string, number>;
  exportNodeTypesToFile(params?: { kind: "nodes" | "relations" }): { path: string | null };
  /** 用户取消时返回 null。 */
  importNodeTypesFromFile(params?: { kind: "nodes" | "relations" }): { added: number; replaced: number } | null;
  /** 选一个插件清单文件安装；用户取消时返回 null。 */
  exportPluginsToFile(): { path: string | null };
  installPluginFromFile(): { id: string; name: string; replaced: boolean } | null;
  /** 把已安装的外部插件存成文件，发给别人用。 */
  exportPluginToFile(params: { id: string }): { path: string | null };
}

export type UiStateKey = "panelSizes" | "lastProject" | "settings" | "directory" | "layerViews" | "viewMode" | "hostLocale";

export type PluginUpdateStatus = "available" | "current" | "no-release" | "no-asset";

export interface PluginUpdateCheck {
  currentVersion: string;
  latestVersion: string | null;
  status: PluginUpdateStatus;
  updateAvailable: boolean;
  releaseUrl: string;
  assetUrl: string | null;
  assetName: string | null;
  publishedAt: string | null;
  notes: string;
}

export interface PluginUpdateInstall {
  version: string;
  restartRequired: boolean;
}

export interface AiClientRecord {
  name: string;
  version: string;
  lastSeen: number;
}

export interface AiStatus {
  connected: boolean;
  url: string | null;
  folder: string;
  clients: AiClientRecord[];
}

export interface DevInfo {
  pluginVersion: string;
  zoteroVersion: string;
  port: number | null;
  dataDir: string;
  databasePath: string;
  pendingDatabase?: { mode: "move" | "select"; source: string; target: string } | null;
  databaseLocationError?: string;
  schemaVersion: number;
}

export type RpcMethod = keyof WorkbenchApi;
export type RpcArgs<M extends RpcMethod> = Parameters<WorkbenchApi[M]>[0];
export type RpcResult<M extends RpcMethod> = ReturnType<WorkbenchApi[M]>;

export const BRIDGE_CHANNEL = "researchgraph-bridge";

export interface RpcRequest {
  channel: typeof BRIDGE_CHANNEL;
  id: number;
  /** 每次工作台文档加载独立生成，关联重开前后的请求与回包。 */
  sessionId?: string;
  method: RpcMethod;
  args: unknown;
}

export type RpcResponse =
  | { channel: typeof BRIDGE_CHANNEL; id: number; sessionId?: string; ok: true; result: unknown }
  | {
      channel: typeof BRIDGE_CHANNEL;
      id: number;
      sessionId?: string;
      ok: false;
      code: string;
      detail: string;
    };

export type BridgeEvent = {
  channel: typeof BRIDGE_CHANNEL;
  event: "changed" | "sources" | "action";
};
