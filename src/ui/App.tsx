import {CanvasTools} from "./CanvasTools";
import { pasteNodePlan, type NodeClipboard } from "../domain/nodeClipboard";
import { combineLayers, removeNodesOps, targetLayerFor } from "../domain/combinedLayers";
import { visibleLayerIds } from "../domain/layerViews";
import { DEFAULT_DIRECTIONS, type DefaultDirection } from "../domain/settings";
import { NodeLayerPanel } from "./NodeLayerPanel";
import { LayerOverview } from "./LayerOverview";
import { DEFAULT_LAYER, defaultLayerId, isGloballyPierced, shareNodesOps, pierceOps, projectRoot, removeFromLayerOps, layersFor, layerPatch, projectLayer, setRootOps, unpierceOps } from "../domain/layers";
import { LayerControls, useLayerViews } from "./LayerControls";
import { sourceTypeEnabled } from "../domain/nodeTypes";
import { featureOn, features } from "../domain/features";
import { configureStructure, hierarchyRelation } from "../domain/structure";
import { isSourceNodeType } from "../domain/vocabulary";
import { reparentOps } from "../domain/hierarchy";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { anchorForConnection, connectionToOperation } from "../domain/connect";
import { creatableTypes, listedTypes, rootNodeType, typeColor, typeLabel } from "../domain/nodeTypes";
import {
  EMPTY_DIRECTORY,
  effectiveDirectory,
  parseDirectory,
  reparentDirectory,
  type DirectoryLayout,
} from "../domain/directory";
import { Directory } from "./Directory";
import { actionFor, shortcutOf, type ShortcutAction } from "../domain/shortcuts";
import { isSide, type EdgeAnchor, type Side } from "../domain/edgeRouting";
import { canvasEdges, papersForNode } from "../domain/graph";
import {
  analyzeLinearBranches,
  childPosition,
  compactLayout,
  linearLayout,
  treeLayout,
} from "../domain/layout";
import {
  paperKeyId,
  type GraphNode,
  type LayoutPosition,
  type LibraryKey,
  type OpLogEntry,
  type Operation,
  type PaperKey,
  type PaperRef,
  type Project,
} from "../domain/model";
import type { EvidenceDraft, EvidenceLocator, LocateReport } from "../domain/source";
import type { VersionCommit } from "../domain/version";
import type { NodeType, RelationType } from "../domain/vocabulary";
import type { PendingAction, ProjectGraph, SourceReport } from "../shared/api";
import { call, describeError, newId, onBridgeEvent } from "./api";
import { handleItemRegionKeyDown } from "./itemKeyboard";
import { Canvas, positionsFor, type CanvasMenuTarget, type TitleFollowUp } from "./Canvas";
import { ProjectNameInput } from "./ProjectNameInput";

/** 右键点到的东西：画布上的对象，或左侧项目区的一个项目、项目区空白处。 */
/**
 * 进入改标题：普通节点聚焦详情里的标题框；证据节点没有这个框，通知证据卡就地编辑。
 */
function focusTitleEditor(): void {
  const title = document.querySelector<HTMLInputElement>('[data-testid="node-title"]');
  if (title) {
    title.focus();
    title.setSelectionRange(title.value.length, title.value.length);
  } else {
    document.dispatchEvent(new CustomEvent(EDIT_TITLE_EVENT));
  }
}

type MenuTarget =
  | CanvasMenuTarget
  | { kind: "project"; projectId: string }
  | { kind: "projects" }
  | { kind: "trashed"; projectId: string }
  | { kind: "trash" }
  | { kind: "layout" };

// 设置、工具栏和右键菜单使用同一组选项，顺序和名称保持一致。
const LAYOUT_CHOICES = DEFAULT_DIRECTIONS;
type LayoutChoice = DefaultDirection;
type LayoutMode = DefaultDirection;
/**
 * 自动排版用的连线。手动层级时：目录里排的父子当作上下级，图上的层级关系连线不再决定上下级；
 * 按关系排层级时就是图上的连线本身。
 */
function hierarchyLinks(
  graph: ProjectGraph,
  /** 手动层级的父子表；或目录按关系排时的那种关系；null 时按图上的层级关系。 */
  manual: Record<string, string> | string | null,
): { source: string; target: string; relation: string }[] {
  const edges = canvasEdges(graph).map((e) => ({ source: e.source, target: e.target, relation: e.relation }));
  if (typeof manual === "string") {
    // 目录选了“按某种关系自动排”：画布排版也按这种关系分上下级，和左侧目录一致。
    return edges.map((e) => ({
      ...e,
      relation: e.relation === manual ? hierarchyRelation() : e.relation === hierarchyRelation() ? "" : e.relation,
    }));
  }
  if (!manual) return edges;
  const ids = new Set(graph.nodes.map((n) => n.id));
  return [
    ...edges.map((e) => (e.relation === hierarchyRelation() ? { ...e, relation: "" } : e)),
    ...Object.entries(manual)
      .filter(([child, parent]) => ids.has(child) && ids.has(parent))
      .map(([child, parent]) => ({ source: parent, target: child, relation: hierarchyRelation() })),
  ];
}

const DROP_STACK_GAP = 110;
/** 只认 Zotero 和系统拖来的内容，工作台内部的拖动（节点、图层）照旧。 */
const externalDrag = (transfer: DataTransfer) =>
  ["zotero/annotation", "zotero/item", "Files"].some((type) => Array.from(transfer.types).includes(type));

/** 不能撤销的操作前的确认框。 */
const confirmDialog = (message: string): boolean => window.confirm(message);
import { Caret, relationOptions, type LibraryNames } from "./common";
import { ContextMenu, type MenuFocus, type MenuItem } from "./ContextMenu";
import { EvidenceDialog, LinkPapersDialog, RelationDialog, type DialogResult } from "./Dialogs";
import { currentLanguage, t } from "./l10n";
import { panelStyleVars } from "./panelSizes";
import {
  Hint,
  SettingsProvider,
  settingsStyleVars,
  useWorkbenchSettings,
} from "./settings";
import { listedRelations, relationLabel } from "../domain/relationTypes";
import { SettingsDialog } from "./SettingsDialog";
import { LayoutIcon, RedoIcon, UndoIcon } from "./Icons";
import { Splitter, usePanelSizes } from "./Splitter";
import {
  EDIT_TITLE_EVENT,
  EdgePanel,
  HistoryPanel,
  LocateResult,
  NodePanel,
  BrokenSourcesPanel,
  evidenceTableCsv,
  type PanelActions,
} from "./Panels";

const EMPTY_SOURCES: SourceReport = { papers: {}, evidence: {} };

// 乐观更新和数据库快照的行顺序可以不同。只有布局内容变化才触发排版动画。
const layoutSignature = (graph: ProjectGraph | null): string =>
  graph
    ? JSON.stringify({
        layout: [...graph.layout]
          .sort((a, b) => a.nodeId.localeCompare(b.nodeId))
          .map(({ nodeId, x, y }) => [nodeId, x, y]),
        layerLayouts: [...(graph.layerLayouts ?? [])]
          .sort((a, b) => a.layerId.localeCompare(b.layerId) || a.nodeId.localeCompare(b.nodeId))
          .map(({ layerId, nodeId, x, y }) => [layerId, nodeId, x, y]),
      })
    : "";

function graphWithPositions(
  graph: ProjectGraph,
  positions: readonly LayoutPosition[],
  layerId: string,
): ProjectGraph {
  const moved = new Map(positions.map((position) => [position.nodeId, position]));
  return layerId !== DEFAULT_LAYER
    ? {
        ...graph,
        layerLayouts: [
          ...(graph.layerLayouts ?? []).filter(
            (position) => position.layerId !== layerId || !moved.has(position.nodeId),
          ),
          ...positions.map((position) => ({ ...position, layerId })),
        ],
      }
    : {
        ...graph,
        layout: [
          ...graph.layout.filter((position) => !moved.has(position.nodeId)),
          ...positions,
        ],
      };
}

/** 只是便利功能，存不了或读不到都不影响使用。 */
function rememberProject(id: string): void {
  void call("setUiState", { key: "lastProject", value: id }).catch(() => undefined);
}
const recallProject = (): Promise<string | null> =>
  call("getUiState", { key: "lastProject" }).catch(() => null);

type Dialog =
  | {
      type: "relation";
      source: GraphNode;
      sources?: GraphNode[];
      target: GraphNode;
      fromQuickConnect: boolean;
      sides: { start: Side | null; end: Side | null };
    }
  | { type: "link"; papers: PaperRef[]; nodeId: string | null; returnToMenu?: () => void }
  | { type: "evidence"; drafts: EvidenceDraft[]; nodeId?: string; dropAt?: { x: number; y: number } };

/** 开发热更新可能沿用旧的 Fluent 资源，缺少新词条时仍显示可读文案。 */
function viewModeText(key: string): string {
  const translated = t(key);
  if (translated !== key) return translated;
  const english = currentLanguage() === "en-US";
  const fallback: Record<string, [string, string]> = {
    "view-mode-edit": ["编辑", "Edit"],
    "view-mode-read": ["阅览", "Read"],
    "view-mode-edit-note": ["编辑模式：选中节点时不渐隐其他内容", "Edit mode: selecting a node does not fade other content"],
    "view-mode-read-note": ["阅览模式：选中节点时其他内容按距离渐隐", "Read mode: selecting a node fades other content by distance"],
    "view-mode-read-disabled": ["聚焦效果已在设置里关闭", "Focus effects are disabled in settings"],
  };
  return fallback[key]?.[english ? 1 : 0] ?? translated;
}

export function App(): ReactNode {
  const flushOverviewViewport = useRef<(() => void) | null>(null);
  const [viewMode, setViewMode] = useState<"edit" | "read">("read");
  const [quickConnectRequested, setQuickConnect] = useState(false);
  const canQuickConnect = viewMode === "edit";
  const quickConnect = canQuickConnect && quickConnectRequested;
  const modeChanged = useRef(false);
  useEffect(() => {
    let active = true;
    void call("getUiState", { key: "viewMode" }).then((value) => {
      // 启动读取较慢时，不覆盖用户已经选择的模式。
      if (active && !modeChanged.current) {
        setViewMode(value === "edit" ? "edit" : "read");
        if (value === "overlay") void call("setUiState", { key: "viewMode", value: "read" }).catch(() => undefined);
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const chooseViewMode = (mode: "edit" | "read") => {
    modeChanged.current = true;
    if (mode === "read") {
      setQuickConnect(false);
      setDialog(current => current?.type === "relation" && current.fromQuickConnect ? null : current);
    }
    setViewMode(mode);
    void call("setUiState", { key: "viewMode", value: mode }).catch(() => undefined);
  };

  const [startupError, setStartupError] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [graph, setGraph] = useState<ProjectGraph | null>(null);
  const [layoutAnimationSignal, setLayoutAnimationSignal] = useState(0);
  const layoutSignatureRef = useRef<string | null>(null);
  const layoutWrites = useRef<Promise<void>>(Promise.resolve());
  const [layoutStageNotice, setLayoutStageNotice] = useState<string | null>(null);
  const [layoutStageIds, setLayoutStageIds] = useState<ReadonlySet<string> | null>(null);
  const layoutStageTimers = useRef<number[]>([]);
  const settingsState = useWorkbenchSettings();
  // 排版和目录在纯函数里读层级关系，渲染前先同步设置。
  configureStructure(settingsState.settings);
  const layerViews=useLayerViews();
  const requestedLayer=graph ? layerViews.views.selected[graph.project.id] ?? DEFAULT_LAYER : DEFAULT_LAYER;
  const layersOn=featureOn(settingsState.settings,"layers");
  // 默认层已删除时使用现存图层，避免重开或关闭插件后引用不存在的层。
  const activeLayerId=layersOn && graph && layersFor(graph).layers.some(l=>l.id===requestedLayer) ? requestedLayer : graph ? defaultLayerId(graph) : DEFAULT_LAYER;
  // 关掉的功能对应的节点类型也不在画布出现（数据保留）。
  const offTypes=useMemo(
    () => graph
      ? [...new Set(graph.nodes.map(n=>n.type))]
          .filter(type=>!sourceTypeEnabled(settingsState.settings,type) || (settingsState.settings.canvas.hideSelectedNodes && settingsState.settings.canvas.hiddenNodeTypes.includes(type)))
      : [],
    [graph, settingsState.settings],
  );
  // 每次渲染都生成新对象的话，目录里的 useMemo 全部失效。
  const layerGraph=useMemo(()=>graph?projectLayer(graph,activeLayerId):null,[graph,activeLayerId]);


  const [sources, setSources] = useState<SourceReport>(EMPTY_SOURCES);
  const [history, setHistory] = useState<{
    entries: OpLogEntry[];
    canUndo: boolean;
    canRedo: boolean;
  }>({ entries: [], canUndo: false, canRedo: false });
  const [commits, setCommits] = useState<VersionCommit[]>([]);
  const [deletedProjects, setDeletedProjects] = useState<Project[]>([]);
  const [selectedNodes, setSelectedNodes] = useState<string[]>([]);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const [showBrokenSources, setShowBrokenSources] = useState(false);
  const [tab, setTab] = useState<"detail" | "history">("detail");
  const [view, setView] = useState<"canvas" | "overview">("canvas");
  /** Ctrl/Shift 多选的图层；两个及以上时多图层视图只看这些。 */
  const [pickedLayers, setPickedLayers] = useState<string[]>([]);
  useEffect(() => setPickedLayers([]), [projectId]);
  const hiddenLayers = useMemo(() => graph ? layerViews.views.hidden[graph.project.id] ?? [] : [], [graph?.project.id, layerViews.views.hidden]);
  const overviewMode = graph ? layerViews.views.modes[graph.project.id] ?? "space" : "space";
  const overviewLayers = useMemo(() => graph ? visibleLayerIds(layersFor(graph).layers.map(l=>l.id), pickedLayers.length ? pickedLayers : [activeLayerId], hiddenLayers) : [], [graph,pickedLayers,hiddenLayers,activeLayerId]);
  const combined=useMemo(()=>graph?combineLayers(graph,layersOn?overviewLayers:[activeLayerId],activeLayerId,offTypes):null,[graph,layersOn,overviewLayers,activeLayerId,offTypes]);
  const visibleGraph=combined?.graph??null;
  useEffect(() => {
    if (!visibleGraph || visibleGraph.project.id !== projectId) return;
    const nodeIds = new Set(visibleGraph.nodes.map((node) => node.id));
    // 文献反查等定位入口可以指向未显示的图层，先显示目标，再同步选择与详情。
    if (focusNodeId && !nodeIds.has(focusNodeId) && layersOn) {
      const target = graph?.nodes.find((node) => node.id === focusNodeId);
      const state = graph && layersFor(graph);
      const home = state?.layers.find((layer) =>
        layer.id === activeLayerId && layer.nodeIds.includes(focusNodeId)) ??
        state?.layers.find((layer) => layer.nodeIds.includes(focusNodeId));
      if (target && home && !offTypes.includes(target.type)) {
        layerViews.select(visibleGraph.project.id, home.id);
        setPickedLayers([]);
        return;
      }
    }
    const edgeIds = new Set(canvasEdges(visibleGraph)
      .filter((edge) => !settingsState.settings.canvas.hideSelectedRelations ||
        !settingsState.settings.canvas.hiddenRelations.includes(edge.relation))
      .map((edge) => edge.id));
    setSelectedNodes((previous) => previous.every((id) => nodeIds.has(id))
      ? previous
      : previous.filter((id) => nodeIds.has(id)));
    setSelectedEdge((previous) => previous && !edgeIds.has(previous) ? null : previous);
    setFocusNodeId((previous) => previous && !nodeIds.has(previous) ? null : previous);
  }, [visibleGraph, projectId, focusNodeId, layersOn, activeLayerId, offTypes,
    settingsState.settings.canvas.hideSelectedRelations, settingsState.settings.canvas.hiddenRelations]);
  useEffect(() => {
    for (const timer of layoutStageTimers.current) window.clearTimeout(timer);
    layoutStageTimers.current = [];
    setLayoutStageNotice(null);
    setLayoutStageIds(null);
    return () => {
      for (const timer of layoutStageTimers.current) window.clearTimeout(timer);
    };
  }, [projectId]);
  // 目录列哪些节点取决于图层区的选择：多选或点“全部”时是这些图层的合集，否则是当前图层。
  const directoryGraph=visibleGraph;
  const [fitSignal, setFitSignal] = useState(0);
  const panels = usePanelSizes();
  useEffect(()=>{setSelectedNodes([]);setSelectedEdge(null);setFocusNodeId(null);},[offTypes.join("|")]);
  // 二维画布显示的是全部可见图层，换主图层时画面不变：把正在用的视口带给新的主图层，
  // 之后切到平铺、总览时位置才对得上。从多图层视图选层时，视口由那边按屏幕位置给出。
  const layerTrail=useRef({view,layerId:activeLayerId,projectId});
  useEffect(()=>{
    const before=layerTrail.current;
    layerTrail.current={view,layerId:activeLayerId,projectId};
    if(!projectId||before.projectId!==projectId||before.layerId===activeLayerId)return;
    if(before.view!=="canvas"||view!=="canvas")return;
    const current=layerViews.views.viewports[`${projectId}:${before.layerId}`];
    if(current)layerViews.viewport(projectId,activeLayerId,current);
  },[view,activeLayerId,projectId]);
  const feats = features(settingsState.settings);
  const paperEnabled = feats.paper;
  // 功能关掉时，停在它的视图上要退回画布。
  useEffect(()=>{if(view==="overview"&&!feats.layers)setView("canvas");},[view,feats.layers]);
  const nodeTypes = useMemo(() => {
    const settings = settingsState.settings;
    return {
      label: (type: string) => typeLabel(settings, type, (builtin) => t(`node-type-${builtin}`)),
      color: (type: string) => typeColor(settings, type),
      creatable: creatableTypes(settings),
      listed: listedTypes(settings),
    };
  }, [settingsState.settings]);
  // 新建节点的默认类型：优先“想法”，被关掉就用第一个可建类型。
  const defaultType = nodeTypes.creatable.includes("Idea") ? "Idea" : nodeTypes.creatable[0];
  // App 自己提供设置，拿不到 useRelations 的上下文，直接按设置算名称。
  const relations = {
    label: (relation: RelationType) =>
      relationLabel(settingsState.settings, relation, (r) => t(`relation-${r}`)),
    removed: settingsState.settings.relations.removed,
    listed: listedRelations(settingsState.settings),
  };
  // 排版方式和“没有保存位置时的排版”是同一个设置：工具栏选了什么，新数据也按什么排。
  const layoutMode: LayoutMode = settingsState.settings.canvas.defaultDirection;
  const chooseLayout = (mode: LayoutMode) => {
    const settings = settingsState.settings;
    settingsState.update({
      ...settings,
      canvas: { ...settings.canvas, defaultDirection: mode },
    });
    setLastLayout(mode);
    autoLayout(mode);
  };
  /** 上一次用的排版（含“无视隐藏线”）：排版主按钮显示它，菜单顺序保持固定。 */
  const [lastLayout, setLastLayout] = useState<LayoutChoice>(layoutMode);
  // 设置页更改默认排版时，工具栏同步显示。
  useEffect(() => setLastLayout(layoutMode), [layoutMode]);
  const runLayout = chooseLayout;

  const flowProjection = useRef<((point: { x: number; y: number }) => { x: number; y: number }) | null>(null);
  const [nodeDropTarget, setNodeDropTarget] = useState<string | null>(null);
  const layerAtPoint = (x:number,y:number):string|null => {
    if (!feats.layers) return null;
    const element = document.elementsFromPoint(x,y).map(el=>el.closest<HTMLElement>("[data-layer-drop-id]")).find(Boolean);
    return element?.dataset.layerDropId ?? null;
  };
  const [showSettings, setShowSettings] = useState(false);
  const toggleQuickConnect = () => {
    if (!canQuickConnect) return;
    setView("canvas");
    setQuickConnect(value => !value);
  };
  const [showRelationFilter, setShowRelationFilter] = useState(false);
  const [showNodeFilter,setShowNodeFilter]=useState(false);
  const [dropTarget,setDropTarget]=useState<string|null>(null);
  useEffect(()=>{
    if(!showNodeFilter)return;
    const outside=(e:PointerEvent)=>{if(!(e.target as HTMLElement)?.closest?.('[data-testid="canvas-nodes-filter"]'))setShowNodeFilter(false);};
    window.addEventListener("pointerdown",outside);
    return ()=>window.removeEventListener("pointerdown",outside);
  },[showNodeFilter]);
  useEffect(()=>{
    if(!showRelationFilter)return;
    const outside=(event:PointerEvent)=>{if(!(event.target as HTMLElement)?.closest?.('[data-testid="canvas-relations-panel"], [data-testid="canvas-relations-menu"]'))setShowRelationFilter(false);};
    document.addEventListener("pointerdown",outside,true);
    return()=>document.removeEventListener("pointerdown",outside,true);
  },[showRelationFilter]);
  const [menu, setMenu] = useState<{ target: MenuTarget; x: number; y: number; focus?: MenuFocus } | null>(null);
  /** 正在左侧列表里改名的项目。 */
  const [renamingProject, setRenamingProject] = useState<string | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  /** 每个项目的目录整理（文件夹、分隔线、展开收起），存在本机偏好里。 */
  const [directoryLayouts, setDirectoryLayouts] = useState<Record<string, DirectoryLayout>>({});
  useEffect(() => {
    void call("getUiState", { key: "directory" })
      .then((text) => {
        const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
        setDirectoryLayouts(
          Object.fromEntries(Object.entries(parsed).map(([id, value]) => [id, parseDirectory(value)])),
        );
      })
      .catch(() => undefined);
  }, []);
  const saveDirectory = (projectId: string, layout: DirectoryLayout) => {
    setDirectoryLayouts((current) => {
      const next = { ...current, [projectId]: layout };
      void call("setUiState", { key: "directory", value: JSON.stringify(next) }).catch(() => undefined);
      return next;
    });
  };
  // 当前项目（当前图层）的目录层级。“层级”插件没开时是手动层级，和连线无关。
  const structureOn = featureOn(settingsState.settings, "structure");
  const directoryKey = graph
    ? activeLayerId === DEFAULT_LAYER
      ? graph.project.id
      : `${graph.project.id}:${activeLayerId}`
    : "";
  const directory = useMemo(
    () =>
      graph
        ? effectiveDirectory(
            directoryLayouts[directoryKey] ?? EMPTY_DIRECTORY,
            projectLayer(graph, activeLayerId).edges,
            structureOn,
          )
        : EMPTY_DIRECTORY,
    [graph, directoryKey, directoryLayouts, activeLayerId, structureOn],
  );
  /** 手动层级的父子连线，自动排版把它们当作上下级。 */
  const manualHierarchy = directory.mode === "independent" ? (directory.parents ?? {}) : null;
  const [newProjectTitle, setNewProjectTitle] = useState("");
  const [notice, setNotice] = useState<{
    text: string;
    kind: "info" | "error";
    autoDismiss?: boolean;
    undoProject?: string;
    redoProject?: string;
  } | null>(null);
  useEffect(() => {
    if (!notice?.autoDismiss) return;
    const timer = window.setTimeout(() => {
      setNotice((current) => current === notice ? null : current);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const showPaperNotice = useCallback((text: string) => {
    setNotice({ text, kind: "info", autoDismiss: true });
  }, []);
  const [report, setReport] = useState<LocateReport | null>(null);
  const [names, setNames] = useState<LibraryNames>({});
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const graphRef = useRef(graph);
  graphRef.current = visibleGraph;
  /** 下一次画布选中变化时不切到“详情”页（从证据页聚焦节点时用）。 */
  const keepTabOnSelect = useRef(false);

  const showError = useCallback((error: unknown) => {
    setNotice({ text: describeError(error), kind: "error" });
  }, []);

  const loadProjects = useCallback(async () => {
    const [list, deleted] = await Promise.all([
      call("listProjects"),
      call("listDeletedProjects"),
    ]);
    setProjects(list);
    setDeletedProjects(deleted);
    return list;
  }, []);

  const graphRequest = useRef(0);
  const loadGraph = useCallback(async (id: string) => {
    const request = ++graphRequest.current;
    // 位置先在画布显示。等已提交的移动落盘，再读取完整快照。
    const pendingWrites = layoutWrites.current;
    await pendingWrites;
    if (projectIdRef.current !== id || request !== graphRequest.current) return;
    const [next, nextHistory, nextCommits] = await Promise.all([
      call("getGraph", { projectId: id }),
      call("history", { projectId: id }),
      call("listCommits", { projectId: id }),
    ]);
    // 只应用当前项目最新一次读取，避免较慢的旧快照覆盖撤销、重做后的结果。
    if (projectIdRef.current !== id || request !== graphRequest.current) return;
    const nextSignature = layoutSignature(next);
    if (
      layoutSignatureRef.current !== null &&
      layoutSignatureRef.current !== nextSignature
    ) {
      setLayoutAnimationSignal((value) => value + 1);
    }
    layoutSignatureRef.current = nextSignature;
    setGraph(next);
    setHistory(nextHistory);
    setCommits(nextCommits);
  }, []);

  /** 全量校验来源：Notifier 不能作为唯一依据，文件删除和子条目都没有事件（P0-S7）。 */
  const loadSources = useCallback(async (id: string) => {
    const next = await call("checkSources", { projectId: id });
    if (projectIdRef.current === id) setSources(next);
  }, []);

  const switchProject = useCallback(
    (id: string | null) => {
      projectIdRef.current = id;
      setProjectId(id);
      setSelectedProjects(id ? [id] : []);
      setSelectedNodes([]);
      setSelectedEdge(null);
      setReport(null);
      setSources(EMPTY_SOURCES);
      setRenamingProject(null);
      if (id) {
        rememberProject(id);
      } else {
        layoutSignatureRef.current = null;
        setGraph(null);
      }
    },
    [],
  );

  /** 当前项目已不存在（撤销了创建、重做了删除）时切走，否则界面会一直显示“正在加载”。 */
  const leaveIfGone = useCallback(
    (list: readonly Project[], id: string): boolean => {
      if (list.some((project) => project.id === id)) return false;
      if (projectIdRef.current === id) switchProject(list[list.length - 1]?.id ?? null);
      return true;
    },
    [switchProject],
  );

  const refresh = useCallback(async () => {
    const list = await loadProjects();
    const id = projectIdRef.current;
    if (id && !leaveIfGone(list, id)) {
      await loadGraph(id);
      await loadSources(id);
    }
  }, [loadProjects, loadGraph, loadSources, leaveIfGone]);

  // 切换项目时加载。
  useEffect(() => {
    if (!projectId) return;
    layoutSignatureRef.current = null;
    setGraph(null);
    loadGraph(projectId).catch(showError);
    loadSources(projectId).catch(showError);
  }, [projectId, loadGraph, loadSources, showError]);

  const handleAction = useCallback(
    (action: PendingAction) => {
      switch (action.type) {
        case "focusNode":
          setTab("detail");
          setView("canvas");
          if (projectIdRef.current !== action.projectId) switchProject(action.projectId);
          setFocusNodeId(action.nodeId);
          setSelectedNodes([action.nodeId]);
          setSelectedEdge(null);
          break;
        case "linkPapers":
          setDialog({ type: "link", papers: action.papers, nodeId: null });
          break;
        case "createEvidence":
          setDialog({ type: "evidence", drafts: action.drafts });
          break;
        case "openSettings":
          setShowSettings(true);
          break;
      }
    },
    [switchProject],
  );

  const drainActions = useCallback(async () => {
    for (;;) {
      const action = await call("takePendingAction");
      if (!action) return;
      handleAction(action);
    }
  }, [handleAction]);

  useEffect(() => {
    void (async () => {
      const status = await call("status");
      if (!status.ready) {
        setStartupError(status.error ?? "");
        return;
      }
      await call("initializeExample");
      const list = await loadProjects();
      const last = await recallProject();
      const initial = list.find((p) => p.id === last) ?? list[list.length - 1];
      // 待处理动作可能指定了别的项目，先选默认项目，再让动作覆盖。
      if (initial) switchProject(initial.id);
      await drainActions();
    })().catch(showError);
  }, [loadProjects, switchProject, drainActions, showError]);

  useEffect(
    () =>
      onBridgeEvent((event) => {
        if (event === "action") drainActions().catch(showError);
        else if (event === "changed") {
          // 侧栏、导入等其他入口造成的修改。
          refresh().catch(showError);
        } else if (event === "sources") {
          const id = projectIdRef.current;
          if (id) loadSources(id).catch(showError);
        }
      }),
    [drainActions, refresh, loadSources, showError],
  );

  const applyOps = useCallback(
    async (ops: Operation[], layout?: LayoutPosition[]) => {
      const id = projectIdRef.current;
      if (!id || ops.length === 0) return null;
      try {
        await layoutWrites.current;
        // 画布上同时有多个图层：新建的连线和关联落在端点所在的图层，其余落在主图层。
        const layerId = graph && graph.project.id === id
          ? targetLayerFor(graph, ops, activeLayerId, overviewLayers)
          : activeLayerId;
        const result = await call("applyOps", { projectId: id, ops, layout, layerId });
        // 新内容所在的图层被隐藏或没被选中时把它显示出来，不然刚建的东西看不见。
        if (ops.some((op) => op.kind === "node.create") && !overviewLayers.includes(layerId)) {
          if (hiddenLayers.includes(layerId)) layerViews.toggle(id, layerId);
          if (pickedLayers.length && !pickedLayers.includes(layerId)) setPickedLayers([...pickedLayers, layerId]);
        }
        setNotice((current) => current?.autoDismiss ? current : null);
        await loadGraph(id);
        if (projectIdRef.current === id && ops.every((op) => op.kind === "paperLink.delete")) {
          showPaperNotice(t("notice-paper-links-removed", { count: ops.length }));
        }
        return result;
      } catch (error) {
        showError(error);
        return null;
      }
    },
    [loadGraph, showError, showPaperNotice, activeLayerId, graph, overviewLayers, hiddenLayers, pickedLayers],
  );
  /** 节点在画布上显示的是哪一层的副本。 */
  const ownerLayer = useCallback(
    (nodeId: string) => combined?.nodeLayers.get(nodeId) ?? activeLayerId,
    [combined, activeLayerId],
  );

  /** 不给名称时（右键“新建项目”）先用“未命名”，并直接进入改名，和资源管理器新建文件夹一样。 */
  const createProject = async (named?: string) => {
    const title = (named ?? newProjectTitle).trim() || t("project-untitled");
    const id = newId();
    const rootId = newId();
    // “根节点”插件开着且设了自动生成时，新项目在中间放一个根节点；默认新项目是空的。
    const withRoot =
      featureOn(settingsState.settings, "root") && settingsState.settings.rootAutoCreate;
    try {
      await call("applyOps", {
        projectId: id,
        ops: [
          { kind: "project.create", value: { id, title } },
          ...(withRoot
            ? [
                { kind: "node.create" as const, value: { id: rootId, projectId: id, type: rootNodeType(settingsState.settings), title } },
                {
                  kind: "project.update" as const,
                  id,
                  patch: {
                    layers: JSON.stringify({
                      version: 1,
                      rootId,
                      layers: [{ id: DEFAULT_LAYER, title: "", nodeIds: [rootId], edgeIds: [], paperLinkIds: [], evidenceLinkIds: [] }],
                    }),
                  },
                },
              ]
            : []),
        ],
        layout: withRoot ? [{ nodeId: rootId, x: 0, y: 0 }] : [],
      });
      if (named === undefined) setNewProjectTitle("");
      await loadProjects();
      switchProject(id);
      if (withRoot) {
        setFocusNodeId(rootId);
        setSelectedNodes([rootId]);
      }
      if (named !== undefined) setRenamingProject(id);
    } catch (error) {
      showError(error);
    }
  };

  /** 删除是软删除，提示里可以撤销，左侧“已删除的项目”里也能恢复，所以菜单里不再二次确认。 */
  /** 回收箱里的项目点一下或右键“恢复”即恢复。 */
  const restoreProject = async (id: string) => {
    try {
      await call("restoreProject", { projectId: id });
      switchProject(id);
    } catch (error) {
      showError(error);
    }
  };

  /** 永久删除（不能撤销）：单个或清空回收箱。调用前已确认。 */
  const purgeProjects = async (ids: string[]) => {
    let evidence = 0;
    try {
      for (const id of ids) evidence += (await call("purgeProject", { projectId: id })).evidence;
      await loadProjects();
      setNotice({ text: t("notice-trash-purged", { count: ids.length, evidence }), kind: "info" });
    } catch (error) {
      await loadProjects();
      showError(error);
    }
  };

  const deleteProject = async (deleted: string) => {
    const title = projects.find((p) => p.id === deleted)?.title ?? "";
    try {
      await call("applyOps", {
        projectId: deleted,
        ops: [{ kind: "project.delete", id: deleted }],
      });
      const list = await loadProjects();
      if (deleted === projectIdRef.current) switchProject(list[list.length - 1]?.id ?? null);
      setNotice({
        text: t("notice-project-deleted", { title }),
        kind: "info",
        undoProject: deleted,
      });
    } catch (error) {
      showError(error);
    }
  };

  /** 名称为空或没变时什么都不做；不合法的名称由写入入口拒绝并提示。 */
  const renameProject = async (id: string, title: string) => {
    setRenamingProject(null);
    const current = projects.find((p) => p.id === id);
    if (!current || title.trim() === current.title) return;
    try {
      await call("applyOps", {
        projectId: id,
        ops: [{ kind: "project.update", id, patch: { title: title.trim() } }],
      });
      await loadProjects();
      if (id === projectIdRef.current) await loadGraph(id);
    } catch (error) {
      showError(error);
    }
  };

  const duplicateProject = async (id: string) => {
    const source = projects.find((p) => p.id === id);
    if (!source) return;
    const title = t("project-copy-title", { title: source.title });
    try {
      const result = await call("duplicateProject", { projectId: id, title });
      await loadProjects();
      switchProject(result.projectId);
      setNotice({ text: t("notice-project-duplicated", { title }), kind: "info" });
    } catch (error) {
      showError(error);
    }
  };

  const undoProjectDelete = async (id: string) => {
    try {
      await call("undo", { projectId: id });
      await loadProjects();
      switchProject(id);
      setNotice(null);
    } catch (error) {
      showError(error);
    }
  };

  // 撤销和重做共用一个锁：按住快捷键、连续点击或重复消息只能执行一个事务。
  // 没有这个锁时，同一行会被两个 Zotero 数据库事务同时更新并触发死锁。
  const historyBusy = useRef(false);
  /** 上一事务还没读完历史时又按了撤销/重做：只保留最后一个，等当前事务结束再执行。 */
  const queuedHistory = useRef<"undo" | "redo" | null>(null);
  const undo = useCallback(async () => {
    const id = projectIdRef.current;
    if (!id) return;
    if (historyBusy.current) {
      queuedHistory.current = "undo";
      return;
    }
    historyBusy.current = true;
    try {
      await layoutWrites.current;
      await call("undo", { projectId: id });
      if (leaveIfGone(await loadProjects(), id)) {
        // 项目没了，工具栏也跟着消失，重做入口放在提示里。
        setNotice({ text: t("notice-project-undone"), kind: "info", redoProject: id });
        return;
      }
      await loadGraph(id);
    } catch (error) {
      showError(error);
    } finally {
      historyBusy.current = false;
      const next = queuedHistory.current;
      queuedHistory.current = null;
      if (next === "undo") void undo();
      else if (next === "redo") void redo();
    }
  }, [loadGraph, loadProjects, leaveIfGone, showError]);

  const redo = useCallback(async () => {
    const id = projectIdRef.current;
    if (!id) return;
    if (historyBusy.current) {
      queuedHistory.current = "redo";
      return;
    }
    historyBusy.current = true;
    try {
      await layoutWrites.current;
      await call("redo", { projectId: id });
      if (!leaveIfGone(await loadProjects(), id)) await loadGraph(id);
    } catch (error) {
      showError(error);
    } finally {
      historyBusy.current = false;
      const next = queuedHistory.current;
      queuedHistory.current = null;
      if (next === "undo") void undo();
      else if (next === "redo") void redo();
    }
  }, [loadGraph, loadProjects, leaveIfGone, showError]);

  const redoProjectCreate = async (id: string) => {
    try {
      await call("redo", { projectId: id });
      await loadProjects();
      switchProject(id);
      setNotice(null);
    } catch (error) {
      showError(error);
    }
  };

  /** 正在画布节点上就地改标题的节点：F2、右键“编辑”和新建节点都会进入。 */
  const [selectNewNodeTitle, setSelectNewNodeTitle] = useState(false);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [pendingNodeEdit, setPendingNodeEdit] = useState<{ projectId: string; nodeId: string } | null>(null);
  useEffect(() => setEditingNodeId(null), [projectId, activeLayerId]);
  useEffect(() => {
    if (!pendingNodeEdit) return;
    if (pendingNodeEdit.projectId !== projectId) {
      setPendingNodeEdit(null);
      return;
    }
    if (visibleGraph?.project.id !== pendingNodeEdit.projectId ||
        !visibleGraph.nodes.some((node) => node.id === pendingNodeEdit.nodeId)) return;
    // 读取可能被更新的请求取代，节点真正进入当前视图后再选择和编辑。
    setTab("detail");
    setFocusNodeId(pendingNodeEdit.nodeId);
    setSelectedNodes([pendingNodeEdit.nodeId]);
    setSelectedEdge(null);
    setSelectNewNodeTitle(true);
    setEditingNodeId(pendingNodeEdit.nodeId);
    setPendingNodeEdit(null);
  }, [pendingNodeEdit, projectId, visibleGraph]);

  const addNode = useCallback(
    async (
      type: NodeType,
      parentId: string | null,
      at?: { x: number; y: number },
      /** 没有父节点的同级节点：放在这个节点右边第一个空位。 */
      besideId?: string,
    ) => {
      const id = projectIdRef.current;
      if (!id || !graph) return;
      const nodeId = newId();
      const positions = positionsFor(visibleGraph!, settingsState.settings.canvas.defaultDirection);
      const taken = [...positions.values()];
      const beside = !parentId && besideId ? positions.get(besideId) : undefined;
      let besidePosition: { x: number; y: number } | undefined;
      if (beside) {
        for (let step = 1; step <= 200 && !besidePosition; step++) {
          const x = beside.x + 220 * step;
          if (!taken.some((p) => Math.abs(p.x - x) < 200 && Math.abs(p.y - beside.y) < 70))
            besidePosition = { x, y: beside.y };
        }
      }
      // 在空白处右键新建时放在点击的位置。
      const position =
        at ??
        besidePosition ??
        childPosition(parentId ? positions.get(parentId) : undefined, taken);
      const ops: Operation[] = [
        {
          kind: "node.create",
          value: { id: nodeId, projectId: id, type, title: nodeTypes.label(type) },
        },
      ];
      // 按关系排层级时，加子节点就连一条层级关系；手动层级时只记在目录里，不碰连线。
      if (parentId && !manualHierarchy) {
        ops.push({
          kind: "edge.create",
          value: { projectId: id, sourceId: parentId, targetId: nodeId, type: hierarchyRelation() },
        });
      }
      const result = await applyOps(ops, [{ nodeId, ...position }]);
      if (projectIdRef.current !== id) return;
      if (result && parentId && manualHierarchy) {
        try {
          saveDirectory(directoryKey, reparentDirectory(directory, nodeId, parentId));
        } catch {
          /* 成环时不挂。 */
        }
      }
      if (result) {
        setPendingNodeEdit({ projectId: id, nodeId });
      }
    },
    [graph, visibleGraph, applyOps, settingsState.settings.canvas.defaultDirection, nodeTypes, manualHierarchy, directory, directoryKey],
  );

  /** 新建同级节点：挂在同一个父节点下、沿用当前节点的类型；没有父节点时放在它旁边。 */
  const addSibling = useCallback(
    (node: GraphNode) => {
      if (!graph) return false;
      const type =
        !isSourceNodeType(node.type) && nodeTypes.creatable.includes(node.type)
          ? node.type
          : nodeTypes.creatable.includes("Idea")
            ? "Idea"
            : nodeTypes.creatable[0];
      if (!type) return false;
      const parentId = manualHierarchy
        ? (manualHierarchy[node.id] ?? null)
        : (graph.edges.find((e) => e.type === hierarchyRelation() && e.targetId === node.id)
            ?.sourceId ?? null);
      void addNode(type, parentId, undefined, node.id);
      return true;
    },
    [graph, nodeTypes, manualHierarchy, addNode],
  );

  /** 进入改标题：节点在画布上时就在节点上改，否则回到右侧详情里改。 */
  const startTitleEdit = useCallback(
    (nodeId: string) => {
      setSelectNewNodeTitle(false);
      if (view === "canvas" && visibleGraph?.nodes.some((n) => n.id === nodeId)) {
        setEditingNodeId(nodeId);
      } else {
        setTab("detail");
        setTimeout(focusTitleEditor, 0);
      }
    },
    [view, visibleGraph],
  );

  // 改完标题后图谱会重新读取；接着新建节点要用读取之后的状态，所以经 ref 取最新的函数。
  const followUpRef = useRef<(nodeId: string, then: TitleFollowUp) => void>(() => undefined);
  const onTitleEdited = useCallback(
    async (nodeId: string, title: string | null, then: TitleFollowUp) => {
      setEditingNodeId((current) => (current === nodeId ? null : current));
      const node = graph?.nodes.find((n) => n.id === nodeId);
      if (node && title !== null && title !== node.title) {
        await applyOps([{ kind: "node.update", id: nodeId, patch: { title } }]);
      }
      if (then) setTimeout(() => followUpRef.current(nodeId, then), 0);
    },
    [graph, applyOps],
  );

  const removeNodes = useCallback(
    async (ids: string[]) => {
      if(!graph)return;
      // 还在别的图层的节点只从显示它的那一层移除，其他图层不动。
      const paperCount = graph.nodes.filter((node) => node.type === "Paper" && ids.includes(node.id)).length;
      const result = await applyOps(removeNodesOps(graph, ids, ownerLayer));
      if (result && paperCount && projectIdRef.current === graph.project.id) {
        showPaperNotice(t("notice-papers-removed", { count: paperCount }));
      }
      setSelectedNodes([]);
    },
    [applyOps, graph, ownerLayer, showPaperNotice],
  );

  /** 删除一条或一束连线；一束一起删时只算一步，撤销一次全部回来。 */
  const removeEdges = useCallback(
    async (edgeIds: string[]) => {
      const ops = edgeIds.flatMap((edgeId) => {
        const [kind, id] = edgeId.split(":") as [string, string];
        const entity = kind === "edge" || kind === "paperLink" || kind === "evidenceLink" ? kind : null;
        return entity ? [{ kind: `${entity}.delete`, id } as Operation] : [];
      });
      if (!ops.length) return;
      await applyOps(ops);
      setSelectedEdge(null);
    },
    [applyOps],
  );
  const removeEdge = useCallback((edgeId: string) => removeEdges([edgeId]), [removeEdges]);

  const locate = useCallback(
    async (papers: PaperKey[], library?: LibraryKey) => {
      try {
        const result = await call("locatePapers", { papers, library });
        const libraries = [...new Set(result.otherLibrary.map((p) => p.library))];
        if (libraries.length > 0) setNames(await call("libraryNames", { libraries }));
        setReport(result);
        setTab("detail");
      } catch (error) {
        showError(error);
      }
    },
    [showError],
  );

  const openSource = useCallback(
    async (locator: EvidenceLocator) => {
      try {
        const result = await call("openSource", { locator });
        if (result.status === "broken") {
          setNotice({ text: t(`open-broken-${result.reason}`), kind: "error", autoDismiss: true });
        } else if (result.degraded) {
          setNotice({ text: t("open-degraded-annotation"), kind: "error" });
        }
      } catch (error) {
        showError(error);
      }
    },
    [showError],
  );

  const linkSelected = useCallback(
    async (nodeId: string | null) => {
      if (!paperEnabled) { setNotice({ text: t("error-type-disabled"), kind: "error" }); return; }
      try {
        const papers = await call("selectedPapers");
        if (papers.length === 0) {
          setNotice({ text: t("notice-no-papers-selected"), kind: "error" });
          return;
        }
        setDialog({ type: "link", papers, nodeId });
      } catch (error) {
        showError(error);
      }
    },
    [showError, paperEnabled],
  );

  /** 不离开工作台选文献：取消时什么也不做。 */
  const addPapers = useCallback(
    async (nodeId: string | null, returnToMenu?: () => void) => {
      if (!paperEnabled) { setNotice({ text: t("error-type-disabled"), kind: "error" }); return; }
      try {
        const selected = await call("selectedPapers");
        const papers = selected.length ? selected : await call("pickPapers", { multiple: true });
        if (papers.length > 0) setDialog({ type: "link", papers, nodeId, returnToMenu });
      } catch (error) {
        showError(error);
      }
    },
    [showError, paperEnabled],
  );

  const pickPaper = useCallback(async (): Promise<PaperKey | null> => {
    try {
      const [paper] = await call("pickPapers", { multiple: false });
      return paper ? { library: paper.library, itemKey: paper.itemKey } : null;
    } catch (error) {
      showError(error);
      return null;
    }
  }, [showError]);

  /** 连接面只是显示偏好，不进操作历史，所以保存后要自己刷新画布。 */
  const saveAnchor = useCallback(
    async (anchor: EdgeAnchor) => {
      const id = projectIdRef.current;
      if (!id) return;
      try {
        await call("setEdgeAnchor", { projectId: id, ...anchor });
        await loadGraph(id);
      } catch (error) {
        showError(error);
      }
    },
    [loadGraph, showError],
  );

  const actions = useMemo<PanelActions>(
    () => ({
      apply: (ops) => void applyOps(ops),
      locate: (papers, library) => void locate(papers, library),
      open: (locator) => void openSource(locator),
      linkSelected: (nodeId) => void linkSelected(nodeId),
      pickPaper,
      addChild: (nodeId, type) => void addNode(type, nodeId),
      remove: (ids) => void removeNodes(ids),
      setEdgeAnchor: (anchor) => void saveAnchor(anchor),
      focusNode: (nodeId) => { setView("canvas"); setFocusNodeId(nodeId); setSelectedNodes([nodeId]); setSelectedEdge(null); setTab("detail"); },
      focusEvidence: (evidenceId) => {
        const node = graphRef.current?.nodes.find((n) => n.evidenceId === evidenceId);
        if (!node) return;
        // 画布选中节点时会切到“详情”页；从证据页点过来的，留在证据页。
        keepTabOnSelect.current = true;
        // 节点本来就选中时不会触发选中变化，过一会儿自动复位，免得影响下一次点选。
        setTimeout(() => (keepTabOnSelect.current = false), 800);
        setView("canvas");
        setFocusNodeId(node.id);
        setSelectedNodes([node.id]);
        setSelectedEdge(null);
      },
    }),
    [applyOps, locate, openSource, linkSelected, pickPaper, addNode, removeNodes, saveAnchor],
  );

  /** 右键菜单的内容。和详情面板做的是同样的操作，走同样的写入入口。 */
  const menuItems = (target: MenuTarget): MenuItem[] => {
    const newProject: MenuItem = {
      id: "project-new",
      label: t("ctx-project-new"),
      onSelect: () => void createProject(t("project-untitled")),
    };
    const importItem: MenuItem = {
      id: "project-import",
      label: t("action-import"),
      onSelect: () => void importProject(),
    };
    if (target.kind === "projects") return [newProject, importItem];
    // 回收箱：右键单个项目恢复或永久删除；右键标题一键清空。永久删除不能撤销，先确认。
    if (target.kind === "trashed") {
      const id = target.projectId;
      const project = deletedProjects.find((p) => p.id === id);
      return [
        {
          id: "trash-restore",
          label: t("action-restore-project"),
          onSelect: () => void restoreProject(id),
        },
        {
          id: "trash-purge",
          label: t("ctx-trash-purge"),
          danger: true,
          separated: true,
          onSelect: () => {
            if (project && confirmDialog(t("confirm-trash-purge", { title: project.title })))
              void purgeProjects([id]);
          },
        },
      ];
    }
    if (target.kind === "trash") {
      return [
        {
          id: "trash-empty",
          label: t("ctx-trash-empty"),
          danger: true,
          disabled: deletedProjects.length === 0,
          onSelect: () => {
            if (confirmDialog(t("confirm-trash-empty", { count: deletedProjects.length })))
              void purgeProjects(deletedProjects.map((p) => p.id));
          },
        },
      ];
    }
    if (target.kind === "layout") {
      return LAYOUT_CHOICES.map((choice) => ({
        id: `layout-${choice}`,
        label: `${choice === lastLayout ? "✓ " : "   "}${t(`layout-mode-${choice}`)}`,
        onSelect: () => runLayout(choice),
      }));
    }
    if (target.kind === "project") {
      const id = target.projectId;
      return [
        {
          id: "project-open",
          label: t("ctx-project-open"),
          disabled: id === projectId,
          onSelect: () => switchProject(id),
        },
        { ...newProject, separated: true },
        { id: "project-rename", label: t("ctx-project-rename"), onSelect: () => setRenamingProject(id) },
        {
          id: "project-duplicate",
          label: t("ctx-project-duplicate"),
          onSelect: () => void duplicateProject(id),
        },
        {
          id: "project-export",
          label: t("ctx-project-export"),
          separated: true,
          onSelect: () => void exportProject(id),
        },
        importItem,
        {
          id: "project-delete",
          label: t("action-delete-project"),
          danger: true,
          separated: true,
          onSelect: () => void deleteProject(id),
        },
      ];
    }
    if (!graph) return [];
    const typeItems = (prefix: string, onPick: (type: NodeType) => void) =>
      nodeTypes.creatable.map((type) => ({
        id: `${prefix}-${type}`,
        label: nodeTypes.label(type),
        onSelect: () => onPick(type),
      }));

    if (target.kind === "pane") {
      return [
        {id:"paste-nodes", shortcut: "menuPaste", label:t("ctx-paste-nodes"),disabled:nodeClipboard.current?.projectId!==graph.project.id,onSelect:()=>void pasteNodes(target.position)},
        {
          id: "new-node", shortcut: "menuCreate", numberedChildren: true, creationPicker: true,
          label: t("ctx-new-node"),
          children: typeItems("new-node", (type) => void addNode(type, null, target.position)),
        },
        ...(paperEnabled ? [{ id: "add-papers", shortcut: "menuAddPapers" as const, label: t("action-add-papers"), onSelect: (returnToMenu?: () => void) => void addPapers(null, returnToMenu) }] : []),
        {
          id: "undo",
          label: t("action-undo"),
          disabled: !history.canUndo,
          separated: true,
          onSelect: () => void undo(),
        },
        { id: "redo", label: t("action-redo"), disabled: !history.canRedo, onSelect: () => void redo() },
        {
          id: "layout",
          label: t("ctx-layout"),
          separated: true,
          children: LAYOUT_CHOICES.map((choice) => ({
            id: `layout-${choice}`,
            label: t(`layout-mode-${choice}`),
            onSelect: () => runLayout(choice),
          })),
        },
        { id: "fit", label: t("ctx-fit"), onSelect: () => setFitSignal((value) => value + 1) },
      ];
    }

    const pierceItem = (ids: string[]): MenuItem => {
      const all = ids.every((id) => isGloballyPierced(graph, id));
      return {
        id: all ? "unpierce" : "pierce",
        label: t(all ? "layer-unpierce" : "layer-pierce"),
        separated: true,
        onSelect: () => void applyOps(all ? unpierceOps(graph, ids, ownerLayer(ids[0]!)) : pierceOps(graph, ids)),
      };
    };

    const targetedPierceItem = (ids: string[]): MenuItem => ({
      id: "pierce-target", shortcut: "menuPierce", label: t("layer-pierce-target"),
      children: layersFor(graph).layers.map(layer => ({
        id: `pierce-to-${layer.id}`, label: layer.title || t("layer-default"),
        disabled: ids.every(id => layer.nodeIds.includes(id)),
        onSelect: () => void applyOps(shareNodesOps(graph,ids,layer.id)),
      })),
    });

    if (target.kind === "selection") {
      const canChangeType = target.nodeIds.every(id => {const node=graph.nodes.find(n=>n.id===id);return node && !isSourceNodeType(node.type);});
      return [
        ...(canChangeType ? [{id:"change-type",numberedChildren:true,label:t("ctx-change-type"),children:nodeTypes.creatable.map(type=>({id:`change-type-${type}`,label:nodeTypes.label(type),onSelect:()=>void applyOps(target.nodeIds.map(id=>({kind:"node.update" as const,id,patch:{type}})))}))}] : []),
        {id:"copy-nodes", shortcut: "menuCopy", label:t("ctx-copy-nodes"),onSelect:()=>copyNodes(target.nodeIds)},
        {id:"cut-nodes", shortcut: "menuCut", label:t("ctx-cut-nodes"),onSelect:()=>copyNodes(target.nodeIds,"cut")},
        ...(feats.layers ? [pierceItem(target.nodeIds), targetedPierceItem(target.nodeIds)] : []),
        {
          id: "delete-selected", shortcut: "menuDelete",
          label: t("ctx-delete-selected", { count: target.nodeIds.length }),
          danger: true,
          onSelect: () => void removeNodes(target.nodeIds),
        },
      ];
    }

    if (target.kind === "node") {
      const node = graph.nodes.find((n) => n.id === target.nodeId);
      if (!node) return [];
      const isSource = isSourceNodeType(node.type);
      const edit: MenuItem = {
        id: "edit", shortcut: "menuRename",
        label: t("ctx-edit"),
        onSelect: () => startTitleEdit(node.id),
      };
      const remove: MenuItem = {
        id: "delete", shortcut: "menuDelete",
        label: t(layersFor(graph).layers.some(layer=>layer.id!==ownerLayer(node.id)&&layer.nodeIds.includes(node.id))?"layer-remove-node":"action-delete-node"),
        danger: true,
        separated: true,
        onSelect: () => void removeNodes([node.id]),
      };
      const pierceIds = selectedNodes.includes(node.id) ? [...selectedNodes] : [node.id];
      const pierce:MenuItem[] = [{id:"copy-nodes", shortcut: "menuCopy", label:t("ctx-copy-nodes"),onSelect:()=>copyNodes(pierceIds)},{id:"cut-nodes", shortcut: "menuCut", label:t("ctx-cut-nodes"),onSelect:()=>copyNodes(pierceIds,"cut")}, ...(feats.layers ? [pierceItem(pierceIds), targetedPierceItem(pierceIds)] : [])];
      if (isSource) {
        // 文献、证据节点双击打开原文；在 Zotero 里定位放到右键。
        const sourcePapers = papersForNode(graph, node.id);
        return [
          edit,
          ...pierce,
          ...(sourcePapers.length ? [{ id: "show-in-zotero", label: t("action-show-in-zotero"), onSelect: () => void locate(sourcePapers) }] : []),
          remove,
        ];
      }
      return [
        edit,
        ...pierce,
        {
          id: "add-child", shortcut: "menuCreate", numberedChildren: true, creationPicker: true,
          label: t("action-add-child"),
          children: typeItems("add-child", (type) => void addNode(type, node.id)),
        },
        ...(paperEnabled
          ? [
              { id: "add-papers", shortcut: "menuAddPapers" as const, label: t("action-add-papers"), onSelect: (returnToMenu?: () => void) => void addPapers(node.id, returnToMenu) },
              ...(papersForNode(graph, node.id).length
                ? [{ id: "locate-all", label: t("action-locate-all", { count: papersForNode(graph, node.id).length }), onSelect: () => void locate(papersForNode(graph, node.id)) }]
                : []),
            ]
          : []),
        {
          id: "change-type", numberedChildren: true,
          label: t("ctx-change-type"),
          separated: true,
          children: nodeTypes.creatable.filter((type) => featureOn(settingsState.settings,"shortcut-tools") || type !== node.type).map((type) => ({
            id: `change-type-${type}`,
            label: nodeTypes.label(type),
            onSelect: () =>
              type !== node.type && void applyOps([{ kind: "node.update", id: node.id, patch: { type } }]),
          })),
        },
        // “根节点”插件：把这个节点设为项目的根节点（再点一次取消）。可撤销。
        ...(feats.root
          ? [
              projectRoot(graph) === node.id
                ? { id: "unset-root", label: t("ctx-unset-root"), onSelect: () => void applyOps(setRootOps(graph, null)) }
                : { id: "set-root", label: t("ctx-set-root"), onSelect: () => void applyOps(setRootOps(graph, node.id)) },
            ]
          : []),
        remove,
      ];
    }

    // 连线
    const keys=[...new Set(target.bundle?.length?target.bundle:[target.edgeId])];
    const members=keys.map(key=>{
      const [kind,id]=key.split(":") as ["edge"|"paperLink"|"evidenceLink",string];
      const edge=kind==="edge"?graph.edges.find(e=>e.id===id):undefined;
      const current=edge?.type ?? (kind==="paperLink"?graph.paperLinks.find(e=>e.id===id)?.relation:graph.evidenceLinks.find(e=>e.id===id)?.relation);
      const anchor=graph.anchors.find(a=>a.edgeKey===key);
      const sides=target.bundleSides?.[key] ?? (key===target.edgeId?{sourceSide:target.sourceSide,targetSide:target.targetSide}:undefined);
      return {key,kind,id,edge,current,anchor,sides};
    }).filter(m=>m.current);
    const fixed=members.every(m=>m.anchor?.sourceSide||m.anchor?.targetSide);
    const relationOps=(relation:RelationType):Operation[]=>members.filter(m=>m.current!==relation).map(m=>m.kind==="edge"
      ? {kind:"edge.update",id:m.id,patch:{type:relation}}
      : m.kind==="paperLink"?{kind:"paperLink.update",id:m.id,patch:{relation}}
      : {kind:"evidenceLink.update",id:m.id,patch:{relation}});
    return [
      ...(keys.length>1?[{id:"bundle-count",label:t("ctx-bundle-count",{count:keys.length}),disabled:true}]:[]),
      {
        id:fixed?"free-line":"fix-line",
        label:t(fixed?"ctx-line-free":"ctx-line-fixed"),
        disabled:!fixed&&members.some(m=>!m.sides?.sourceSide||!m.sides?.targetSide),
        onSelect:()=>void (async()=>{
          try{
            for(const m of members)await call("setEdgeAnchor",{projectId:graph.project.id,edgeKey:m.key,sourceSide:fixed?null:m.sides!.sourceSide!,targetSide:fixed?null:m.sides!.targetSide!});
            await loadGraph(graph.project.id);
          }catch(error){showError(error);}
        })(),
      },
      ...(members.every(m=>m.edge)?[{
        id:"reverse-direction",label:t("ctx-reverse-direction"),
        onSelect:()=>void applyOps(members.map(m=>({kind:"edge.update" as const,id:m.id,patch:{sourceId:m.edge!.targetId,targetId:m.edge!.sourceId}}))),
      }]:[]),
      {
        id:"change-relation",numberedChildren:true,label:t("ctx-change-relation"),
        children:relationOptions(relations,members.some(m=>m.kind==="edge")?["cites"]:[])
          .filter(option=>featureOn(settingsState.settings,"shortcut-tools") || !members.every(m=>m.current===option.value))
          .map(option=>({id:`change-relation-${option.value}`,label:option.label,onSelect:()=>{const ops=relationOps(option.value);if(ops.length)void applyOps(ops);}})),
      },
      {
        id:"delete", shortcut: "menuDelete", label:keys.length>1?t("ctx-delete-bundle",{count:keys.length}):t("action-delete-relation"),
        danger:true,separated:true,onSelect:()=>void removeEdges(keys),
      },
    ];
  };

  const onCanvasConnect = useCallback(
    (
      sourceId: string,
      targetId: string,
      sourceSide: string | null | undefined,
      targetSide: string | null | undefined,
      fromQuickConnect = false,
    ) => {
      if (!graph || (fromQuickConnect && !quickConnect)) return;
      const source = graph.nodes.find((n) => n.id === sourceId);
      const target = graph.nodes.find((n) => n.id === targetId);
      if (source && target) {
        setDialog({
          type: "relation",
          source,
          sources: fromQuickConnect && selectedNodes.includes(sourceId)
            ? graph.nodes.filter(n=>selectedNodes.includes(n.id) && n.id!==targetId && visibleGraph?.nodes.some(v=>v.id===n.id))
            : [source],
          target,
          fromQuickConnect,
          sides: {
            start: isSide(sourceSide) ? sourceSide : null,
            end: isSide(targetSide) ? targetSide : null,
          },
        });
      }
    },
    [graph, quickConnect, selectedNodes, visibleGraph],
  );

  const submitRelation = async (
    source: GraphNode,
    target: GraphNode,
    sides: { start: Side | null; end: Side | null },
    relation: RelationType,
    rationale: string,
    sources: GraphNode[] = [source],
  ) => {
    setDialog(null);
    try {
      const ops = sources.filter(n=>n.id!==target.id).map(n=>connectionToOperation(n,target,relation,rationale));
      if(ops.length)await applyOps(ops);
    } catch (error) {
      showError(error);
    }
  };

  const onDialogDone = useCallback(
    async ({ projectId: id, selectNodeId, layerId, addedPapers }: DialogResult) => {
      await loadProjects();
      if (projectIdRef.current !== id) switchProject(id);
      else await loadGraph(id);
      await loadSources(id);
      if (addedPapers && projectIdRef.current === id) {
        showPaperNotice(t("notice-drop-papers-added", { count: addedPapers }));
      }
      if(layerId)layerViews.select(id,layerId);
      if (selectNodeId) {
        setFocusNodeId(selectNodeId);
        setSelectedNodes([selectNodeId]);
        setSelectedEdge(null);
        setTab("detail");
        setView("canvas");
      }
      setDialog((current) => {
        if (current?.type === "evidence" && current.drafts.length > 1) {
          return {
            ...current,
            drafts: current.drafts.slice(1),
            // 一次拖来多条时依次往下排，不叠在一起。
            ...(current.dropAt ? { dropAt: { x: current.dropAt.x, y: current.dropAt.y + DROP_STACK_GAP } } : {}),
          };
        }
        return null;
      });
    },
    [loadProjects, loadGraph, loadSources, showPaperNotice, switchProject],
  );

  /** 位置按节点实际显示的图层分组，各自写回自己的图层，不动别的图层的布局。 */
  const positionsByLayer = useCallback((positions: readonly LayoutPosition[]) => {
    const groups = new Map<string, LayoutPosition[]>();
    for (const position of positions) {
      const owner = ownerLayer(position.nodeId);
      const group = groups.get(owner) ?? [];
      group.push(position);
      groups.set(owner, group);
    }
    return groups;
  }, [ownerLayer]);
  const onLayout = useCallback(
    (positions: LayoutPosition[], reason = t("reason-move-nodes")) => {
      const id = projectIdRef.current;
      if (!id || positions.length === 0) return;
      const groups = positionsByLayer(positions);
      // 移动使正在读取的旧布局失效，避免它在保存完成前把节点拉回去。
      graphRequest.current++;
      setGraph((current) => {
        if (!current || current.project.id !== id) return current;
        let next = current;
        for (const [layer, points] of groups) next = graphWithPositions(next, points, layer);
        layoutSignatureRef.current = layoutSignature(next);
        return next;
      });
      // 连续拖动和多图层移动共用队列，撤销也等待这份队列完成。
      const saved = layoutWrites.current.then(async () => {
        for (const [layerId, points] of groups) {
          await call("setLayout", { projectId: id, positions: points, layerId, reason });
        }
      }).catch(showError);
      layoutWrites.current = saved;
      void saved.then(() => {
        if (layoutWrites.current === saved && projectIdRef.current === id) {
          void loadGraph(id).catch(showError);
        }
      });
    },
    [loadGraph, showError, positionsByLayer],
  );

  /** 自动（auto）选更紧凑的方向；工具栏的排版按钮用设置里的排版方式。 */
  const autoLayout = (direction: LayoutMode, visibleOnly = direction === "visible") => {
    if (!visibleGraph) return;
    const ids = visibleGraph.nodes.map((n) => n.id);
    // 默认（原来的排法）：没开“层级”插件按目录里的手动层级，开了按全部连线（含隐藏的层级线）。
    // “自动排版（无视隐藏线）”：只按画布上看得见的连线排，所有可见连线都当作上下级，按方向分层。
    const s = settingsState.settings;
    const visibleLinks = canvasEdges(visibleGraph).map((e) => ({
      source: e.source,
      target: e.target,
      relation: e.relation,
    }));
    const links = visibleOnly
      ? canvasEdges(visibleGraph)
          .filter(
            (e) =>
              !s.canvas.hideSelectedRelations || !s.canvas.hiddenRelations.includes(e.relation),
          )
          // 不标关系：可见的线一律按方向分层，不再让某一种关系单独决定上下级。
          .map((e) => ({ source: e.source, target: e.target }))
      : hierarchyLinks(
          visibleGraph,
          manualHierarchy ?? directory.relation ?? null,
        );
    const finalPositions =
      direction === "linear"
        ? linearLayout(visibleGraph.nodes, visibleLinks)
        : direction === "auto" || direction === "visible"
          ? compactLayout(ids, links)
          : treeLayout(ids, links, direction);
    const branch = direction === "linear"
      ? analyzeLinearBranches(visibleGraph.nodes, visibleLinks)
      : null;
    if (branch && branch.laneRoots.length >= 2) {
      for (const timer of layoutStageTimers.current) window.clearTimeout(timer);
      layoutStageTimers.current = [];
      const currentPositions = positionsFor(visibleGraph, s.canvas.defaultDirection);
      const final = new Map(finalPositions.map((position) => [position.nodeId, position]));
      const branchIds = new Set([branch.hub, ...branch.laneRoots]);
      const sideTypes = new Set(["Concept", "Warrant", "EvidenceRecord", "Paper"]);
      const mainIds = new Set(
        visibleGraph.nodes.filter((node) => !sideTypes.has(node.type)).map((node) => node.id),
      );
      const preview = (visible: ReadonlySet<string>, notice: string) => {
        const positions = visibleGraph.nodes.map((node) => {
          const finalPosition = final.get(node.id);
          const current = currentPositions.get(node.id);
          const point = visible.has(node.id)
            ? finalPosition ?? current ?? { x: 0, y: 0 }
            : current ?? finalPosition ?? { x: 0, y: 0 };
          return { nodeId: node.id, x: point.x, y: point.y };
        });
        setLayoutStageNotice(notice);
        setLayoutStageIds(visible);
        setLayoutAnimationSignal((value) => value + 1);
        setGraph((current) => {
          if (!current) return current;
          let next = current;
          for (const [layer, moved] of positionsByLayer(positions)) next = graphWithPositions(next, moved, layer);
          return next;
        });
        setFitSignal((value) => value + 1);
      };
      preview(branchIds, t("layout-stage-branches", { count: branch.laneRoots.length }));
      const later = (delay: number, action: () => void) => {
        layoutStageTimers.current.push(window.setTimeout(action, delay));
      };
      later(580, () => preview(mainIds, t("layout-stage-mainline")));
      later(1160, () => {
        setLayoutStageNotice(null);
        setLayoutStageIds(null);
        setLayoutAnimationSignal((value) => value + 1);
        onLayout(finalPositions, t("reason-auto-layout"));
        setFitSignal((value) => value + 1);
      });
      return;
    }
    onLayout(finalPositions, t("reason-auto-layout"));
    setFitSignal((value) => value + 1);
  };

  /** 双击节点：执行该类型的默认动作（PRD 5.1）。 */
  const onActivateNode = useCallback(
    (nodeId: string) => {
      if (!graph) return;
      const node = graph.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const evidence = node.evidenceId
        ? graph.evidence.find((e) => e.id === node.evidenceId)
        : null;
      if (evidence) {
        void openSource({
          paper: { library: evidence.library, itemKey: evidence.itemKey },
          attachmentKey: evidence.attachmentKey,
          annotationKey: evidence.annotationKey,
          pageIndex: evidence.pageIndex,
        });
        return;
      }
      // 文献节点双击直接打开 PDF，其他节点在 Zotero 里选中相关文献。
      if (node.paperLibrary && node.paperItemKey) {
        void openSource({ paper: { library: node.paperLibrary, itemKey: node.paperItemKey } });
        return;
      }
      const papers = papersForNode(graph, nodeId);
      if (papers.length > 0) void locate(papers);
    },
    [graph, openSource, locate],
  );

  const exportProject = async (projectId: string) => {
    try {
      const { path } = await call("exportToFile", { projectId });
      if (path) setNotice({ text: t("notice-exported", { path }), kind: "info" });
    } catch (error) {
      showError(error);
    }
  };

  const importProject = async () => {
    try {
      const result = await call("importFromFile");
      if (!result) return;
      if (result.settingsChanged) await settingsState.reload();
      await loadProjects();
      switchProject(result.projectId);
      setNotice({
        text: t(result.copied ? "notice-imported-copy" : "notice-imported"),
        kind: "info",
      });
    } catch (error) {
      showError(error);
    }
  };

  const nodeClipboard = useRef<NodeClipboard|null>(null);
  const forcedCopy = useRef<string[]|null>(null);
  const clipboardRef = useRef<(event:ClipboardEvent)=>void>(()=>undefined);
  const canvasPointer = useRef<{x:number;y:number}|null>(null);
  const pasteBusy = useRef(false);
  const consumedCuts = useRef(new Set<string>());
  useEffect(()=>{canvasPointer.current=null;},[projectId,activeLayerId]);
  const makeClipboard = (ids:string[],mode:"copy"|"cut"):NodeClipboard|null => {
    if(!graph || !ids.length)return null;
    const sourceLayerId = ownerLayer(ids[0]!);
    const source = projectLayer(graph,sourceLayerId);
    const positions = positionsFor(source,settingsState.settings.canvas.defaultDirection);
    const nodeIds = ids.filter(id=>source.nodes.some(n=>n.id===id));
    if(!nodeIds.length)return null;
    return {projectId:graph.project.id,sourceLayerId,nodeIds,mode,token:newId(),positions:nodeIds.map(nodeId=>({nodeId,...(positions.get(nodeId)??{x:0,y:0})}))};
  };
  const copyNodes = (ids:string[],mode:"copy"|"cut"="copy") => {
    nodeClipboard.current=makeClipboard(ids,mode);
    forcedCopy.current=ids;
    document.execCommand(mode);
    forcedCopy.current=null;
  };
  const pasteNodes = async (position?:{x:number;y:number}) => {
    const clip=nodeClipboard.current;
    if(!graph || clip?.projectId!==graph.project.id || pasteBusy.current)return;
    const rect=document.querySelector('[data-keyboard-region="canvas"]')?.getBoundingClientRect();
    const screen=canvasPointer.current ?? (rect?{x:rect.left+rect.width/2,y:rect.top+rect.height/2}:null);
    const at=position ?? (screen?flowProjection.current?.(screen):null);
    if(!at)return;
    pasteBusy.current=true;
    try {
      const plan=pasteNodePlan(graph,clip,activeLayerId,at);
      await call("applyOps",{projectId:graph.project.id,ops:plan.ops,layout:plan.layout,layerId:activeLayerId});
      if(clip.mode==="cut") {
        consumedCuts.current.add(clip.token);
        if(nodeClipboard.current?.token===clip.token)nodeClipboard.current={...clip,mode:"copy",sourceLayerId:activeLayerId,positions:plan.layout};
      }
      await loadGraph(graph.project.id);
      setSelectedNodes(plan.nodeIds);setSelectedEdge(null);
    } catch(error) { showError(error); }
    finally {pasteBusy.current=false;}
  };
  clipboardRef.current=event=>{
    const target=event.target as HTMLElement|null;
    if(!forcedCopy.current && (target?.closest?.("input,textarea,select,[contenteditable=true]") || dialog || showSettings || menu))return;
    if(event.type==="copy" || event.type==="cut"){
      const clip=makeClipboard(forcedCopy.current??selectedNodes,event.type==="cut"?"cut":"copy");
      if(!clip)return;
      event.clipboardData?.setData("application/x-researchgraph-nodes",JSON.stringify(clip));
      event.clipboardData?.setData("text/plain",clip.nodeIds.map(id=>graph?.nodes.find(n=>n.id===id)?.title??"").join("\n"));
      nodeClipboard.current=clip;event.preventDefault();
    }else{
      const raw=event.clipboardData?.getData("application/x-researchgraph-nodes");
      if(!raw)return;
      try {
        const clip=JSON.parse(raw);
        if(clip.projectId!==graph?.project.id || !Array.isArray(clip.nodeIds) || !clip.nodeIds.every((id:unknown)=>typeof id==="string"))return;
        if(typeof clip.sourceLayerId!=="string" || !Array.isArray(clip.positions) || !clip.positions.every((p:any)=>p && typeof p.nodeId==="string" && Number.isFinite(p.x) && Number.isFinite(p.y)))return;
        // Only a locally pending cut can remove source membership. Repeated paste becomes a copy.
        clip.mode=clip.mode==="cut" && clip.token===nodeClipboard.current?.token && !consumedCuts.current.has(clip.token)?"cut":"copy";
        if(consumedCuts.current.has(clip.token) && nodeClipboard.current?.token===clip.token)clip.sourceLayerId=nodeClipboard.current!.sourceLayerId;
        nodeClipboard.current=clip;event.preventDefault();void pasteNodes();
      }catch{/* Other applications own non-node clipboard content. */}
    }
  };
  useEffect(()=>{
    const handler=(event:ClipboardEvent)=>clipboardRef.current(event);
    for(const name of ["copy","cut","paste"])document.addEventListener(name,handler as EventListener);
    return()=>{for(const name of ["copy","cut","paste"])document.removeEventListener(name,handler as EventListener);};
  },[]);

  // 快捷键只在焦点不在输入框、没有弹窗和菜单时生效，不抢文字编辑。按键可以在设置里改。
  const shortcutRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  shortcutRef.current = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (
      event.defaultPrevented || event.isComposing ||
      target?.closest?.("input, textarea, select, [contenteditable=true], [role=menu]") ||
      dialog || showSettings || menu
    ) return;
    const keyboardRegion =
      target?.closest?.<HTMLElement>("[data-keyboard-region]")?.dataset.keyboardRegion;
    if (event.key === "Escape" && nodeClipboard.current?.mode === "cut") {
      consumedCuts.current.add(nodeClipboard.current.token);
      nodeClipboard.current = {...nodeClipboard.current,mode:"copy"};
    }
    // 按住快捷键时不要连续触发撤销、删除或排版；用户松手再按一次即可继续。
    if (event.repeat) return;
    if (event.key === "Tab" && view === "canvas" && viewMode === "read") return;
    const action = actionFor(settingsState.settings.shortcuts, event);
    if (!action) return;
    const single =
      selectedNodes.length === 1 ? graph?.nodes.find((n) => n.id === selectedNodes[0]) : undefined;
    const isSource = (node?: GraphNode) => isSourceNodeType(node?.type);
    const run: Record<ShortcutAction, () => boolean> = {
      undo: () => (void undo(), true),
      redo: () => (void redo(), true),
      delete: () => {
        if (keyboardRegion !== "canvas" && keyboardRegion !== "directory") return false;
        if (selectedNodes.length > 0) void removeNodes(selectedNodes);
        else if (selectedEdge) void removeEdge(selectedEdge);
        else return false;
        return true;
      },
      newNode: () => (graph && defaultType ? (void addNode(defaultType, null), true) : false),
      addChild: () => (single && defaultType && !isSource(single) ? (void addNode(defaultType, single.id), true) : false),
      addSibling: () => (single ? addSibling(single) : false),
      editTitle: () => {
        if (keyboardRegion === "projects" || keyboardRegion === "layers" || keyboardRegion === "directory") return false;
        if (!single) return false;
        startTitleEdit(single.id);
        return true;
      },
      search: () => {
        const search = document.querySelector<HTMLInputElement>('[data-testid="node-search"]');
        search?.focus();
        return !!search;
      },
      fitView: () => (graph ? (setFitSignal((value) => value + 1), true) : false),
      layoutAuto: () => (graph ? (chooseLayout("auto"), true) : false),
      layoutVertical: () => (graph ? (chooseLayout("vertical"), true) : false),
      layoutHorizontal: () => (graph ? (chooseLayout("horizontal"), true) : false),
      openSettings: () => (setShowSettings(true), true),
    };
    if (run[action]()) event.preventDefault();
  };
  followUpRef.current = (nodeId, then) => {
    const node = graph?.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    if (then === "sibling") addSibling(node);
    else if (defaultType && !isSourceNodeType(node.type)) void addNode(defaultType, node.id);
  };
  /**
   * 标题编辑框里按“新建子节点 / 同级节点”的快捷键：先保存标题，再建下一个节点继续打字。
   * 只认 Tab、带 Enter 或带 Ctrl/Alt 的组合，普通字符键留给打字。
   */
  const titleFollowUp = useCallback(
    (event: { nativeEvent: KeyboardEvent }): TitleFollowUp => {
      const combo = shortcutOf(event.nativeEvent);
      if (!combo || !(combo === "Tab" || /Enter$/.test(combo) || /^(Ctrl|Alt)\+/.test(combo)))
        return null;
      if (combo === "Enter") return null;
      const action = actionFor(settingsState.settings.shortcuts, event.nativeEvent);
      return action === "addChild" ? "child" : action === "addSibling" ? "sibling" : null;
    },
    [settingsState.settings.shortcuts],
  );
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => shortcutRef.current(event);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const onSelectionChange = useCallback((nodes: string[], edge: string | null, fromProject?: string) => {
    if (fromProject && fromProject !== projectIdRef.current) return;
    const ids = new Set(nodes);
    setSelectedNodes((previous) => previous.length === nodes.length &&
      previous.every((id) => ids.has(id)) ? previous : nodes);
    setSelectedEdge(edge);
    if ((nodes.length > 0 || edge) && !keepTabOnSelect.current) setTab("detail");
    keepTabOnSelect.current = false;
    setReport(null);
  }, []);

  const clearFocus = useCallback(() => setFocusNodeId(null), []);

  if (startupError !== null) {
    return (
      <div className="rg-fatal" data-testid="startup-error">
        <h1>{t("error-database")}</h1>
        <p>{startupError}</p>
      </div>
    );
  }

  /** 从阅读器或文献列表拖进工作台：落在节点上就关联，落在空白处就在落点生成节点。 */
  const onExternalDrop = async (event: React.DragEvent) => {
    setDropTarget(null);
    const transfer = event.dataTransfer;
    if (!externalDrag(transfer)) return;
    event.preventDefault();
    if (!graph || !visibleGraph) return;
    const element = event.target as HTMLElement;
    const row = element.closest<HTMLElement>('[data-testid^="directory-node-"]');
    const dropped = element.closest<HTMLElement>(".react-flow__node")?.dataset.id
      ?? row?.dataset.testid?.slice("directory-node-".length);
    const target = dropped && visibleGraph.nodes.some((n) => n.id === dropped && !isSourceNodeType(n.type)) ? dropped : null;
    // 落在目录空白处没有画布坐标，放到不和别的节点重叠的位置。
    const inCanvas = element.closest(".react-flow") && flowProjection.current;
    const positions = positionsFor(visibleGraph, settingsState.settings.canvas.defaultDirection);
    const at = inCanvas
      ? flowProjection.current!({ x: event.clientX, y: event.clientY })
      : childPosition(undefined, [...positions.values()]);
    try {
      const annotation = transfer.getData("zotero/annotation");
      if (annotation) {
        if (!feats.evidence) throw new Error(t("error-type-disabled"));
        const drafts = await call("evidenceFromDrop", { annotations: JSON.parse(annotation) });
        if (!drafts.length) throw new Error(t("notice-evidence-failed"));
        setDialog({ type: "evidence", drafts, ...(target ? { nodeId: target } : { dropAt: at }) });
        return;
      }
      if (!feats.paper) throw new Error(t("error-type-disabled"));
      const itemIds = transfer.getData("zotero/item").split(",").map(Number).filter(Boolean);
      const paths = Array.from(transfer.files)
        .map((file) => (file as File & { mozFullPath?: string }).mozFullPath ?? "")
        .filter(Boolean);
      const papers = await call("papersFromDrop", { itemIds, paths });
      if (!papers.length) throw new Error(t("notice-no-papers-selected"));
      if (target) {
        setDialog({ type: "link", papers, nodeId: target });
        return;
      }
      const paperNodes = new Map<string, GraphNode>(graph.nodes.flatMap((node) =>
        node.paperLibrary && node.paperItemKey
          ? [[`${node.paperLibrary}/${node.paperItemKey}`, node] as const]
          : [],
      ));
      const visibleIds = new Set(visibleGraph.nodes.map((node) => node.id));
      const droppedPapers = [...new Map(papers.map((paper) => [paperKeyId(paper), paper])).values()]
        .map((paper) => {
          const existing = paperNodes.get(paperKeyId(paper));
          return { paper, nodeId: existing?.id ?? newId(), create: !existing };
        });
      const added = droppedPapers.filter((item) => item.create || !visibleIds.has(item.nodeId));
      if (added.length) {
        // 复用其他图层的文献节点，归属和落点与新文献一起提交，撤销也一起恢复。
        const state = layersFor(graph);
        const layer = state.layers.find((item) => item.id === activeLayerId)!;
        layer.nodeIds = [...new Set([...layer.nodeIds, ...added.map((item) => item.nodeId)])];
        const ops: Operation[] = [layerPatch(graph.project.id, state)];
        for (const { paper, nodeId, create } of added) {
          if (create) ops.push({
            kind: "node.create",
            value: { id: nodeId, projectId: graph.project.id, type: "Paper", title: paper.snapshot.title || paper.itemKey, paperLibrary: paper.library, paperItemKey: paper.itemKey },
          });
        }
        const result = await applyOps(ops, added.map((item, i) => ({
          nodeId: item.nodeId, x: at.x, y: at.y + i * DROP_STACK_GAP,
        })));
        if (!result) return;
        if (!overviewLayers.includes(activeLayerId)) {
          layerViews.show(graph.project.id, [activeLayerId]);
          setPickedLayers([...new Set([...overviewLayers, activeLayerId])]);
        }
        showPaperNotice(t("notice-drop-papers-added", { count: added.length }));
      } else {
        showPaperNotice(t("notice-drop-papers-exist", { count: droppedPapers.length }));
        setFocusNodeId(droppedPapers[0]?.nodeId ?? null);
      }
      setSelectedNodes(droppedPapers.map((item) => item.nodeId));
      setSelectedEdge(null);
    } catch (error) {
      showError(error);
    }
  };

  const selectedNode =
    selectedNodes.length === 1 ? visibleGraph?.nodes.find((n) => n.id === selectedNodes[0]) : undefined;

  const brokenCount = graph
    ? Object.values(sources.evidence)
        .concat(Object.values(sources.papers))
        .filter((health) => health.status !== "ok").length
    : 0;
  const renameShortcuts = dialog || showSettings || menu ? undefined : settingsState.settings.shortcuts;

  return (
    <SettingsProvider value={settingsState}>
    <div
      className={`rg-app${settingsState.settings.dev.gpuOptimization ? " rg-gpu-optimized" : ""}`}
      data-node-color={settingsState.settings.canvas.nodeColorStyle}
      style={{ ...panelStyleVars(panels.sizes), ...settingsStyleVars(settingsState.settings) }}
      onDragOver={(event) => {
        if (!externalDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        const el=event.target as HTMLElement;
        const id=el.closest<HTMLElement>(".react-flow__node")?.dataset.id ?? el.closest<HTMLElement>('[data-testid^="directory-node-"]')?.dataset.testid?.slice("directory-node-".length);
        setDropTarget(id && visibleGraph?.nodes.some(n=>n.id===id && !isSourceNodeType(n.type)) ? id : null);
      }}
      onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setDropTarget(null);}}
      onDrop={(event) => void onExternalDrop(event)}
    >
      {dropTarget && <style>{`.react-flow__node[data-id="${CSS.escape(dropTarget)}"],[data-testid="directory-node-${CSS.escape(dropTarget)}"] {outline:3px solid var(--rg-accent);outline-offset:5px;border-radius:6px;}`}</style>}
      <aside className="rg-left">
        {/* 上面的内容放进可滚动的一块，设置按钮固定在底部，窗口再小也看得到。 */}
        <div className="rg-left-body" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflowY: "auto" }}>
        <div
          className="rg-left-projects"
          data-testid="projects-section"
          data-keyboard-region="projects"
          tabIndex={0}
          onKeyDown={(event) =>
            handleItemRegionKeyDown(event, {
              selectAll: () => setSelectedProjects(projects.map((project) => project.id)),
              clear: () =>
                setSelectedProjects(projectId ? [projectId] : []),
              rename: renameShortcuts ? {
                bindings: renameShortcuts,
                run: (id) => {
                  if (!projects.some((project) => project.id === id)) return false;
                  setRenamingProject(id);
                  return true;
                },
              } : undefined,
            })
          }
          onContextMenu={(event) => {
            // 点在项目区的空白处：新建和导入。项目自己的菜单已在按钮上处理；输入框保留系统菜单（粘贴）。
            if (event.isDefaultPrevented()) return;
            if ((event.target as HTMLElement).closest("input, textarea")) return;
            event.preventDefault();
            setMenu({ target: { kind: "projects" }, x: event.clientX, y: event.clientY });
          }}
        >
        <h2>{t("section-projects")}</h2>
        <ul
          className="rg-list"
          data-testid="project-list"
          role="listbox"
          aria-multiselectable="true"
        >
          {projects.map((project) => (
            <li key={project.id}>
              {renamingProject === project.id ? (
                <ProjectNameInput
                  value={project.title}
                  restoreItemFocus
                  onDone={(title) =>
                    title === null ? setRenamingProject(null) : void renameProject(project.id, title)
                  }
                />
              ) : (
                <button
                  type="button"
                  className={project.id === projectId ? "is-active" : ""}
                  data-testid={`project-${project.id}`}
                  data-keyboard-item
                  data-keyboard-id={project.id}
                  role="option"
                  aria-selected={selectedProjects.includes(project.id)}
                  onClick={() => switchProject(project.id)}
                  onFocus={() => setSelectedProjects([project.id])}
                  onDoubleClick={() => setRenamingProject(project.id)}
                  style={
                    selectedProjects.includes(project.id) && project.id !== projectId
                      ? { outline: "1px solid var(--rg-border)" }
                      : undefined
                  }
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setMenu({
                      target: { kind: "project", projectId: project.id },
                      x: event.clientX,
                      y: event.clientY,
                    });
                  }}
                >
                  {project.title}
                </button>
              )}
            </li>
          ))}
        </ul>
        {/* 平时新建、导入都在右键菜单里；一个项目都没有时才显示新建框，方便第一次上手。 */}
        {projects.length === 0 && (
          <>
            <form
              className="rg-new-project"
              onSubmit={(event) => {
                event.preventDefault();
                void createProject();
              }}
            >
              <input
                type="text"
                value={newProjectTitle}
                placeholder={t("placeholder-project-title")}
                data-testid="new-project-title"
                onChange={(event) => setNewProjectTitle(event.target.value)}
              />
              <button type="submit" data-testid="new-project-submit">
                {t("action-new-project")}
              </button>
            </form>
            <button type="button" data-testid="import-project" onClick={() => void importProject()}>
              {t("action-import")}
            </button>
          </>
        )}
        {projects.length > 0 && <Hint className="rg-muted rg-project-hint">{t("hint-projects-menu")}</Hint>}
        {deletedProjects.length > 0 && (
          <details className="rg-deleted-projects" data-testid="deleted-projects">
            <summary
              data-testid="trash-summary"
              className={menu?.target.kind === "trash" ? "is-menu" : ""}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenu({ target: { kind: "trash" }, x: event.clientX, y: event.clientY });
              }}
            >
              {t("section-trash", { count: deletedProjects.length })}
            </summary>
            <ul className="rg-list">
              {deletedProjects.map((project) => (
                <li key={project.id}>
                  <button
                    type="button"
                    data-testid={`restore-project-${project.id}`}
                    title={t("hint-trash-item")}
                    className={
                      menu?.target.kind === "trashed" && menu.target.projectId === project.id
                        ? "is-menu"
                        : ""
                    }
                    onClick={() => void restoreProject(project.id)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      setMenu({
                        target: { kind: "trashed", projectId: project.id },
                        x: event.clientX,
                        y: event.clientY,
                      });
                    }}
                  >
                    {project.title}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        </div>

        {graph && (
          <>
            <Splitter
              panel="projects"
              direction="row"
              side="before"
              label={t("section-projects")}
              onResize={panels.resize}
              onReset={panels.reset}
            />
            <LayerControls hidden={layersFor(graph).layers.map(layer=>layer.id).filter(id=>!overviewLayers.includes(id))}
              renameShortcuts={renameShortcuts}
              onToggleVisibility={id=>{if(!overviewLayers.includes(id)){layerViews.show(graph.project.id,[id]);setPickedLayers([...new Set([...overviewLayers,id])]);}else{layerViews.toggle(graph.project.id,id);setPickedLayers(overviewLayers);}}}
              nodeDropTarget={nodeDropTarget} graph={graph} layerId={activeLayerId} multi={view==="overview"||pickedLayers.length>0} layersOn={feats.layers}
              picked={pickedLayers}
              onPick={ids=>{layerViews.show(graph.project.id,ids);setPickedLayers(ids);}}
              onSelect={id=>{setPickedLayers([]);layerViews.select(graph.project.id,id);setView("canvas");}}
              onFocusNode={id=>{setView("canvas");setTimeout(()=>{setSelectedNodes([id]);setFocusNodeId(id);setTab("detail");},0);}}
              onApply={ops=>applyOps(ops)} onError={showError} />
            <Directory
              layersOn={feats.layers}
              graph={directoryGraph!}
              multiLayer={overviewLayers.length>1}
              visibleIds={visibleGraph!.nodes.map(node=>node.id)}
              selectedNodes={selectedNodes}
              renameShortcuts={renameShortcuts}
              renameScope={directoryKey}
              onRenameNode={(nodeId, title) => void onTitleEdited(nodeId, title, null)}
              layout={directory}
              byRelationAllowed={structureOn}
              onLayout={(next) => saveDirectory(directoryKey, next)}
              onReparent={async (nodeId, parentId, relation) => {
                try {
                  const scope=projectLayer(graph,activeLayerId);
                  const ops = reparentOps(scope.nodes, scope.edges, nodeId, parentId, relation);
                  return ops.length === 0 || Boolean(await applyOps(ops));
                } catch (error) { showError(error); return false; }
              }}
              types={nodeTypes}
              relations={relations}
              onOpen={(nodeId) => {
                setView("canvas");
                // 同时看多个图层时，节点可能不在当前图层：先切过去。
                if (!layerGraph!.nodes.some((n) => n.id === nodeId)) {
                  const home = layersFor(graph).layers.find((l) => l.nodeIds.includes(nodeId));
                  if (home) layerViews.select(graph.project.id, home.id);
                }
                setFocusNodeId(nodeId);
                setSelectedNodes([nodeId]);
                setSelectedEdge(null);
                setTab("detail");
              }}
              onSelectNodes={(nodeIds) => {
                setSelectedNodes(nodeIds);
                setSelectedEdge(null);
                if (nodeIds.length > 0) setTab("detail");
              }}
              nodeMenu={(nodeId) => {
                const ids = selectedNodes.includes(nodeId) ? [...selectedNodes] : [nodeId];
                if (ids.length === 1) setFocusNodeId(nodeId);
                setSelectedNodes(ids);
                setSelectedEdge(null);
                setTab("detail");
                return menuItems(ids.length > 1 ? {kind:"selection",nodeIds:ids} : { kind: "node", nodeId });
              }}
            />
          </>
        )}
        </div>
        <div className="rg-left-footer" style={{ flex: "none", borderTop: "1px solid var(--rg-border)" }}>
          <button type="button" data-testid="open-settings" onClick={() => setShowSettings(true)}>
            {t("action-settings")}
          </button>
        </div>
      </aside>
      <Splitter
        panel="left"
        direction="col"
        side="before"
        label={t("section-projects")}
        onResize={panels.resize}
        onReset={panels.reset}
      />

      <main className="rg-center">
        {graph ? (
          <>
            <div className="rg-toolbar">
              {/* 只显示当前项目；改名、导出、删除都在左侧项目区的右键菜单里。 */}
              <div className="rg-project-title" data-testid="project-title" title={graph.project.title}>
                {graph.project.title}
              </div>
              {/* 新建节点、添加文献都在右键和拖动里；工具栏只留撤销、重做和排版。 */}
              <button type="button" className="rg-icon-button" data-testid="undo" title={t("action-undo")} aria-label={t("action-undo")} disabled={!history.canUndo} onClick={() => void undo()}>
                <UndoIcon />
              </button>
              <button type="button" className="rg-icon-button" data-testid="redo" title={t("action-redo")} aria-label={t("action-redo")} disabled={!history.canRedo} onClick={() => void redo()}>
                <RedoIcon />
              </button>
              {/* 排版按钮：左边按当前方式排，右边小箭头选方式。 */}
              <span className="rg-split" style={{ display: "inline-flex" }}>
                <button
                  type="button"
                  className="rg-icon-button"
                  data-testid="auto-layout"
                  title={t(`layout-mode-${lastLayout}`)}
                  aria-label={t(`layout-mode-${lastLayout}`)}
                  style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
                  onClick={() => runLayout(lastLayout)}
                >
                  <LayoutIcon />
                </button>
                <button
                  type="button"
                  data-testid="layout-mode"
                  aria-haspopup="menu"
                  title={t("layout-mode-choose")}
                  style={{
                    borderTopLeftRadius: 0,
                    borderBottomLeftRadius: 0,
                    borderLeftWidth: 0,
                    paddingInline: 6,
                  }}
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    setMenu({ target: { kind: "layout" }, x: rect.left, y: rect.bottom + 2 });
                  }}
                >
                  <Caret open />
                </button>
              </span>
            </div>
            <Splitter
              panel="toolbar"
              direction="row"
              side="before"
              label={t("label-project-title")}
              onResize={panels.resize}
              onReset={panels.reset}
            />
            {brokenCount > 0 && (
              <div className="rg-banner" data-testid="broken-banner">
                {t("banner-broken", { count: brokenCount })}
                <button type="button" data-testid="show-broken-sources" onClick={() => {setShowBrokenSources(true);setTab("detail");panels.reset("right");}}>{t("repair-list-open")}</button>
              </div>
            )}
            {notice && (
              <div className={`rg-banner rg-banner-${notice.kind}`} data-testid="notice">
                <span>{notice.text}</span>
                {notice.undoProject && (
                  <button type="button" onClick={() => void undoProjectDelete(notice.undoProject!)}>
                    {t("action-undo")}
                  </button>
                )}
                {notice.redoProject && (
                  <button type="button" data-testid="notice-redo" onClick={() => void redoProjectCreate(notice.redoProject!)}>
                    {t("action-redo")}
                  </button>
                )}
                <button type="button" className="rg-ghost" onClick={() => setNotice(null)}>
                  {t("action-close")}
                </button>
              </div>
            )}
            <div className="rg-stage" style={{ position: "relative" }}>
              {layoutStageNotice && (
                <div className="rg-layout-stage" role="status" data-testid="layout-stage">
                  {layoutStageNotice}
                </div>
              )}
              {(
                <div data-testid="view-mode-toggle" role="group" aria-label={`${viewModeText("view-mode-edit")} / ${viewModeText("view-mode-read")}`}
                  style={{ position: "absolute", top: 8, right: 8, zIndex: 6, display: "flex", gap: 0, padding: 2, border: "1px solid var(--rg-border)", borderRadius: 6, background: "var(--rg-surface)" }}>
                  <button type="button" data-testid="quick-connect-toggle" aria-label={t("quick-connect")}
                    aria-pressed={quickConnect} disabled={!canQuickConnect}
                    title={t(canQuickConnect ? "quick-connect" : "quick-connect-edit-only")}
                    onClick={toggleQuickConnect}
                    style={{ display: "flex", alignItems: "center", padding: "2px 6px", border: 0, borderRadius: 4,
                      background: quickConnect ? "var(--rg-accent)" : "transparent", color: quickConnect ? "white" : "var(--rg-muted)" }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                      <circle cx="5" cy="19" r="3"/><circle cx="19" cy="5" r="3"/><path d="M7 17L17 7M11 7h6v6"/>
                    </svg>
                  </button>
                  {/* 编辑和阅览共用磁吸，状态记在设置里。 */}
                  <button type="button" data-testid="canvas-snap-toggle" aria-pressed={settingsState.settings.canvas.snapToGrid}
                    aria-label={t("canvas-snap-grid")}
                    title={t(settingsState.settings.canvas.snapToGrid ? "canvas-snap-grid-on" : "canvas-snap-grid-off")}
                    onClick={() => settingsState.update({ ...settingsState.settings, canvas: { ...settingsState.settings.canvas, snapToGrid: !settingsState.settings.canvas.snapToGrid } })}
                    style={{ display: "flex", alignItems: "center", marginRight: 4, padding: "2px 6px", background: settingsState.settings.canvas.snapToGrid ? "var(--rg-accent)" : "transparent", color: settingsState.settings.canvas.snapToGrid ? "white" : "var(--rg-muted)", border: "none", borderRadius: 4 }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 3v9a7 7 0 0 0 14 0V3h-5v9a2 2 0 0 1-4 0V3H5Z"/><path d="M5 8h5M14 8h5"/>
                    </svg>
                  </button>
                  {(["edit", "read"] as const).map((mode) => (
                    <button key={mode} type="button" data-testid={`view-mode-${mode}`} aria-pressed={view === "canvas" && (mode === "read" ? viewMode !== "edit" : viewMode === "edit")}
                      title={viewModeText(mode === "read" ? "view-mode-read-note" : "view-mode-edit-note")}
                      onClick={() => { flushOverviewViewport.current?.(); setView("canvas"); chooseViewMode(mode); }}
                      style={{ background: view === "canvas" && (mode === "read" ? viewMode !== "edit" : viewMode === "edit") ? "var(--rg-accent)" : "transparent", color: view === "canvas" && (mode === "read" ? viewMode !== "edit" : viewMode === "edit") ? "white" : "var(--rg-muted)", border: "none", borderRadius: 4 }}>
                      {viewModeText(`view-mode-${mode}`)}
                    </button>
                  ))}
                  {feats.layers && (["flat", "space"] as const).map(mode => (
                    <button key={mode} type="button" data-testid={`view-mode-${mode}`} aria-pressed={view === "overview" && overviewMode === mode}
                      title={t(mode === "flat" ? "layers-flat-note" : "layers-overview-note")}
                      onClick={() => { flushOverviewViewport.current?.(); layerViews.mode(graph.project.id, mode); setView("overview"); }}
                      style={{ background: view === "overview" && overviewMode === mode ? "var(--rg-accent)" : "transparent", color: view === "overview" && overviewMode === mode ? "white" : "var(--rg-muted)", border: "none", borderRadius: 4 }}>
                      {t(`layers-${mode}`)}
                    </button>
                  ))}
                  <div data-testid="canvas-nodes-filter" className="rg-filter-split">
                    <button aria-label={t("canvas-nodes-choose")} aria-pressed={settingsState.settings.canvas.hideSelectedNodes} onClick={()=>settingsState.update({...settingsState.settings,canvas:{...settingsState.settings.canvas,hideSelectedNodes:!settingsState.settings.canvas.hideSelectedNodes}})}>▣</button>
                    <button className="rg-filter-arrow" aria-label={t("canvas-nodes-choose")} aria-expanded={showNodeFilter} onClick={()=>setShowNodeFilter(!showNodeFilter)}><svg width="7" height="4" viewBox="0 0 7 4" aria-hidden="true"><path d="M0 0h7L3.5 4Z" fill="currentColor"/></svg></button>
                    {showNodeFilter && <div className="rg-filter-panel"><div>{t("canvas-nodes-choose")}</div>{listedTypes(settingsState.settings).map(type=><label key={type}><input type="checkbox" checked={settingsState.settings.canvas.hiddenNodeTypes.includes(type)} onChange={e=>settingsState.update({...settingsState.settings,canvas:{...settingsState.settings.canvas,hideSelectedNodes:true,hiddenNodeTypes:e.target.checked?[...settingsState.settings.canvas.hiddenNodeTypes,type]:settingsState.settings.canvas.hiddenNodeTypes.filter(v=>v!==type)}})}/>{typeLabel(settingsState.settings,type,b=>t(`node-type-${b}`))}</label>)}</div>}
                  </div>
                  <div className="rg-filter-split">
                  <button type="button" data-testid="canvas-hierarchy-toggle"
                    aria-pressed={settingsState.settings.canvas.hideSelectedRelations}
                    title={t(settingsState.settings.canvas.hideSelectedRelations ? "canvas-lines-show" : "canvas-lines-hide")}
                    aria-label={t(settingsState.settings.canvas.hideSelectedRelations ? "canvas-lines-show" : "canvas-lines-hide")}
                    onClick={() => settingsState.update({...settingsState.settings, canvas: {...settingsState.settings.canvas, hideSelectedRelations: !settingsState.settings.canvas.hideSelectedRelations}})}
                    style={{display:"flex",alignItems:"center",padding:"2px 6px",background:settingsState.settings.canvas.hideSelectedRelations?"var(--rg-accent)":"transparent",color:settingsState.settings.canvas.hideSelectedRelations?"white":"var(--rg-muted)",border:"none",borderRadius:4}}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                      <circle cx="5" cy="5" r="3"/><circle cx="19" cy="19" r="3"/><path d="M7 7l10 10" strokeDasharray={settingsState.settings.canvas.hideSelectedRelations?"2 3":undefined}/>
                    </svg>
                  </button>
                  <button type="button" className="rg-filter-arrow" data-testid="canvas-relations-menu" aria-expanded={showRelationFilter}
                    aria-label={t("canvas-lines-choose")} title={t("canvas-lines-choose")}
                    onClick={() => setShowRelationFilter(!showRelationFilter)}
                    style={{padding:"2px 4px",border:"none",borderLeft:"1px solid var(--rg-border)",background:"transparent",color:"var(--rg-muted)"}}><svg width="7" height="4" viewBox="0 0 7 4" aria-hidden="true"><path d="M0 0h7L3.5 4Z" fill="currentColor"/></svg></button>
                  {showRelationFilter && <div data-testid="canvas-relations-panel" role="dialog" aria-label={t("canvas-lines-choose")}
                    onKeyDown={event => {if(event.key === "Escape") {setShowRelationFilter(false); event.stopPropagation();}}}
                    style={{position:"absolute",right:0,top:"100%",marginTop:4,padding:10,minWidth:160,maxHeight:320,overflowY:"auto",background:"var(--rg-surface)",border:"1px solid var(--rg-border)",borderRadius:6,boxShadow:"0 4px 16px #0003"}}>
                    <div style={{marginBottom:8}}>{t("canvas-lines-choose")}</div>
                    {listedRelations(settingsState.settings).map(relation => <label key={relation} style={{display:"flex",gap:8,padding:"4px 0"}}>
                      <input type="checkbox" data-testid={`canvas-hide-${relation}`} checked={settingsState.settings.canvas.hiddenRelations.includes(relation)}
                        onChange={event => settingsState.update({...settingsState.settings,canvas:{...settingsState.settings.canvas,hideSelectedRelations:true,hiddenRelations:event.target.checked?[...settingsState.settings.canvas.hiddenRelations,relation]:settingsState.settings.canvas.hiddenRelations.filter(r=>r!==relation)}})}/>
                      {relationLabel(settingsState.settings,relation,r=>t(`relation-${r}`))}
                    </label>)}
                  </div>}
                  </div>
                </div>
              )}
              {view === "overview" ? <LayerOverview graph={graph} activeLayerId={activeLayerId} layerIds={overviewLayers} hiddenTypes={offTypes} mode={overviewMode}
                viewport={layerViews.views.viewports[`${graph.project.id}:${activeLayerId}`]}
                onViewport={viewport=>layerViews.viewport(graph.project.id,activeLayerId,viewport)}
                fitSignal={fitSignal}
                // 选主图层：同一个事件里记下这一层按屏幕位置换算的视口，留在当前视图，可见图层不变。
                onSelectLayer={(layerId,viewport)=>{layerViews.viewport(graph.project.id,layerId,viewport);layerViews.select(graph.project.id,layerId);}}
                selectedNodes={selectedNodes} selectedEdge={selectedEdge} onSelectionChange={onSelectionChange} flushViewportRef={flushOverviewViewport}
                onContextMenu={(target,x,y)=>{if(target.kind==="node")onSelectionChange(selectedNodes.includes(target.nodeId)?selectedNodes:[target.nodeId],null);else if(target.kind==="edge")onSelectionChange([],target.edgeId);setMenu({target,x,y});}}
                onOpen={(layerId,nodeId)=>{flushOverviewViewport.current?.();layerViews.select(graph.project.id,layerId);setView("canvas");if(nodeId){setSelectedNodes([nodeId]);setSelectedEdge(null);setTab("detail");}}}/> : (
                <CanvasTools key={`${graph.project.id}:${activeLayerId}`} quick={quickConnect} slots={settingsState.settings.canvas.gestureSlots}
                  onConnect={(a,b)=>onCanvasConnect(a,b,null,null,true)} onToggle={canQuickConnect ? toggleQuickConnect : undefined} onCancel={()=>setQuickConnect(false)}
                  onCreate={point=>{if(defaultType)void addNode(defaultType,null,flowProjection.current?.(point));}}>
                <Canvas
                  quickConnect={quickConnect}
                  projection={flowProjection}
                  onPointerPosition={point=>{canvasPointer.current=point;}}
                  onLayerDrag={(x,y)=>setNodeDropTarget(layerAtPoint(x,y))}
                  onLayerDrop={(ids,x,y)=>{
                    const target=layerAtPoint(x,y);setNodeDropTarget(null);
                    if(target==="__all") {
                      if(!ids.every(id=>isGloballyPierced(graph,id)))void applyOps(pierceOps(graph,ids));
                      return true;
                    }
                    if(!target || !layersFor(graph).layers.some(l=>l.id===target))return false;
                    if(!ids.every(id=>layersFor(graph).layers.find(l=>l.id===target)!.nodeIds.includes(id))) void applyOps(shareNodesOps(graph,ids,target));
                    return true;
                  }}
                  focusFade={viewMode !== "edit"}
                  nudgeEnabled={viewMode === "edit"}
                  graph={visibleGraph!}
                  viewport={layerViews.views.viewports?.[`${graph.project.id}:${activeLayerId}`]}
                  onViewport={viewport=>layerViews.viewport(graph.project.id,activeLayerId,viewport)}
                  sources={sources}
                  selectedNodes={selectedNodes}
                  selectedEdge={selectedEdge}
                  focusNodeId={focusNodeId}
                  onFocused={clearFocus}
                  onSelectionChange={onSelectionChange}
                  onConnect={onCanvasConnect}
                  onLayout={onLayout}
                  fitSignal={fitSignal}
                  onContextMenu={(target, x, y) => setMenu({ target, x, y })}
                  onActivateNode={onActivateNode}
                  editingNodeId={editingNodeId}
                  selectTitleOnEdit={selectNewNodeTitle}
                  onTitleEdited={(nodeId, title, then) => void onTitleEdited(nodeId, title, then)}
                  titleFollowUp={titleFollowUp}
                  layoutAnimationSignal={layoutAnimationSignal}
                  layoutStageIds={layoutStageIds}
                  gpuOptimization={settingsState.settings.dev.gpuOptimization}
                />
                </CanvasTools>
              )}
            </div>
          </>
        ) : (
          <div className="rg-empty-stage" data-testid="empty-stage">
            {notice && (
              <div className={`rg-banner rg-banner-${notice.kind}`}>
                <span>{notice.text}</span>
                {notice.undoProject && (
                  <button type="button" onClick={() => void undoProjectDelete(notice.undoProject!)}>
                    {t("action-undo")}
                  </button>
                )}
                {notice.redoProject && (
                  <button type="button" data-testid="notice-redo" onClick={() => void redoProjectCreate(notice.redoProject!)}>
                    {t("action-redo")}
                  </button>
                )}
              </div>
            )}
            <p>{projectId ? t("loading") : t("empty-no-project")}</p>
          </div>
        )}
      </main>
      <Splitter
        panel="right"
        direction="col"
        side="after"
        label={t("tab-detail")}
        onResize={panels.resize}
        onReset={panels.reset}
      />

      <aside className="rg-right">
        <div className="rg-tabs" role="tablist">
          {(["detail", "history"] as const).map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              className={tab === name ? "is-active" : ""}
              data-testid={`tab-${name}`}
              onClick={() => setTab(name)}
            >
              {t(`tab-${name}`)}
            </button>
          ))}
        </div>
        {graph && tab === "detail" && (
          <>
            {brokenCount > 0 && (showBrokenSources || (!selectedNode && !selectedEdge && selectedNodes.length === 0)) && <>
              {showBrokenSources && <button type="button" onClick={()=>setShowBrokenSources(false)}>{t("action-close")}</button>}
              <BrokenSourcesPanel graph={graph} sources={sources} actions={actions}/>
            </>}
            {selectedNode ? (
              <>
              {feats.layers && <NodeLayerPanel key={`layers-${selectedNode.id}`} graph={graph} nodeId={selectedNode.id} activeLayerId={activeLayerId}
                onOpen={layerId=>{
                  layerViews.select(graph.project.id,layerId);setPickedLayers([]);setView("canvas");
                  setTimeout(()=>{setSelectedNodes([selectedNode.id]);setSelectedEdge(null);setFocusNodeId(selectedNode.id);setTab("detail");},0);
                }}
                onRemove={async layerId=>{
                  const result=await applyOps(removeFromLayerOps(graph,[selectedNode.id],layerId));
                  if(result && layerId===activeLayerId){setSelectedNodes([]);setSelectedEdge(null);setFocusNodeId(null);}
                  return result;
                }} />}
              <NodePanel
                key={selectedNode.id}
                node={selectedNode}
                graph={visibleGraph!}
                sources={sources}
                report={report}
                names={names}
                actions={actions}
              />
              </>
            ) : selectedEdge ? (
              <EdgePanel key={selectedEdge} edgeId={selectedEdge} graph={visibleGraph!} actions={actions} />
            ) : selectedNodes.length > 1 ? (
              <div className="rg-panel-body">
                <p>{t("multi-selected", { count: selectedNodes.length })}</p>
                <button type="button" className="rg-danger" onClick={() => void removeNodes(selectedNodes)}>
                  {t("action-delete-node")}
                </button>
              </div>
            ) : report ? (
              // 从证据面板定位时可能没有选中节点，结果也必须看得到。
              <div className="rg-panel-body">
                <LocateResult report={report} graph={visibleGraph!} names={names} onLocate={actions.locate} />
              </div>
            ) : (
              <Hint className="rg-panel-body rg-muted">{t("detail-empty")}</Hint>
            )}
          </>
        )}
        {graph && tab === "history" && (
          <HistoryPanel
            projectId={graph.project.id}
            entries={history.entries}
            commits={commits}
            selectedNodeId={selectedNode?.id ?? null}
            canUndo={history.canUndo}
            canRedo={history.canRedo}
            onUndo={() => void undo()}
            onRedo={() => void redo()}
            onCommit={async (message, frozen) => {
              try {
                await call("createCommit", { projectId: graph.project.id, message, frozen });
              } catch (error) {
                showError(error);
              }
            }}
            onRestore={(batchId) => {
              void call("restoreVersion", {
                projectId: graph.project.id,
                batchId,
                reason: t("reason-restore-version"),
              })
                .then(() => setNotice({ text: t("notice-version-restored"), kind: "info" }))
                .catch(showError);
            }}
            onExportHistory={() => {
              void call("exportHistoryToFile", { projectId: graph.project.id })
                .then(({ path }) => {
                  if (path) setNotice({ text: t("notice-exported", { path }), kind: "info" });
                })
                .catch(showError);
            }}
            onExportEvidence={() => {
              void call("saveCsv", {
                defaultName: `${graph.project.title.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80)}.evidence.csv`,
                text: evidenceTableCsv(graph, settingsState.settings.evidence),
              })
                .then(({ path }) => {
                  if (path) setNotice({ text: t("notice-exported", { path }), kind: "info" });
                })
                .catch(showError);
            }}
          />
        )}
      </aside>

      {dialog?.type === "relation" && (!dialog.fromQuickConnect || canQuickConnect) && (
        <RelationDialog
          source={dialog.source}
          sources={dialog.sources}
          target={dialog.target}
          onClose={() => setDialog(null)}
          onSubmit={(relation, rationale) =>
            void submitRelation(dialog.source, dialog.target, dialog.sides, relation, rationale, dialog.sources)
          }
        />
      )}
      {dialog?.type === "link" && (
        <LinkPapersDialog
          key={dialog.papers.map(paperKeyId).join()}
          papers={dialog.papers}
          projects={projects}
          projectId={projectId}
          layerId={graph && dialog.nodeId ? targetLayerFor(graph, [], activeLayerId, overviewLayers, [dialog.nodeId]) : activeLayerId}
          nodeId={dialog.nodeId}
          onClose={() => setDialog(null)}
          onBack={() => {
            setDialog(null);
            dialog.returnToMenu?.();
          }}
          onDone={(result) => void onDialogDone(result).catch(showError)}
        />
      )}
      {dialog?.type === "evidence" && dialog.drafts[0] && (
        <EvidenceDialog
          key={`${dialog.drafts[0].annotationKey}-${dialog.drafts.length}`}
          draft={dialog.drafts[0]}
          remaining={dialog.drafts.length - 1}
          projects={projects}
          projectId={projectId}
          layerId={graph && dialog.nodeId ? targetLayerFor(graph, [], activeLayerId, overviewLayers, [dialog.nodeId]) : activeLayerId}
          nodeId={dialog.nodeId ?? (dialog.dropAt ? null : selectedNode && !isSourceNodeType(selectedNode.type) ? selectedNode.id : null)}
          dropAt={dialog.dropAt}
          onClose={() => setDialog(null)}
          onDone={(result) => void onDialogDone(result).catch(showError)}
        />
      )}
      {menu &&
        (graph || ["project", "projects", "trashed", "trash"].includes(menu.target.kind)) && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems(menu.target)}
          onClose={closeMenu}
          focus={menu.focus}
          onRestore={(focus) => {
            if (projectIdRef.current === projectId) setMenu({ ...menu, focus });
          }}
        />
      )}
      {showSettings && (
        <SettingsDialog
          onClose={() => setShowSettings(false)}
          onResetPanels={() => {
            for (const panel of ["left", "right", "projects", "toolbar"] as const) {
              panels.reset(panel);
            }
          }}
          onOpenProject={(id, text) => {
            setShowSettings(false);
            void loadProjects().then(() => {
              switchProject(id);
              setNotice({ text, kind: "info" });
            });
          }}
        />
      )}
    </div>
    </SettingsProvider>
  );
}
