import { GridBackground, gridLook } from "./GridBackground";
import { DEFAULT_NODE_SIZE, rememberNodeSize } from "./nodeSizes";
import { centerSnapOffset } from "../domain/gridSnap";
import { useEdgeTransition } from "./useEdgeTransition";
import { arrowTriangle, endDirection } from "../domain/arrowGeometry";
import { edgeGeometry, edgePathPoints, edgeTailPoints, sampleEdgeRoute, sampleEdgeTail } from "./edgeGeometry";
import { ROUTE_MODE_DELAY_MS, RouteMotionController } from "./routeMotion";
import {
  liveRouteScope,
  mergeLiveRouting,
  nodeContentUnchanged,
  ObstacleDragScope,
  sameNodeSides,
  type LiveScope,
} from "./canvasDrag";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { HoverPreviewCard, previewTarget } from "./HoverPreview";
import {
  BaseEdge,
  ConnectionMode,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
  type NodeChange,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type OnConnectEnd,
  type OnSelectionChangeParams,
} from "@xyflow/react";
import { relationLabel } from "../domain/relationTypes";
import {
  routeEdges,
  sampleRoutePath,
  SIDE_INSET,
  type EdgeRoute,
  type NodeBox,
  type NodeSides,
  type RouteInput,
  type Routing,
  type Side,
} from "../domain/edgeRouting";
import {
  dimFilter,
  dimFor,
  edgeDistance,
  focusDistances,
  type DimStyle,
} from "../domain/focusDim";
import type { Editor } from "../domain/editors";
import { canvasEdges, papersForNode } from "../domain/graph";
import { compactLayout, linearLayout, treeLayout } from "../domain/layout";
import type { GraphNode, LayoutPosition } from "../domain/model";
import type { DefaultDirection, WorkbenchSettings } from "../domain/settings";
import { isBuiltinNodeType, type RelationType } from "../domain/vocabulary";
import { paperKeyId } from "../domain/model";
import type { ProjectGraph, SourceReport } from "../shared/api";
import { t } from "./l10n";
import { typeColorStyle, useNodeTypes, useSettings } from "./settings";

type NodeData = {
  node: GraphNode;
  papers: number;
  evidence: number;
  broken: boolean;
  editor: Editor | null;
  sides?: NodeSides;
  /** 阅读模式按住方向键时的候选节点；松开后才正式选中。 */
  preselected?: boolean;
  /** 项目的根节点（“根节点”插件开着时显示“根”标记）。 */
  isRoot?: boolean;
};

/**
 * 节点上“谁改的”标记，放在原来 AI 标记的位置。没有修改记录（导入后没改过）时，
 * 退回到内容来源：AI 写的内容仍然标 AI，其余不标。
 */
function EditorTag({ editor, node }: { editor: Editor | null; node: GraphNode }): ReactNode {
  const { settings, userName } = useSettings();
  const mode = settings.canvas.editorBadge;
  const who = editor ?? (node.provenance === "ai" ? "ai" : null);
  if (mode === "hide" || !who) return null;
  if (who === "ai") {
    return (
      <span className="rg-tag rg-tag-ai" data-testid="editor-tag" data-editor="ai">
        AI
      </span>
    );
  }
  if (mode === "aiOnly") return null;
  return (
    <span
      className="rg-tag rg-tag-user"
      data-testid="editor-tag"
      data-editor="human"
      title={t("editor-tag-human-title")}
    >
      {userName || t("editor-you")}
    </span>
  );
}
type FlowNode = Node<NodeData, "rg">;
type FlowEdge = Edge<
  {
    relation: string;
    pinnedSource: Side | null;
    pinnedTarget: Side | null;
    route?: EdgeRoute;
    /** 拖动中的最终局部路由：立即绘制，不额外做路径过渡。 */
    liveRoute?: boolean;
    dim?: DimStyle;
    /** 关系名的渐隐程度；主干上的关系名按这根主干里最近的线算。 */
    labelDim?: DimStyle;
    /** 外部布局变化时，让连线与节点使用同一条缓动曲线。 */
    animateLayout?: boolean;
    layoutRevision?: number;
    /** 视觉路径由 GPU Canvas 层绘制，SVG 仅保留命中区。 */
    gpuEdges?: boolean;
  },
  "rg"
>;

const SIDES: readonly { side: Side; position: Position }[] = [
  { side: "top", position: Position.Top },
  { side: "right", position: Position.Right },
  { side: "bottom", position: Position.Bottom },
  { side: "left", position: Position.Left },
];


import {
  adjacentNodeIds,
  nextAdjacentOnRing,
  nextConnectedNodeInDirection,
  steeringTurn,
  type ArrowKey,
} from "../domain/nodeNavigation";
import { relationColor } from "../domain/relationTypes";
import { hierarchyRelation } from "../domain/structure";
import { featureOn } from "../domain/features";
import { projectRoot } from "../domain/layers";
const FALLBACK_COLOR = "#7a7a72";
/** 比较渐隐效果是否变了；dimFor 每次都返回新对象，不能比引用。 */
const lookOf = (dim: DimStyle | null | undefined) => (dim ? `${dim.opacity}/${dim.saturate}/${dim.brightness}` : "");
const colorOf = (settings: WorkbenchSettings, relation: string) =>
  relationColor(settings, relation) ?? FALLBACK_COLOR;

const LAYOUT_ANIMATION_MS = 520;

type BorderWidths = Record<Side, number>;

/** 当前节点样式实际占用的四边宽度，用来把关系色段和连线端点对齐。 */
function nodeBorderWidths(
  settings: WorkbenchSettings,
): BorderWidths {
  const widths: BorderWidths = { top: 1, right: 1, bottom: 1, left: 1 };
  if (settings.canvas.nodeColorStyle === "none") return widths;
  const width = settings.canvas.nodeColorWidth;
  switch (settings.canvas.nodeColorStyle) {
    case "wrap":
      return { top: width, right: width, bottom: width, left: width };
    case "bar":
      widths.left = width;
      break;
    case "top":
      widths.top = width;
      break;
    case "right":
      widths.right = width;
      break;
    case "bottom":
      widths.bottom = width;
      break;
  }
  return widths;
}

/**
 * 一面的色段条：离开节点边框 segmentGap，两端让出 SIDE_INSET（和连线的落点一致），
 * 段与段之间留 2px，两头是圆的。样式写在行内，开发时样式表可能还是旧的。
 */
function sideStyle(
  side: Side,
  settings: WorkbenchSettings,
  borderWidths: BorderWidths,
): React.CSSProperties {
  const width = settings.canvas.segmentWidth;
  const offset = -(borderWidths[side] + settings.canvas.segmentGap + width);
  const horizontal = side === "top" || side === "bottom";
  return {
    position: "absolute",
    display: "flex",
    gap: 2,
    overflow: "visible",
    pointerEvents: "none",
    flexDirection: horizontal ? "row" : "column",
    ...(horizontal
      ? {
          left: Math.max(0, SIDE_INSET - borderWidths.left),
          right: Math.max(0, SIDE_INSET - borderWidths.right),
          height: width,
          width: "auto",
        }
      : {
          top: Math.max(0, SIDE_INSET - borderWidths.top),
          bottom: Math.max(0, SIDE_INSET - borderWidths.bottom),
          width,
          height: "auto",
        }),
    [side]: offset,
  };
}

/** 标题改完后接着做什么：留在原地，或马上再建一个子节点、同级节点继续打字。 */
export type TitleFollowUp = "child" | "sibling" | null;

/**
 * 正在节点上就地改标题的节点。放在节点数据之外：开始和结束编辑时只重绘这一个节点，
 * 不用重建全部节点数据。同一时间只有一张画布。
 */
const titleEdit = {
  selectAll: false,
  id: null as string | null,
  listeners: new Set<() => void>(),
  done: (() => undefined) as (nodeId: string, title: string | null, then: TitleFollowUp) => void,
  /** 编辑框里按下的键是不是“新建子节点 / 同级节点”的快捷键。 */
  followUp: (() => null) as (event: ReactKeyboardEvent) => TitleFollowUp,
  set(id: string | null) {
    if (titleEdit.id === id) return;
    titleEdit.id = id;
    for (const listener of titleEdit.listeners) listener();
  },
  subscribe(listener: () => void) {
    titleEdit.listeners.add(listener);
    return () => void titleEdit.listeners.delete(listener);
  },
};

/** 节点上的标题编辑框：打开时全选，回车或点别处保存，Esc 放弃。 */
function NodeTitleEditor({ node }: { node: GraphNode }): ReactNode {
  const [draft, setDraft] = useState(node.title);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(() => {
    const focus = () => {
      const input=ref.current;
      if (!input || done.current) return;
      input.focus({preventScroll:true});
      if(titleEdit.selectAll) input.select();
      else input.setSelectionRange(input.value.length,input.value.length);
    };
    focus();
    // New nodes may be mounted by the canvas after the editor's layout effect.
    const timer=window.setTimeout(focus,0);
    return () => window.clearTimeout(timer);
  }, []);
  useLayoutEffect(fit, [draft]);
  const finish = (title: string | null, then: TitleFollowUp = null) => {
    if (done.current) return;
    done.current = true;
    // 焦点还给画布，方向键和快捷键可以接着用。
    ref.current
      ?.closest<HTMLElement>('[data-keyboard-region="canvas"]')
      ?.focus({ preventScroll: true });
    const next = title?.replace(/\s+/g, " ").trim();
    titleEdit.done(node.id, next ? next : null, then);
  };
  return (
    <textarea
      ref={ref}
      rows={1}
      className="rg-node-title-input nodrag nopan nowheel"
      data-testid="node-title-inline"
      aria-label={t("label-title")}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => finish(draft)}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // 输入法选字时的回车、Esc 归输入法。
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        const then = titleEdit.followUp(event);
        if (then) {
          event.preventDefault();
          event.stopPropagation();
          finish(draft, then);
        } else if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          finish(draft);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(null);
        }
      }}
    />
  );
}

function GraphNodeView({ data, selected }: NodeProps<FlowNode>): ReactNode {
  const { node, papers, evidence, broken, editor, sides, preselected } = data;
  const editing = useSyncExternalStore(titleEdit.subscribe, () => titleEdit.id === node.id);
  const { settings } = useSettings();
  const types = useNodeTypes();
  const borderWidths = nodeBorderWidths(settings);
  const showPaperCount = settings.showPaperCounts && featureOn(settings, "paper") && papers > 0;
  return (
    <div
      className={`rg-node${isBuiltinNodeType(node.type) ? ` rg-type-${node.type}` : ""}${selected ? " is-selected" : ""}${preselected ? " is-preselected" : ""}${broken ? " is-broken" : ""}`}
      data-type={node.type}
      data-connection-hit-area={settings.canvas.connectionHitArea}
      style={typeColorStyle(types.color(node.type))}
    >
      {SIDES.map(({ side, position }) => (
        <Handle key={side} id={side} type="source" position={position} className="rg-handle" />
      ))}
      {SIDES.map(({ side }) =>
        sides?.[side]?.length ? (
          <div key={side} className={`rg-side rg-side-${side}`} data-side={side} style={sideStyle(side, settings, borderWidths)}>
            {sides[side].map((relation) => (
              <span
                key={relation}
                className="rg-side-segment"
                data-relation={relation}
                style={{
                  flex: "1 1 0",
                  borderRadius: settings.canvas.segmentWidth,
                  background: colorOf(settings, relation),
                }}
              />
            ))}
          </div>
        ) : null,
      )}
      <div className="rg-node-kicker">
        <span>{types.label(node.type)}</span>
        {data.isRoot && (
          <span
            data-testid={`root-badge-${node.id}`}
            style={{ padding: "0 4px", borderRadius: 3, background: "var(--rg-accent)", color: "#fff", fontSize: 10 }}
          >
            {t("node-root-badge")}
          </span>
        )}
        <EditorTag editor={editor} node={node} />
      </div>
      {editing ? (
        <NodeTitleEditor node={node} />
      ) : (
        <div className="rg-node-title">{node.title}</div>
      )}
      {(showPaperCount || evidence > 0 || broken) && (
        <div className="rg-node-badges">
          {showPaperCount && <span data-testid="node-paper-count">{t("badge-papers", { count: papers })}</span>}
          {evidence > 0 && <span>{t("badge-evidence", { count: evidence })}</span>}
          {broken && <span className="rg-broken-text">{t("review-broken_source")}</span>}
        </div>
      )}
    </div>
  );
}

// React Flow 会把节点位置作为 NodeProps 传入，但实际位移由外层 transform 完成。
// 忽略这些位置属性，拖动时只更新外层位置，不重绘节点内部的标题、标签和子组件。
const nodeTypes = {
  rg: memo(
    GraphNodeView,
    (previous, next) =>
      previous.data === next.data &&
      previous.selected === next.selected &&
      previous.dragging === next.dragging,
  ),
};

/** React Flow 同时支持鼠标和触摸拖动，统一取视口坐标。 */
function dragPoint(event: MouseEvent | TouchEvent): {clientX:number;clientY:number} {
  return "clientX" in event ? event : event.changedTouches[0] ?? {clientX:-1,clientY:-1};
}

/** 起点和终点来自 routeEdges，而不是 Handle 的中心，这样同一面上的线不会重合。 */
function RoutedEdge(props: EdgeProps<FlowEdge>): ReactNode {
  const { settings } = useSettings();
  const viewport = useViewport();
  const frozenRoute = props.data?.route;
  const route = frozenRoute;
  const drawnRoute: EdgeRoute = route ?? {
    sourceX: props.sourceX, sourceY: props.sourceY, targetX: props.targetX, targetY: props.targetY,
    sourceSide: frozenRoute?.sourceSide ?? props.sourcePosition as Side,
    targetSide: frozenRoute?.targetSide ?? props.targetPosition as Side,
    label: "own",
  };
  const { path, x: midX, y: midY } = edgeGeometry(drawnRoute, settings.canvas.edgeStyle, settings.canvas.curvature);
  const labelMode = route?.label ?? "own";
  const gpuEdges = props.data?.gpuEdges === true;
  // 坐标来自实际绘制路径，各种线型均沿线居中。
  const placed = route?.labelX !== undefined && route.labelY !== undefined;
  const trunk = route?.labelTrunk;
  const labelX = placed
    ? route!.labelX!
    : trunk
      ? (trunk.start.x + trunk.end.x) / 2
      : midX;
  const labelY = placed
    ? route!.labelY!
    : trunk
      ? (trunk.start.y + trunk.end.y) / 2
      : midY;
  const displayed = useEdgeTransition(
    { path, x: labelX, y: labelY, labelRatio: route?.labelRatio },
    `${frozenRoute?.sourceSide}:${frozenRoute?.targetSide}:${route?.waypoints ? "avoid" : route?.bulge !== undefined ? "detour" : "direct"}:${route?.waypoints?.length ?? 0}:${props.data?.layoutRevision ?? 0}`,
    !gpuEdges && props.data?.animateLayout === true,
    props.data?.animateLayout ? LAYOUT_ANIMATION_MS : undefined,
  );
  const arrowPoints = gpuEdges ? null : displayed.path === path
    ? edgeTailPoints(drawnRoute, settings.canvas.edgeStyle, settings.canvas.curvature)
    : sampleEdgeTail(displayed.path);
  const triangle = arrowPoints && arrowTriangle(
    arrowPoints[arrowPoints.length - 1]!, endDirection(arrowPoints), 7 / viewport.zoom,
  );
  const dim = props.data?.dim;
  const labelDim = props.data?.labelDim ?? dim;
  const width = settings.canvas.edgeWidth;
  return (
    <g
      className="rg-edge-group"
      style={dim ? { opacity: dim.opacity, filter: dimFilter(dim) } : undefined}
    >
      <BaseEdge
        id={props.id}
        interactionWidth={28}
        path={displayed.path}
        style={
          gpuEdges
            ? {
                stroke: "transparent",
                strokeWidth: Math.max(16, width + 10),
                pointerEvents: "stroke",
              }
            : { ...props.style, strokeWidth: props.selected ? width + 1.5 : width }
        }
      />
      {triangle && <polygon data-testid="edge-arrow" points={triangle.map(p => `${p.x},${p.y}`).join(" ")} fill={String(props.style?.stroke ?? "var(--rg-muted)")} style={{ pointerEvents: "none" }} />}
      {/* 关系名放在所有连线之上的 HTML 层，带底色：别的线从下面经过时不会压住文字。 */}
      {labelMode !== "none" && props.label && (
        <EdgeLabelRenderer>
          <div
            className="react-flow__edge-text rg-edge-label"
            data-edge-id={props.id}
            title={typeof props.label === "string" ? props.label : undefined}
            // 定位写在行内：样式表没加载或是旧版本时，标签也不会离开连线。
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              padding: "1px 4px",
              maxWidth: route?.labelMaxWidth,
              boxSizing: "border-box",
              overflow: "hidden",
              textOverflow: "ellipsis",
              fontSize: 14,
              lineHeight: "20px",
              borderRadius: 3,
              background: "var(--xy-background-color, var(--xy-background-color-default, var(--rg-bg)))",
              whiteSpace: "nowrap",
              transform: `translate(${displayed.x}px, ${displayed.y}px) translate(-50%, -50%)`,
              opacity: labelDim?.opacity,
              filter: labelDim ? dimFilter(labelDim) : undefined,
            }}
          >
            {props.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}

const edgeTypes = {
  rg: memo(RoutedEdge),
};

const toRouteInput = (edge: FlowEdge): RouteInput => ({
  id: edge.id,
  source: edge.source,
  target: edge.target,
  relation: edge.data?.relation ?? "",
  sourceSide: edge.data?.pinnedSource,
  targetSide: edge.data?.pinnedTarget,
});
const boxesOf = (nodes: readonly FlowNode[]) =>
  new Map<string, NodeBox>(
    nodes.map((n) => [
      n.id,
      {
        x: n.position.x,
        y: n.position.y,
        width: n.measured?.width ?? DEFAULT_NODE_SIZE.width,
        height: n.measured?.height ?? DEFAULT_NODE_SIZE.height,
      },
    ]),
  );

function nodeGeometryKey(nodes: readonly FlowNode[], ids?: ReadonlySet<string>) {
  return (ids ? nodes.filter((node) => ids.has(node.id)) : nodes)
    .map((node) =>
      `${node.id},${node.position.x},${node.position.y},${node.measured?.width},${node.measured?.height}`,
    )
    .join("|");
}

const FIT_VIEW_OPTIONS = { maxZoom: 1, padding: 0.2 };

function reuseItems<T>(previous: T[], next: T[]): T[] {
  return previous.length === next.length && next.every((item, index) => item === previous[index])
    ? previous
    : next;
}

interface DragRouteRefresh {
  moving: ReadonlySet<string>;
  scope: LiveScope<FlowEdge> | null;
  connections: string;
  geometry: string;
  stableSince: number;
  checked: Set<string>;
}

const ARROW_KEYS: readonly ArrowKey[] = [
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
];
const SELECTION_MODIFIER_KEYS = ["Control", "Shift", "Meta"];
const ARROW_DELTAS: Record<ArrowKey, { x: number; y: number }> = {
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
};

function sameNodeSelection(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const ids = new Set(a);
  return b.every((id) => ids.has(id));
}

export interface CanvasProps {
  onLayerDrag?: (x:number,y:number)=>void;
  onLayerDrop?: (ids:string[],x:number,y:number)=>boolean;
  focusFade: boolean;
  /** 编辑模式允许 Shift+方向键按 1px 移动选中节点。 */
  nudgeEnabled: boolean;
  /** 屏幕坐标换算成画布坐标，外部拖入时定落点。 */
  onPointerPosition?: (point:{x:number;y:number})=>void;
  projection?: { current: ((point: { x: number; y: number }) => { x: number; y: number }) | null };
  viewport?: {x:number;y:number;zoom:number};
  onViewport?: (viewport:{x:number;y:number;zoom:number})=>void;
  graph: ProjectGraph;
  sources: SourceReport;
  selectedNodes: string[];
  selectedEdge: string | null;
  focusNodeId: string | null;
  onFocused: () => void;
  onSelectionChange: (nodes: string[], edge: string | null, projectId?: string) => void;
  onConnect: (
    source: string,
    target: string,
    sourceSide: string | null | undefined,
    targetSide: string | null | undefined,
  ) => void;
  onLayout: (positions: LayoutPosition[], reason?: string) => void;
  onActivateNode: (nodeId: string) => void;
  /** 正在节点上就地改标题的节点。 */
  quickConnect?: boolean;
  editingNodeId?: string | null;
  selectTitleOnEdit?: boolean;
  /** 标题改完：title 为 null 表示放弃；then 表示接着新建子节点或同级节点。 */
  onTitleEdited?: (nodeId: string, title: string | null, then: TitleFollowUp) => void;
  /** 标题编辑框里的按键是否要接着新建节点（按用户设置的快捷键判断）。 */
  titleFollowUp?: (event: ReactKeyboardEvent) => TitleFollowUp;
  /** 每次自动排版后加一，让画布重新缩放到能看到全部节点。 */
  fitSignal: number;
  onContextMenu: (target: CanvasMenuTarget, clientX: number, clientY: number) => void;
  /** 坐标由 MCP、AI 或其他外部入口改变时递增。 */
  layoutAnimationSignal?: number;
  /** 分步排版预览：只显示当前阶段已经归类的节点。 */
  layoutStageIds?: ReadonlySet<string> | null;
  /** 用户可选的浏览器合成层和可见元素裁剪优化。 */
  gpuOptimization?: boolean;
}

/** 右键点到的东西。空白处带上画布坐标，新建的节点就放在那里。 */
export type CanvasMenuTarget =
  | { kind: "pane"; position: { x: number; y: number } }
  | { kind: "node"; nodeId: string }
  | { kind: "selection"; nodeIds: string[] }
  | { kind: "edge"; edgeId: string; sourceSide?: Side; targetSide?: Side; bundle?: string[]; bundleSides?: Record<string, {sourceSide: Side; targetSide: Side}> };

/** 点到线段的距离，用来判断右键是不是点在主干上。 */
function segmentDistance(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const k = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - (a.x + k * dx), p.y - (a.y + k * dy));
}

const pathCache = new WeakMap<EdgeRoute, { key: string; path: Path2D }>();
function cachedPath(route: EdgeRoute, style: string, curvature: number): Path2D {
  const key = `${style}:${curvature}`;
  const hit = pathCache.get(route);
  if (hit?.key === key) return hit.path;
  const path = new Path2D(edgeGeometry(route, style, curvature).path);
  pathCache.set(route, { key, path });
  return path;
}

const GpuEdgeLayer = memo(function GpuEdgeLayer(props: {
  edges: readonly FlowEdge[];
  edgeStyle: string;
  edgeWidth: number;
  curvature: number;
}): ReactNode {
  const viewport = useViewport();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const parent = canvasRef.current?.parentElement;
    if (!parent) return;
    setSize({ width: parent.clientWidth, height: parent.clientHeight });
    const observer = new ResizeObserver(() =>
      setSize({ width: parent.clientWidth, height: parent.clientHeight }),
    );
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size.width) return;
    const width = size.width;
    const height = size.height;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (
      canvas.width !== Math.round(width * ratio) ||
      canvas.height !== Math.round(height * ratio)
    ) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.setTransform(
      ratio * viewport.zoom,
      0,
      0,
      ratio * viewport.zoom,
      ratio * viewport.x,
      ratio * viewport.y,
    );
    for (const edge of props.edges) {
      const route = edge.data?.route;
      if (edge.hidden || !route) continue;
      const stroke = String(edge.style?.stroke ?? "var(--rg-muted)");
      context.save();
      context.globalAlpha = edge.data?.dim?.opacity ?? 1;
      context.strokeStyle = stroke;
      context.lineWidth =
        (edge.selected ? props.edgeWidth + 1.5 : props.edgeWidth) / viewport.zoom;
      const dash = edge.style?.strokeDasharray;
      context.setLineDash(
        typeof dash === "string"
          ? dash.split(/\s+/).map((value) => Number(value) / viewport.zoom)
          : [],
      );
      context.stroke(cachedPath(route, props.edgeStyle, props.curvature));
      const points = edgeTailPoints(route, props.edgeStyle, props.curvature);
      const tip = points[points.length - 1]!;
      const triangle = arrowTriangle(tip, endDirection(points), 7 / viewport.zoom);
      context.fillStyle = stroke;
      context.beginPath();
      context.moveTo(triangle[0]!.x, triangle[0]!.y);
      context.lineTo(triangle[1]!.x, triangle[1]!.y);
      context.lineTo(triangle[2]!.x, triangle[2]!.y);
      context.closePath();
      context.fill();
      context.restore();
    }
  }, [
    props.edges,
    props.edgeStyle,
    props.edgeWidth,
    props.curvature,
    viewport.x,
    viewport.y,
    viewport.zoom,
    size,
  ]);
  return <canvas ref={canvasRef} className="rg-gpu-edge-canvas" aria-hidden="true" />;
});

/** 没有保存位置的节点（如导入的数据、AI 新建的节点）用树形布局补上。 */
export function positionsFor(
  graph: ProjectGraph,
  direction: DefaultDirection = "linear",
): Map<string, { x: number; y: number }> {
  const positions = new Map(graph.layout.map((p) => [p.nodeId, { x: p.x, y: p.y }]));
  const missing = graph.nodes.filter((node) => !positions.has(node.id));
  if (missing.length > 0) {
    const links = canvasEdges(graph).map((e) => ({
      source: e.source,
      target: e.target,
      ...(direction === "visible" ? {} : { relation: e.relation }),
    }));
    const ids = graph.nodes.map((n) => n.id);
    const placed =
      direction === "linear"
        ? linearLayout(graph.nodes, canvasEdges(graph))
        : direction === "auto" || direction === "visible"
          ? compactLayout(ids, links)
          : treeLayout(ids, links, direction);
    for (const { nodeId, x, y } of placed) {
      if (!positions.has(nodeId)) positions.set(nodeId, { x, y });
    }
  }
  return positions;
}

function CanvasInner(props: CanvasProps): ReactNode {
  const { graph, sources, focusNodeId, onFocused } = props;
  const flow = useReactFlow();
  const notifySelection = useCallback(
    (nodes: string[], edge: string | null) =>
      props.onSelectionChange(nodes, edge, graph.project.id),
    [props.onSelectionChange, graph.project.id],
  );
  const [panHeld,setPanHeld]=useState(false);
  useEffect(()=>{const key=(e:KeyboardEvent)=>setPanHeld(e.ctrlKey);const blur=()=>setPanHeld(false);window.addEventListener("keydown",key);window.addEventListener("keyup",key);window.addEventListener("blur",blur);return()=>{window.removeEventListener("keydown",key);window.removeEventListener("keyup",key);window.removeEventListener("blur",blur);};},[]);
  const { settings } = useSettings();
  const animationSignal = props.layoutAnimationSignal ?? 0;
  const [endedAnimationSignal, setEndedAnimationSignal] = useState(0);
  const animateLayout =
    animationSignal > 0 && animationSignal !== endedAnimationSignal;
  useEffect(() => {
    if (!animateLayout) return;
    const timer = window.setTimeout(
      () => setEndedAnimationSignal(animationSignal),
      LAYOUT_ANIMATION_MS + 40,
    );
    return () => window.clearTimeout(timer);
  }, [animateLayout, animationSignal]);
  const direction = settings.canvas.defaultDirection;
  const selection = useRef({ nodes: props.selectedNodes, edge: props.selectedEdge, pending: true });
  if (selection.current.nodes !== props.selectedNodes || selection.current.edge !== props.selectedEdge) {
    const actualNodes = flow.getNodes().filter((node) => node.selected).map((node) => node.id);
    const actualEdge = flow.getEdges().find((edge) => edge.selected)?.id ?? null;
    selection.current = {
      nodes: props.selectedNodes,
      edge: props.selectedEdge,
      pending: actualEdge !== props.selectedEdge || !sameNodeSelection(actualNodes, props.selectedNodes),
    };
  }
  const { projection } = props;
  useEffect(() => {
    if (!projection) return;
    projection.current = flow.screenToFlowPosition;
    return () => { projection.current = null; };
  }, [projection, flow]);
  // 项目根节点存在图层 JSON 里，别在每一帧都解析一次。
  const rootOn = featureOn(settings, "root");
  const rootId = useMemo(() => (rootOn ? projectRoot(graph) : null), [graph, rootOn]);

  const flowNodes = useMemo<FlowNode[]>(() => {
    const positions = positionsFor(graph, direction);
    const evidenceCount = new Map<string, number>();
    for (const link of graph.evidenceLinks) {
      evidenceCount.set(link.nodeId, (evidenceCount.get(link.nodeId) ?? 0) + 1);
    }
    const unhealthy = (status?: string) => !!status && status !== "ok";
    const editors = new Map(graph.editors.map((entry) => [entry.nodeId, entry.editor]));
    return graph.nodes.map((node) => {
      const papers = papersForNode(graph, node.id);
      const broken =
        papers.some((paper) => unhealthy(sources.papers[paperKeyId(paper)]?.status)) ||
        (node.evidenceId ? unhealthy(sources.evidence[node.evidenceId]?.status) : false) ||
        graph.evidenceLinks.some(
          (link) =>
            link.nodeId === node.id && unhealthy(sources.evidence[link.evidenceId]?.status),
        );
      return {
        id: node.id,
        selected: selection.current.nodes.includes(node.id),
        type: "rg" as const,
        hidden: props.layoutStageIds ? !props.layoutStageIds.has(node.id) : false,
        position: positions.get(node.id) ?? { x: 0, y: 0 },
        data: {
          node,
          // 文献和证据节点自身不重复计数。
          papers: node.type === "Paper" ? 0 : papers.length,
          evidence: evidenceCount.get(node.id) ?? 0,
          broken,
          editor: editors.get(node.id) ?? null,
          isRoot: rootId === node.id,
        },
      };
    });
  }, [graph, sources, direction, rootId, props.layoutStageIds]);

  const flowEdges = useMemo<FlowEdge[]>(
    () => {
      const anchors = new Map(graph.anchors.map((anchor) => [anchor.edgeKey, anchor]));
      return canvasEdges(graph)
        .filter((edge) => !settings.canvas.hideSelectedRelations || !settings.canvas.hiddenRelations.includes(edge.relation))
        .map((edge) => {
        const color = colorOf(settings, edge.relation);
        const anchor = anchors.get(edge.id);
        return {
          id: edge.id,
          selected: edge.id === selection.current.edge,
          type: "rg" as const,
          source: edge.source,
          target: edge.target,
          label: settings.canvas.edgeLabels
            ? relationLabel(settings, edge.relation as RelationType, (relation) => t(`relation-${relation}`))
            : undefined,
          selectable: edge.kind !== "evidencePaper",
          hidden: props.layoutStageIds
            ? !props.layoutStageIds.has(edge.source) || !props.layoutStageIds.has(edge.target)
            : false,
          className: `rg-edge-${edge.relation}`,
          data: {
            relation: edge.relation,
            pinnedSource: anchor?.sourceSide ?? null,
            pinnedTarget: anchor?.targetSide ?? null,
          },
          style: {
            stroke: color,
            ...(edge.kind === "evidencePaper" ? { strokeDasharray: "4 4" } : {}),
          },
        };
      });
    },
    [graph, settings.colors.relations, settings.canvas.edgeLabels, settings.canvas.hideSelectedRelations, settings.canvas.hiddenRelations, settings.relations, settings.plugins, settings.enabledFeatures, settings.hierarchyRelation, props.layoutStageIds],
  );

  const [nodes, setNodes, applyNodeChanges] = useNodesState<FlowNode>(flowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>(flowEdges);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  // 磁铁：拖动时让节点的几何中心落在背景网格点上。React Flow 自带的吸附对的是左上角，
  // 节点中心需要抵消半个卡片尺寸，因此在这里计算吸附偏移。
  const snapGap = settings.canvas.snapToGrid ? settings.canvas.gridGap : 0;
  const snapGapRef = useRef(snapGap);
  snapGapRef.current = snapGap;
  const dragAnchorId = useRef<string | null>(null);
  const snappedPositions = useRef(new Map<string, { x: number; y: number }>());
  const onNodesChange = useCallback(
    (changes: NodeChange<FlowNode>[]) => {
      const gap = snapGapRef.current;
      if (gap > 0) {
        const anchor = changes.find(
          (change) => change.type === "position" && change.position && change.id === dragAnchorId.current,
        ) ?? changes.find((change) => change.type === "position" && change.position);
        if (anchor?.type === "position" && anchor.position) {
          const node = nodesRef.current.find((item) => item.id === anchor.id);
          const offset = centerSnapOffset(
            {
              ...anchor.position,
              width: node?.measured?.width ?? DEFAULT_NODE_SIZE.width,
              height: node?.measured?.height ?? DEFAULT_NODE_SIZE.height,
            },
            gap,
          );
          changes = changes.map((change) => {
            if (change.type !== "position" || !change.position) return change;
            const position = { x: change.position.x + offset.x, y: change.position.y + offset.y };
            snappedPositions.current.set(change.id, position);
            return { ...change, position };
          });
        }
      }
      applyNodeChanges(changes);
    },
    [applyNodeChanges],
  );
  // 多图层视图没有卡片，靠这里量到的尺寸把圆点放在卡片中心。
  const measuredKey = nodes.map((node) => `${node.measured?.width}x${node.measured?.height}`).join();
  useEffect(() => {
    for (const node of nodesRef.current)
      if (node.measured?.width && node.measured.height)
        rememberNodeSize(node.id, node.measured.width, node.measured.height);
  }, [measuredKey]);
  const canvasElement = useRef<HTMLDivElement>(null);
  const pressedArrowKeys = useRef(new Set<ArrowKey>());
  /** 本次按键过程的候选节点，和界面上的虚线框同步；松开后才正式选中。 */
  const arrowPreview = useRef<string | null>(null);
  /** 连续按键时同步记录刚提交的节点，避免 React 选中状态尚未刷新。 */
  const navigationSelection = useRef<string | null>(null);
  /** 转向模式首键确定的锚点。 */
  const steerAnchorId = useRef<string | null>(null);
  const steerInitialDirection = useRef<ArrowKey | null>(null);
  const [preselectedNodeId, setPreselectedNodeId] = useState<string | null>(null);
  const dragOrigin = useRef<{
    positions: Map<string, {x:number;y:number}>;
    viewport: {x:number;y:number;zoom:number};
  } | null>(null);
  // 只检查与拖动节点相连或受到它遮挡的关系线。
  const [movingNodes, setMovingNodes] = useState<ReadonlySet<string> | null>(null);
  const draggingRef = useRef(false);
  const draggingNode = movingNodes !== null;
  const latestRouting = useRef<Routing | null>(null);
  const dragRouteRefresh = useRef<DragRouteRefresh | null>(null);
  const settledRouteChanges = useRef<{
    routing: Routing;
    edges: ReadonlyMap<string, { revision: number; since: number }>;
  } | null>(null);
  const routingRef = useRef<Routing | null>(null);
  const dragCanvasRect = useRef<DOMRect | null>(null);
  const layerDragFrame = useRef<number | null>(null);
  const layerDragPoint = useRef<{ x: number; y: number } | null>(null);
  const layerDragWasOutside = useRef(false);
  const nodeCache = useRef(new Map<string, { source: FlowNode; sides: NodeSides | undefined; look: string; shown: FlowNode }>());
  const edgeCache = useRef(new Map<string, { source: FlowEdge; route: EdgeRoute | undefined; look: string; shown: FlowEdge }>());

  const trackedNodes = movingNodes ?? dragRouteRefresh.current?.moving;
  const movementKey = trackedNodes ? nodeGeometryKey(nodes, trackedNodes) : "";
  const geometryKey = draggingNode ? movementKey : nodeGeometryKey(nodes);
  const connectionKey = useMemo(
    () => edges.map((e) => `${e.id},${e.source},${e.target},${e.data?.relation},${e.data?.pinnedSource},${e.data?.pinnedTarget}`).join("|"),
    [edges],
  );

  const sampleCurrentEdge = useCallback((route: EdgeRoute) => sampleEdgeRoute(
    route, settings.canvas.edgeStyle, settings.canvas.curvature,
  ), [settings.canvas.edgeStyle, settings.canvas.curvature]);
  const sampleObstaclePath = settings.canvas.edgeStyle === "bezier" ? undefined : sampleCurrentEdge;

  // 只负责松手后的全量路由。拖动中的路由在 render 中同步计算。
  const [routing, setRouting] = useState<Routing>({
    edges: new Map(),
    sides: new Map(),
  });
  useEffect(() => {
    if (draggingNode) return;
    const frame = requestAnimationFrame(() => {
      const next = routeEdges(edges.map(toRouteInput), boxesOf(nodes), {
        samplePath: sampleCurrentEdge,
        sampleObstaclePath,
        relationLabels: Object.fromEntries(
          edges.map((e) => [
            e.data?.relation ?? "",
            e.data?.relation
              ? relationLabel(settings, e.data.relation as RelationType, (r) =>
                  t(`relation-${r}`),
                )
              : "",
          ]),
        ),
        bundle: settings.canvas.bundleEdges,
        curvature: settings.canvas.curvature,
        avoidObstacles: settings.canvas.avoidNodes,
        previousRoutes: (!animateLayout && latestRouting.current?.edges) || new Map(),
      });
      latestRouting.current = next;
      setRouting(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [
    draggingNode ? "" : geometryKey,
    connectionKey,
    settings.relations,
    settings.canvas.bundleEdges,
    settings.canvas.edgeStyle,
    settings.canvas.curvature,
    settings.canvas.avoidNodes,
    draggingNode,
    sampleCurrentEdge,
    sampleObstaclePath,
  ]);
  const liveScope = useMemo(
    () => (movingNodes ? liveRouteScope(edges, movingNodes) : null),
    [edges, movingNodes],
  );
  const relationLabels = useMemo(
    () =>
      Object.fromEntries(
        edges.map((e) => [
          e.data?.relation ?? "",
          e.data?.relation
            ? relationLabel(
                settings,
                e.data.relation as RelationType,
                (r) => t(`relation-${r}`),
              )
            : "",
        ]),
      ),
    [edges, settings],
  );
  const liveInputs = useMemo(
    () => liveScope?.input.map(toRouteInput) ?? [],
    [liveScope],
  );
  const liveBoxes = useRef<Map<string, NodeBox> | null>(null);
  const obstacleDrag = useRef<ObstacleDragScope | null>(null);
  // 拖动时在 render 里同步算：线和节点进同一次提交，不再有第二轮 setRouting，也不会晚一帧。
  const liveRouting = useMemo<Routing | null>(() => {
    const base = latestRouting.current;
    if (!liveScope || !base) return null;
    let boxes = liveBoxes.current;
    if (!boxes || boxes.size !== nodes.length) {
      boxes = boxesOf(nodes);
      liveBoxes.current = boxes;
    } else {
      // 拖动时只有被拖的节点在动，原地更新，不每帧新建对象。
      for (const node of nodes) {
        if (!movingNodes?.has(node.id)) continue;
        const box = boxes.get(node.id);
        if (box) {
          box.x = node.position.x;
          box.y = node.position.y;
          box.width = node.measured?.width ?? DEFAULT_NODE_SIZE.width;
          box.height = node.measured?.height ?? DEFAULT_NODE_SIZE.height;
        }
      }
    }
    const currentBoxes = boxes;
    const scope = settings.canvas.avoidNodes && obstacleDrag.current
      ? obstacleDrag.current.scope(edges, base, currentBoxes)
      : liveScope;
    if (dragRouteRefresh.current) {
      dragRouteRefresh.current.scope = scope;
      dragRouteRefresh.current.connections = connectionKey;
    }
    if (scope.input.length === 0) return base;
    const inputs = scope === liveScope ? liveInputs : scope.input.map(toRouteInput);
    const live = routeEdges(inputs, currentBoxes, {
      relationLabels,
      bundle: settings.canvas.bundleEdges,
      curvature: settings.canvas.curvature,
      avoidObstacles: settings.canvas.avoidNodes,
      obstacleEdges: scope.output,
      sampleObstaclePath,
      previousRoutes: base.edges,
      skipLabels: true,
    });
    const next = mergeLiveRouting(base, live, scope);
    latestRouting.current = next;
    return next;
  }, [
    geometryKey,
    liveScope,
    liveInputs,
    relationLabels,
    settings.canvas.bundleEdges,
    settings.canvas.curvature,
    settings.canvas.avoidNodes,
    edges,
    connectionKey,
    sampleObstaclePath,
  ]);
  useEffect(() => {
    const refresh = dragRouteRefresh.current;
    if (!refresh) return;
    if (refresh.connections !== connectionKey || !settings.canvas.avoidNodes || animateLayout) {
      dragRouteRefresh.current = null;
      return;
    }
    if (refresh.geometry !== movementKey) {
      refresh.geometry = movementKey;
      refresh.stableSince = performance.now();
      refresh.checked.clear();
    }
    if (!refresh.scope?.directlyAffected.size) {
      if (!draggingNode) dragRouteRefresh.current = null;
      return;
    }
    let frame: number | undefined;
    // 停稳时间同时算作主动换道的确认时间。
    const optimizeBatch = () => {
      if (dragRouteRefresh.current !== refresh) return;
      const scope = refresh.scope;
      const base = latestRouting.current;
      if (!scope || !base || nodeGeometryKey(nodesRef.current, refresh.moving) !== refresh.geometry) return;
      const pending = [...scope.directlyAffected].filter((id) =>
        !refresh.checked.has(id) && base.edges.get(id)?.waypoints,
      );
      if (!pending.length) {
        if (!draggingRef.current) dragRouteRefresh.current = null;
        return;
      }
      // 可选的重搜分散到多帧。原路径失效仍在实时路由里处理。
      const output = new Set(pending.slice(0, 4));
      for (const id of output) refresh.checked.add(id);
      const improvedEdges = new Set<string>();
      const optimized = routeEdges(scope.input.map(toRouteInput), boxesOf(nodesRef.current), {
        relationLabels,
        bundle: settings.canvas.bundleEdges,
        curvature: settings.canvas.curvature,
        avoidObstacles: true,
        obstacleEdges: output,
        sampleObstaclePath,
        previousRoutes: base.edges,
        optimizeRoutes: true,
        onObstacleOptimization: (id) => { improvedEdges.add(id); },
        skipLabels: true,
      });
      const next = mergeLiveRouting(base, optimized, { output, sideNodes: new Set() });
      if (base !== next) {
        const settledEdges = new Map(settledRouteChanges.current?.routing === base
          ? settledRouteChanges.current.edges
          : undefined);
        for (const id of improvedEdges) {
          const revision = next.edges.get(id)?.obstacleRevision;
          if (revision !== undefined) settledEdges.set(id, { revision, since: refresh.stableSince });
        }
        settledRouteChanges.current = { routing: next, edges: settledEdges };
        latestRouting.current = next;
        setRouting(next);
      }
      if (pending.length > output.size) frame = requestAnimationFrame(optimizeBatch);
      else if (!draggingRef.current) dragRouteRefresh.current = null;
    };
    const timer = window.setTimeout(optimizeBatch, Math.max(0, ROUTE_MODE_DELAY_MS - (performance.now() - refresh.stableSince)));
    return () => {
      window.clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [
    movementKey, draggingNode, connectionKey, relationLabels, settings.canvas.bundleEdges,
    settings.canvas.curvature, settings.canvas.avoidNodes, animateLayout, sampleObstaclePath,
  ]);

  const rawRouting = liveRouting ? latestRouting.current ?? liveRouting : routing;
  const motion = useRef<RouteMotionController | null>(null);
  motion.current ??= new RouteMotionController((route, style, curvature) =>
    style === "bezier"
      ? sampleEdgeRoute(route, style, curvature)
      : edgePathPoints(route, style, curvature),
  );
  const [motionFrame, setMotionFrame] = useState(0);
  const motionBoxes = useMemo(() => boxesOf(nodes), [geometryKey]);
  const motionInputs = useMemo(() => edges.map(toRouteInput), [connectionKey]);
  const reducedMotion = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const shownRouting = motion.current.update(rawRouting, motionInputs, motionBoxes, {
    now: performance.now(),
    dragging: draggingRef.current,
    reducedMotion,
    style: settings.canvas.edgeStyle,
    curvature: settings.canvas.curvature,
    layoutAnimation: animateLayout,
    delayedMotion: settings.canvas.edgeResponse === "delayed",
    settledRoutes: settledRouteChanges.current?.routing === rawRouting
      ? settledRouteChanges.current.edges
      : undefined,
  });
  const animateEdges = motion.current.needsFrame;
  const nextConfirmationAt = motion.current.nextConfirmationAt;
  useEffect(() => {
    const refresh = () => setMotionFrame(value => value + 1);
    if (animateEdges) {
      const frame = requestAnimationFrame(refresh);
      return () => cancelAnimationFrame(frame);
    }
    if (nextConfirmationAt !== null) {
      // 等待期间没有可绘制的变化，直接唤醒到确认时刻。
      const timer = window.setTimeout(refresh, Math.max(0, nextConfirmationAt - performance.now()));
      return () => window.clearTimeout(timer);
    }
  }, [motionFrame, animateEdges, nextConfirmationAt]);
  routingRef.current = shownRouting;

  // 没有选中节点时不做渐隐。
  const selectedKey = nodes
    .filter((n) => n.selected)
    .map((n) => n.id)
    .join("\n");
  useEffect(() => {
    if (pressedArrowKeys.current.size > 0) return;
    const selectedId = nodes.find((node) => node.selected)?.id ?? null;
    if (navigationSelection.current !== selectedId) {
      navigationSelection.current = selectedId;
      steerAnchorId.current = null;
      steerInitialDirection.current = null;
    }
  }, [nodes, preselectedNodeId]);
  const distances = useMemo(
    () =>
      selectedKey && settings.focus.enabled && props.focusFade
        ? focusDistances(edges, selectedKey.split("\n"))
        : null,
    [edges, selectedKey, settings.focus.enabled, props.focusFade],
  );

  // 编辑模式不渐隐，只给和选中节点直接相连的节点加一圈淡淡的光边（只一级），
  // 拖动时能看出哪些节点跟着它有关联。
  const neighbors = useMemo(() => {
    if (!selectedKey || props.focusFade) return null;
    const picked = new Set(selectedKey.split("\n"));
    const near = new Set<string>();
    for (const e of edges) {
      if (picked.has(e.source) && !picked.has(e.target)) near.add(e.target);
      if (picked.has(e.target) && !picked.has(e.source)) near.add(e.source);
    }
    return near;
  }, [edges, selectedKey, props.focusFade]);

  // 输入没变的节点和连线沿用上一次的对象，React Flow 就不会重新渲染它们。
  const previousShownNodes = useRef<FlowNode[]>([]);
  const shownNodes = useMemo<FlowNode[]>(
    () => {
      const cache = new Map<string, { source: FlowNode; sides: NodeSides | undefined; look: string; shown: FlowNode }>();
      const result = nodes.map((n) => {
        const dim = distances ? dimFor(distances.get(n.id), settings.focus) : null;
        const glow = neighbors?.has(n.id)
          ? { boxShadow: "0 0 0 1px var(--rg-accent), 0 0 8px 1px color-mix(in srgb, var(--rg-accent) 45%, transparent)", borderRadius: 6 }
          : null;
        const preselected = preselectedNodeId === n.id;
        const look = `${lookOf(dim)}:${glow ? 1 : 0}:${preselected ? 1 : 0}`;
        const previous = nodeCache.current.get(n.id);
        const currentSides = shownRouting.sides.get(n.id);
        const sides = previous && sameNodeSides(previous.sides, currentSides)
          ? previous.sides
          : currentSides;
        const dataUnchanged =
          nodeContentUnchanged(previous, n.data, sides) &&
          previous?.shown.data.preselected === preselected;
        const shown =
          previous &&
          previous.source === n &&
          previous.sides === sides &&
          previous.look === look
            ? previous.shown
            : {
                ...n,
                style: dim
                  ? { ...n.style, opacity: dim.opacity, filter: dimFilter(dim) }
                  : glow
                    ? { ...n.style, ...glow }
                    : n.style,
                // 拖动只改变位置。复用内容 data，memo 节点就只会更新外层
                // transform，不会重新渲染标题、标签和所有子组件。
                data: dataUnchanged
                  ? previous!.shown.data
                  : { ...n.data, sides, preselected },
              };
        cache.set(n.id, { source: n, sides, look, shown });
        return shown;
      });
      nodeCache.current = cache;
      previousShownNodes.current = reuseItems(previousShownNodes.current, result);
      return previousShownNodes.current;
    },
    [
      nodes,
      shownRouting.sides,
      distances,
      settings.focus,
      neighbors,
      preselectedNodeId,
    ],
  );
  const edgeById = useMemo(() => new Map(edges.map((e) => [e.id, e])), [edges]);
  const previousShownEdges = useRef<FlowEdge[]>([]);
  const shownEdges = useMemo<FlowEdge[]>(
    () => {
      const cache = new Map<string, { source: FlowEdge; route: EdgeRoute | undefined; look: string; shown: FlowEdge }>();
      const result = edges.map((e) => {
        const stableRoute = shownRouting.edges.get(e.id);
        const liveRoute =
          movingNodes !== null &&
          (movingNodes.has(e.source) || movingNodes.has(e.target));
        const route = stableRoute;
        const dim = distances
          ? dimFor(edgeDistance(distances, e.source, e.target), settings.focus)
          : undefined;
        // 主干上的关系名只标在其中一条线上；聚焦时按这根主干里最近的一条线显示，
        // 否则恰好由一条淡掉的线来标时，关系名就跟着看不见了。
        const labelDim =
          distances && stableRoute?.labelBundle
            ? dimFor(
                Math.min(
                  ...stableRoute.labelBundle.map((id) => {
                    const other = edgeById.get(id);
                    return other
                      ? (edgeDistance(distances, other.source, other.target) ?? Infinity)
                      : Infinity;
                  }),
                ),
                settings.focus,
              )
            : dim;
        const look = `${lookOf(dim)}:${lookOf(labelDim)}:${liveRoute ? 1 : 0}:${settings.canvas.edgeWidth}:${animateLayout ? animationSignal : 0}:${props.gpuOptimization ? 1 : 0}`;
        const previous = edgeCache.current.get(e.id);
        const shown: FlowEdge = previous && previous.source === e && previous.route === route && previous.look === look ? previous.shown : {
          ...e,
          // React Flow 要求连线指向存在的连接点；实际起止坐标由 RoutedEdge 决定。
          sourceHandle: stableRoute?.sourceSide ?? "bottom",
          targetHandle: stableRoute?.targetSide ?? "top",
          data: {
            relation: e.data?.relation ?? "",
            pinnedSource: e.data?.pinnedSource ?? null,
            pinnedTarget: e.data?.pinnedTarget ?? null,
            route,
            liveRoute,
            dim,
            labelDim,
            animateLayout,
            layoutRevision: animationSignal,
            gpuEdges: props.gpuOptimization === true,
          },
        };
        cache.set(e.id, { source: e, route, look, shown });
        return shown;
      });
      edgeCache.current = cache;
      previousShownEdges.current = reuseItems(previousShownEdges.current, result);
      return previousShownEdges.current;
    },
    [
      edges,
      edgeById,
      shownRouting.edges,
      distances,
      settings.focus,
      settings.canvas.edgeWidth,
      movingNodes,
      animateLayout,
      animationSignal,
      props.gpuOptimization,
    ],
  );

  const lastFitSignal=useRef(props.fitSignal);
  useEffect(() => {
    if (props.fitSignal === lastFitSignal.current) return;
    lastFitSignal.current=props.fitSignal;
    // 等新位置渲染后再缩放。
    const timer = setTimeout(() => void flow.fitView({ maxZoom: 1, padding: 0.2, duration: 300 }), 50);
    return () => clearTimeout(timer);
  }, [props.fitSignal, flow]);

  // 内容和选择一起同步，新增节点也在第一次显示时选中。保留测量尺寸和拖动中的位置。
  useLayoutEffect(() => {
    const selected = new Set(props.selectedNodes);
    setNodes((previous) => {
      const byId = new Map(previous.map((n) => [n.id, n]));
      const nextNodes = flowNodes.map((next) => {
        const old = byId.get(next.id);
        const position = old && (draggingRef.current ||
          (old.position.x === next.position.x && old.position.y === next.position.y))
          ? old.position
          : next.position;
        const isSelected = selected.has(next.id);
        if (old && old.data === next.data && old.position === position &&
            old.hidden === next.hidden && Boolean(old.selected) === isSelected) return old;
        return { ...old, ...next, position, selected: isSelected };
      });
      return previous.length === nextNodes.length &&
        nextNodes.every((node, index) => node === previous[index]) ? previous : nextNodes;
    });
  }, [flowNodes, props.selectedNodes, setNodes]);

  useLayoutEffect(() => {
    setEdges((previous) => {
      const byId = new Map(previous.map((edge) => [edge.id, edge]));
      const nextEdges = flowEdges.map((edge) => {
        const old = byId.get(edge.id);
        const selected = edge.id === props.selectedEdge;
        return old && old.data === edge.data && Boolean(old.selected) === selected
          ? old
          : { ...edge, selected };
      });
      return previous.length === nextEdges.length &&
        nextEdges.every((edge, index) => edge === previous[index]) ? previous : nextEdges;
    });
  }, [flowEdges, props.selectedEdge, setEdges]);

  useEffect(() => {
    if (!focusNodeId) return;
    const node = flowNodes.find((n) => n.id === focusNodeId);
    if (!node) return;
    void flow.setCenter(node.position.x + 90, node.position.y + 30, {
      zoom: 1,
      duration: 300,
    });
    onFocused();
  }, [focusNodeId, flowNodes, flow, onFocused]);

  titleEdit.done = props.onTitleEdited ?? (() => undefined);
  titleEdit.followUp = props.titleFollowUp ?? (() => null);
  useLayoutEffect(() => {
    titleEdit.selectAll = props.selectTitleOnEdit ?? false;
    titleEdit.set(props.editingNodeId ?? null);
  }, [props.editingNodeId, props.selectTitleOnEdit]);
  useEffect(() => () => titleEdit.set(null), []);

  // 连线不必对准对面的小圆点：松手时只要落在另一个节点上就连上，连接面由走线自动决定。
  const onConnectEnd = useCallback<OnConnectEnd>(
    (event, state) => {
      if (state.isValid || !state.fromNode) return;
      const { clientX, clientY } = dragPoint(event);
      const targetId = document
        .elementFromPoint(clientX, clientY)
        ?.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      if (!targetId || targetId === state.fromNode.id) return;
      props.onConnect(state.fromNode.id, targetId, state.fromHandle?.id, null);
    },
    [props.onConnect],
  );

  const onConnect = useCallback(
    (connection: Connection) =>
      props.onConnect(
        connection.source,
        connection.target,
        connection.sourceHandle,
        connection.targetHandle,
      ),
    [props.onConnect],
  );

  // 必须是稳定的函数：React Flow 在回调变化时也会触发一次选择事件，
  // 否则每次渲染都会把右侧面板切回详情、清掉定位结果。
  const onSelectionChange = useCallback(
    ({ nodes: selected, edges: selectedEdges }: OnSelectionChangeParams) => {
      const ids = selected.map((node) => node.id);
      const edge = selectedEdges[0]?.id ?? null;
      const current = selection.current;
      const actualNodes = flow.getNodes().filter((node) => node.selected).map((node) => node.id);
      const actualEdge = flow.getEdges().find((item) => item.selected)?.id ?? null;
      // React Flow 的 effect 可能带着上一轮快照回传，先核对当前 store。
      if (actualEdge !== edge || !sameNodeSelection(actualNodes, ids)) return;
      if (current.edge === edge && sameNodeSelection(current.nodes, ids)) {
        current.pending = false;
        return;
      }
      if (current.pending) return;
      notifySelection(ids, edge);
    },
    [flow, notifySelection],
  );

  // 悬停预览：停留一小会儿才出现，拖动、平移、缩放或离开节点时消失。
  const previewMode = settings.dev.hoverPreview;
  const [hover, setHover] = useState<{
    nodeId: string;
    anchor: { left: number; right: number; top: number };
  } | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endHover = useCallback(() => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
    setHover(null);
  }, []);
  const startHover = useCallback((event: React.MouseEvent, nodeId: string) => {
    if (draggingRef.current) return;
    if (previewMode === "off") return;
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node || !previewTarget(node, graph)) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(
      () => setHover({ nodeId, anchor: { left: rect.left, right: rect.right, top: rect.top } }),
      HOVER_DELAY,
    );
  }, [graph, previewMode]);
  const onNodeMouseEnter = useCallback(
    (event: React.MouseEvent, node: FlowNode) => startHover(event, node.id),
    [startHover],
  );
  useEffect(() => endHover, [endHover]);
  const hoverTarget = useMemo(() => {
    const node = hover ? graph.nodes.find((n) => n.id === hover.nodeId) : undefined;
    return node ? previewTarget(node, graph) : null;
  }, [hover?.nodeId, graph]);

  const selectCanvasNodes = useCallback(
    (ids: string[]) => {
      const selected = new Set(ids);
      setNodes((previous) =>
        previous.map((node) => ({ ...node, selected: selected.has(node.id) })),
      );
      setEdges((previous) => previous.map((edge) => ({ ...edge, selected: false })));
      notifySelection(ids, null);
    },
    [notifySelection, setEdges, setNodes],
  );

  /** 画布键盘选择：Ctrl+A 全选，Enter 打开，Escape 清空。 */
  const handleCanvasKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement | null)?.closest("input, textarea, select")) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      event.stopPropagation();
      selectCanvasNodes(nodes.map((node) => node.id));
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      resetArrowSession();
      selectCanvasNodes([]);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const selected = nodes.find((node) => node.selected);
      if (selected) {
        event.preventDefault();
        event.stopPropagation();
        props.onActivateNode(selected.id);
      }
      return;
    }
  };

  const setArrowPreview = (nodeId: string | null) => {
    arrowPreview.current = nodeId;
    setPreselectedNodeId(nodeId);
  };

  const resetArrowGesture = () => {
    pressedArrowKeys.current.clear();
    setArrowPreview(null);
  };

  const resetArrowSession = () => {
    resetArrowGesture();
    navigationSelection.current = null;
    steerAnchorId.current = null;
    steerInitialDirection.current = null;
  };

  /** 阅览沿一级关系移动；编辑可到任意可见节点。 */
  const arrowNavigation = (anchorId: string) => {
    const size = (node: FlowNode) => ({
      width: node.measured?.width ?? DEFAULT_NODE_SIZE.width,
      height: node.measured?.height ?? DEFAULT_NODE_SIZE.height,
    });
    const candidates = props.focusFade
      ? adjacentNodeIds(edges, anchorId)
      : new Set(nodes.filter((node) => !node.hidden && node.id !== anchorId).map((node) => node.id));
    const navNodes = nodes.filter((node) => !node.hidden).map((node) => ({
      id: node.id,
      ...node.position,
      ...size(node),
    }));
    return { navNodes, candidates };
  };

  /** 转向模式：首键四向定位，随后相邻两键围绕锚点顺逆时针旋转。 */
  const steerArrowPreview = (key: ArrowKey): string | null => {
    const current =
      nodes.find((node) => node.id === navigationSelection.current) ??
      nodes.find((node) => node.selected) ??
      nodes.find((node) => !node.hidden);
    if (!current) return null;
    if (!steerAnchorId.current || !steerInitialDirection.current) {
      steerAnchorId.current = current.id;
      steerInitialDirection.current = key;
      const { navNodes, candidates } = arrowNavigation(current.id);
      const next = nextConnectedNodeInDirection(navNodes, current.id, key, candidates);
      return nodes.some((node) => node.selected) ? next : current.id;
    }
    const rotation = steeringTurn(steerInitialDirection.current, key);
    if (!rotation) return arrowPreview.current;
    const anchorId = steerAnchorId.current;
    const { navNodes, candidates } = arrowNavigation(anchorId);
    const previous = arrowPreview.current;
    if (!previous || previous === anchorId) {
      return nextConnectedNodeInDirection(navNodes, anchorId, key, candidates);
    }
    return nextAdjacentOnRing(navNodes, anchorId, previous, rotation, candidates);
  };

  const selectCanvasTarget = (nextId: string) => {
    navigationSelection.current = nextId;
    selectCanvasNodes([nextId]);
    // 选中的节点跑出视野时才移动画布，让它回到中间。
    const next = nodes.find((node) => node.id === nextId)!;
    const size = (node: FlowNode) => ({
      width: node.measured?.width ?? DEFAULT_NODE_SIZE.width,
      height: node.measured?.height ?? DEFAULT_NODE_SIZE.height,
    });
    const box = size(next);
    const center = {
      x: next.position.x + box.width / 2,
      y: next.position.y + box.height / 2,
    };
    const screen = flow.flowToScreenPosition(center);
    const rect = canvasElement.current?.getBoundingClientRect();
    if (
      rect &&
      (screen.x < rect.left + 80 ||
        screen.x > rect.right - 80 ||
        screen.y < rect.top + 60 ||
        screen.y > rect.bottom - 60)
    ) {
      void flow.setCenter(center.x, center.y, { zoom: flow.getZoom(), duration: 160 });
    }
  };

  /** 按住首键预选，相邻键逐次绕出发节点切换；全部松开才提交。 */
  const handleCanvasArrowCapture = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (
      (event.target as HTMLElement | null)?.closest(
        "input, textarea, select, [contenteditable='true']",
      )
    )
      return;
    if (!ARROW_KEYS.includes(event.key as ArrowKey) || nodes.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const key = event.key as ArrowKey;
    if (!props.focusFade && props.nudgeEnabled && event.shiftKey) {
      resetArrowSession();
      const selected = nodes.filter((node) => node.selected);
      if (selected.length === 0) return;
      const delta = ARROW_DELTAS[key];
      const moved = new Map(
        selected.map((node) => [
          node.id,
          {
            x: node.position.x + delta.x,
            y: node.position.y + delta.y,
          },
        ]),
      );
      setNodes((previous) =>
        previous.map((node) => {
          const position = moved.get(node.id);
          return position ? { ...node, position } : node;
        }),
      );
      props.onLayout(
        selected.map((node) => ({
          nodeId: node.id,
          ...moved.get(node.id)!,
        })),
        t("reason-nudge-nodes"),
      );
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!event.repeat && !pressedArrowKeys.current.has(key)) {
      pressedArrowKeys.current.add(key);
      setArrowPreview(steerArrowPreview(key));
    }
  };

  const handleCanvasArrowRelease = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (
      (event.target as HTMLElement | null)?.closest(
        "input, textarea, select, [contenteditable='true']",
      )
    )
      return;
    if (!ARROW_KEYS.includes(event.key as ArrowKey)) return;
    event.preventDefault();
    event.stopPropagation();
    const key = event.key as ArrowKey;
    if (!pressedArrowKeys.current.has(key)) return;
    pressedArrowKeys.current.delete(key);
    if (pressedArrowKeys.current.size > 0) return;
    const target = arrowPreview.current;
    resetArrowSession();
    if (target && nodes.some((node) => node.id === target && !node.hidden)) selectCanvasTarget(target);
  };

  const cancelLayerDragFrame = useCallback(() => {
    if (layerDragFrame.current !== null) {
      cancelAnimationFrame(layerDragFrame.current);
    }
    layerDragFrame.current = null;
    layerDragPoint.current = null;
  }, []);
  useEffect(() => cancelLayerDragFrame, [cancelLayerDragFrame]);

  const onNodeDragStart = useCallback(
    (
      _event: MouseEvent | TouchEvent,
      node: FlowNode,
    ) => {
      dragAnchorId.current = node.id;
      snappedPositions.current.clear();
      // 在按下时保留抓取前的位置。单击不会进入实际拖动。
      dragOrigin.current = {
        positions: new Map(
          nodesRef.current.map((n) => [n.id, { ...n.position }]),
        ),
        viewport: flow.getViewport(),
      };
    },
    [flow],
  );

  const onNodeDrag = useCallback(
    (event: MouseEvent | TouchEvent, _node: FlowNode, dragged: FlowNode[]) => {
      if (!draggingRef.current) {
        setEndedAnimationSignal(animationSignal);
        liveBoxes.current = null;
        const moving = new Set(dragged.map((item) => item.id));
        const originalBoxes = boxesOf(nodesRef.current);
        for (const id of moving) {
          const box = originalBoxes.get(id);
          const position = dragOrigin.current?.positions.get(id);
          if (box && position) Object.assign(box, position);
        }
        dragRouteRefresh.current = {
          moving,
          scope: null,
          connections: "",
          geometry: "",
          stableSince: performance.now(),
          checked: new Set(),
        };
        obstacleDrag.current = new ObstacleDragScope(
          moving, originalBoxes,
          sampleObstaclePath ?? ((route) => sampleRoutePath(route, settings.canvas.curvature, 24)),
        );
        draggingRef.current = true;
        endHover();
        cancelLayerDragFrame();
        layerDragWasOutside.current = false;
        dragCanvasRect.current = canvasElement.current?.getBoundingClientRect() ?? null;
        setMovingNodes(moving);
      }
      const notifyLayerDrag = props.onLayerDrag;
      if (!notifyLayerDrag) return;
      const point = dragPoint(event);
      const rect = dragCanvasRect.current;
      const inside =
        rect &&
        point.clientX >= rect.left &&
        point.clientX <= rect.right &&
        point.clientY >= rect.top &&
        point.clientY <= rect.bottom;
      if (inside) {
        cancelLayerDragFrame();
        // 从侧栏重新进入画布时清掉上一次的投放高亮，只检测这一次。
        if (layerDragWasOutside.current) {
          layerDragWasOutside.current = false;
          notifyLayerDrag(point.clientX, point.clientY);
        }
        return;
      }
      layerDragWasOutside.current = true;
      layerDragPoint.current = { x: point.clientX, y: point.clientY };
      if (layerDragFrame.current !== null) return;
      layerDragFrame.current = requestAnimationFrame(() => {
        layerDragFrame.current = null;
        const latest = layerDragPoint.current;
        layerDragPoint.current = null;
        if (latest) notifyLayerDrag(latest.x, latest.y);
      });
    },
    [animationSignal, cancelLayerDragFrame, endHover, props.onLayerDrag, sampleObstaclePath, settings.canvas.curvature],
  );

  const onNodeDragStop = useCallback(
    (
      event: MouseEvent | TouchEvent,
      _node: FlowNode,
      moved: FlowNode[],
    ) => {
      const origin = dragOrigin.current;
      dragOrigin.current = null;
      dragAnchorId.current = null;
      if (!draggingRef.current) return;
      cancelLayerDragFrame();
      draggingRef.current = false;
      obstacleDrag.current = null;
      layerDragWasOutside.current = false;
      const point = dragPoint(event);
      const rect = dragCanvasRect.current;
      dragCanvasRect.current = null;
      if (latestRouting.current) setRouting(latestRouting.current);
      setMovingNodes(null);
      const outside =
        rect &&
        (point.clientX < rect.left ||
          point.clientX > rect.right ||
          point.clientY < rect.top ||
          point.clientY > rect.bottom);
      const shared = props.onLayerDrop?.(
        moved.map((n) => n.id),
        point.clientX,
        point.clientY,
      );
      if (outside || shared) {
        dragRouteRefresh.current = null;
        // 侧栏不是画布落点：只处理图层穿透，不保存拖出画布的位置。
        const original =
          origin?.positions ??
          new Map(flow.getNodes().map((n) => [n.id, n.position]));
        const movedIds = new Set(moved.map((n) => n.id));
        setNodes((current) =>
          current.map((n) =>
            movedIds.has(n.id) && original.has(n.id)
              ? { ...n, position: original.get(n.id)! }
              : n,
          ),
        );
        if (origin) void flow.setViewport(origin.viewport, { duration: 140 });
        return;
      }
      // 开着磁铁时保存吸附后的位置；React Flow 回调里带的是吸附前的指针位置。
      const snapped = snapGapRef.current > 0 ? snappedPositions.current : null;
      props.onLayout(
        moved.map((n) => ({ nodeId: n.id, ...(snapped?.get(n.id) ?? { x: n.position.x, y: n.position.y }) })),
        t("reason-move-nodes"),
      );
    },
    [
      cancelLayerDragFrame,
      flow,
      props.onLayerDrop,
      props.onLayout,
      setNodes,
    ],
  );

  const onNodeDoubleClick = useCallback(
    (_event: React.MouseEvent, node: FlowNode) => props.onActivateNode(node.id),
    [props.onActivateNode],
  );

  const onPaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      event.preventDefault();
      props.onContextMenu(
        {
          kind: "pane",
          position: flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
        },
        event.clientX,
        event.clientY,
      );
    },
    [flow, props.onContextMenu],
  );

  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: FlowNode) => {
      event.preventDefault();
      // 右键没选中的节点时先选中它，详情和菜单说的是同一个节点。
      if (!node.selected) {
        setNodes((previous) =>
          previous.map((n) => ({ ...n, selected: n.id === node.id })),
        );
        setEdges((previous) => previous.map((e) => ({ ...e, selected: false })));
        notifySelection([node.id], null);
      }
      const selected = flow
        .getNodes()
        .filter((n) => n.selected)
        .map((n) => n.id);
      props.onContextMenu(
        node.selected && selected.length > 1
          ? { kind: "selection", nodeIds: selected }
          : { kind: "node", nodeId: node.id },
        event.clientX,
        event.clientY,
      );
    },
    [flow, props.onContextMenu, notifySelection, setEdges, setNodes],
  );

  const onSelectionContextMenu = useCallback(
    (event: React.MouseEvent, selected: FlowNode[]) => {
      event.preventDefault();
      props.onContextMenu(
        { kind: "selection", nodeIds: selected.map((n) => n.id) },
        event.clientX,
        event.clientY,
      );
    },
    [props.onContextMenu],
  );

  const onEdgeContextMenu = useCallback(
    (event: React.MouseEvent, edge: FlowEdge) => {
      event.preventDefault();
      if (edge.selectable === false) return;
      if (!edge.selected) {
        setEdges((previous) =>
          previous.map((e) => ({ ...e, selected: e.id === edge.id })),
        );
        setNodes((previous) => previous.map((n) => ({ ...n, selected: false })));
        notifySelection([], edge.id);
      }
      // 主干右键传递整束及每条线各自的端点，分支右键仍只操作单线。
      const route = routingRef.current?.edges.get(edge.id);
      const at = flow.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      const near = (
        a?: { x: number; y: number },
        b?: { x: number; y: number },
      ) => (a && b ? segmentDistance(at, a, b) : Infinity);
      const fromSource = near(
        { x: route?.sourceX ?? 0, y: route?.sourceY ?? 0 },
        route?.sourceJunction,
      );
      const fromTarget = near(
        { x: route?.targetX ?? 0, y: route?.targetY ?? 0 },
        route?.targetJunction,
      );
      const bundle =
        Math.min(fromSource, fromTarget) < 12
          ? fromSource <= fromTarget
            ? route?.sourceBundle
            : route?.targetBundle
          : undefined;
      props.onContextMenu(
        { kind: "edge", edgeId: edge.id, sourceSide:route?.sourceSide, targetSide:route?.targetSide, ...(bundle && bundle.length > 1 ? { bundle, bundleSides:Object.fromEntries(bundle.flatMap(id=>{const r=routingRef.current?.edges.get(id);return r?[[id,{sourceSide:r.sourceSide,targetSide:r.targetSide}]]:[];})) } : {}) },
        event.clientX,
        event.clientY,
      );
    },
    [flow, props.onContextMenu, notifySelection, setEdges, setNodes],
  );

  // 初始视口只在挂载时用一次。fitView 这个属性之后再变成 true，React Flow 会重新适配视图，
  // 换主图层时画面就跳了。
  const [initialViewport] = useState(props.viewport);
  // 画布自己的平移缩放会经 onViewport 原样传回来，这里不动。外部改了视口（比如刚离开平铺时
  // 补写的最后一帧）才跟上，切模式时不丢位置。
  const externalViewport = props.viewport;
  const emittedViewports = useRef(new WeakSet<object>());
  useEffect(() => {
    if (!externalViewport || emittedViewports.current.has(externalViewport)) return;
    const current = flow.getViewport();
    if (
      Math.abs(current.x - externalViewport.x) > 0.01 ||
      Math.abs(current.y - externalViewport.y) > 0.01 ||
      Math.abs(current.zoom - externalViewport.zoom) > 1e-6
    )
      void flow.setViewport(externalViewport);
  }, [externalViewport, flow]);
  const onViewportChange = useCallback(
    (
      _event: MouseEvent | TouchEvent | null,
      viewport: { x: number; y: number; zoom: number },
    ) => {
      emittedViewports.current.add(viewport);
      props.onViewport?.(viewport);
    },
    [props.onViewport],
  );

  return (
    <>
    {hover && hoverTarget && previewMode !== "off" && movingNodes === null && (
      <HoverPreviewCard target={hoverTarget} graph={graph} anchor={hover.anchor} mode={previewMode} />
    )}
    <div
      className={
        [
          animateLayout ? "rg-canvas-layout-animating" : "",
          draggingNode && props.gpuOptimization ? "rg-gpu-dragging" : "",
        ]
          .filter(Boolean)
          .join(" ") || undefined
      }
      data-keyboard-region="canvas"
      data-view-mode={props.focusFade ? "read" : "edit"}
      data-snap-grid={snapGap > 0 ? snapGap : undefined}
      tabIndex={0}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        outline: "none",
        // 关系名的底色跟着画布底色走。
        ["--xy-background-color" as string]: gridLook(settings).background,
      }}
      onKeyDown={handleCanvasKeyDown}
      onKeyDownCapture={handleCanvasArrowCapture}
      onKeyUpCapture={handleCanvasArrowRelease}
      onBlur={resetArrowSession}
      onPointerDownCapture={(event) => {
        resetArrowSession();
        const target = event.target as HTMLElement;
        if (
          !target.closest(
            "button, input, select, textarea, .react-flow__controls, .react-flow__minimap",
          )
        ) {
          event.currentTarget.focus({ preventScroll: true });
        }
      }}
    >
    {props.gpuOptimization && (
      <GpuEdgeLayer
        edges={shownEdges}
        edgeStyle={settings.canvas.edgeStyle}
        edgeWidth={settings.canvas.edgeWidth}
        curvature={settings.canvas.curvature}
      />
    )}
    <ReactFlow
      ref={canvasElement}
      onPointerMove={event=>props.onPointerPosition?.({x:event.clientX,y:event.clientY})}
      nodesDraggable={!panHeld && !props.quickConnect}
      // 以按下位置为锚点，避免第一条快速 move 丢失位移。
      nodeDragThreshold={0}
      panOnDrag={panHeld ? [0] : false}
      panActivationKeyCode="Control"
      selectionOnDrag={!panHeld}
      autoPanOnNodeDrag={false}
      autoPanOnSelection={false}
      style={props.gpuOptimization ? { backgroundColor: "transparent" } : undefined}
      nodes={shownNodes}
      edges={shownEdges}
      onNodeMouseEnter={onNodeMouseEnter}
      onNodeMouseLeave={endHover}
      onNodeDragStart={onNodeDragStart}
      onNodeDrag={onNodeDrag}
      onMoveStart={endHover}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      connectionMode={ConnectionMode.Loose}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      onConnectEnd={onConnectEnd}
      connectionRadius={48}
      onSelectionChange={onSelectionChange}
      onNodeDragStop={onNodeDragStop}
      onNodeDoubleClick={onNodeDoubleClick}
      onPaneContextMenu={onPaneContextMenu}
      onNodeContextMenu={onNodeContextMenu}
      onSelectionContextMenu={onSelectionContextMenu}
      onEdgeContextMenu={onEdgeContextMenu}
      deleteKeyCode={null}
      // 普通拖动框选；Ctrl 拖动平移，两种阅览模式一致。
      selectionKeyCode={null}
      multiSelectionKeyCode={SELECTION_MODIFIER_KEYS}
      selectionMode={SelectionMode.Partial}
      onSelectionStart={endHover}
      defaultViewport={initialViewport}
      onMove={onViewportChange}
      onMoveEnd={onViewportChange}
      fitView={!initialViewport}
      fitViewOptions={FIT_VIEW_OPTIONS}
      colorMode="system"
      minZoom={0.1}
    >
      <CanvasGrid />
      <Controls />
      {/* MiniMap 会订阅每个节点位置；拖动期间暂停，松手后直接恢复。 */}
      {settings.canvas.minimap && !draggingNode && <MiniMap pannable zoomable />}
    </ReactFlow>
    </div>
    </>
  );
}

/** 二维画布的背景：和多图层视图同一个组件，跟着视口平移缩放。 */
function CanvasGrid(): ReactNode {
  const viewport = useViewport();
  return <GridBackground viewport={viewport} />;
}

/** 鼠标停多久才出现预览（毫秒）。太短的话划过节点也会弹出来。 */
const HOVER_DELAY = 450;

export function Canvas(props: CanvasProps): ReactNode {
  return (
    // 切换项目时重新挂载，让 fitView 生效。
    <ReactFlowProvider key={props.graph.project.id}>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}
