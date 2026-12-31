import { arrowTriangle, endDirection, insetSegment } from "../domain/arrowGeometry";
import { dimFor, dimFilter, focusDistances, edgeDistance } from "../domain/focusDim";
import { gridStep } from "../domain/gridSnap";
import { wheelZoomFactor } from "./wheelZoom";
import type { CanvasMenuTarget } from "./Canvas";
import type { LayerOverviewMode, LayerViewport } from "../domain/layerViews";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { canvasEdges } from "../domain/graph";
import { layersFor, projectLayer } from "../domain/layers";
import { relationColor } from "../domain/relationTypes";
import type { ProjectGraph } from "../shared/api";
import { GridBackground } from "./GridBackground";
import { nodeSize } from "./nodeSizes";
import { useSettings, useNodeTypes } from "./settings";
import { t } from "./l10n";

interface Camera {
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panY: number;
}
interface Projected {
  x: number;
  y: number;
  depth: number;
}
type Projection = (wx: number, wy: number, index: number) => Projected;
const HOME: Camera = { yaw: -0.5, pitch: 0.9, zoom: 1, panX: 0, panY: 0 };
const PLANE = 520; // 每层平面在世界坐标里的最大边长
const GAP_MIN = 40,
  GAP_MAX = 360,
  GAP_HOME = 150;
const TRANSITION_MS = 280;
/** 一屏里圆点超过这个数就只在悬停时显示名称，文字太多既看不清也拖慢每一帧。 */
const LABEL_LIMIT = 260;
const clampZoom = (zoom: number) => Math.max(0.1, Math.min(2, zoom));
const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

const floating: CSSProperties = {
  position: "absolute",
  background: "var(--rg-bg)",
  border: "1px solid var(--rg-border)",
  borderRadius: 8,
  boxShadow: "0 2px 8px rgba(0,0,0,0.08)",
};
const segBtn = (on: boolean): CSSProperties => ({
  border: "none",
  borderRadius: 6,
  padding: "3px 10px",
  fontSize: 12,
  cursor: "pointer",
  background: on ? "var(--rg-accent)" : "transparent",
  color: on ? "#fff" : "var(--rg-text)",
});

/** 竖向滑条：放在视图右侧，拖动或滚轮调节层距。 */
function VerticalSlider({
  value,
  min,
  max,
  onChange,
  label,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  label: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const set = (clientY: number) => {
    const r = track.current!.getBoundingClientRect();
    const f = 1 - Math.min(1, Math.max(0, (clientY - r.top) / r.height));
    onChange(Math.round(min + f * (max - min)));
  };
  const f = (value - min) / (max - min);
  return (
    <div
      data-testid="layer-gap"
      style={{
        ...floating,
        right: 12,
        top: "50%",
        transform: "translateY(-50%)",
        padding: "10px 8px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 8,
        userSelect: "none",
      }}
    >
      <span
        style={{ fontSize: 11, color: "var(--rg-muted)", writingMode: "vertical-rl" }}
      >
        {label}
      </span>
      <div
        ref={track}
        role="slider"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-orientation="vertical"
        tabIndex={0}
        style={{
          position: "relative",
          width: 18,
          height: 180,
          cursor: "ns-resize",
          touchAction: "none",
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          set(e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) set(e.clientY);
        }}
        onWheel={(e) => {
          e.stopPropagation();
          onChange(Math.min(max, Math.max(min, value - Math.sign(e.deltaY) * 10)));
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") onChange(Math.min(max, value + 10));
          if (e.key === "ArrowDown") onChange(Math.max(min, value - 10));
        }}
      >
        <div
          style={{
            position: "absolute",
            left: 7,
            top: 0,
            bottom: 0,
            width: 4,
            borderRadius: 2,
            background: "var(--rg-border)",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 7,
            bottom: 0,
            width: 4,
            height: `${f * 100}%`,
            borderRadius: 2,
            background: "var(--rg-accent)",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 2,
            bottom: `calc(${f * 100}% - 7px)`,
            width: 14,
            height: 14,
            borderRadius: "50%",
            background: "var(--rg-bg)",
            border: "2px solid var(--rg-accent)",
            boxSizing: "border-box",
          }}
        />
      </div>
    </div>
  );
}

/**
 * 多图层视图：平铺和总览是同一批图层的两种展开方式。
 * 平铺用主图层的二维视口（和编辑和阅览同一个），其他图层排在它周围；
 * 总览把各层叠起来，正交投影。穿透节点在各层的副本用直线连起来，只是画出来，不是业务关系。
 * 单击图层选它做主图层（留在当前视图），双击进入二维画布。
 */
export function LayerOverview({
  graph,
  activeLayerId,
  layerIds,
  hiddenTypes,
  mode,
  viewport,
  onViewport,
  fitSignal,
  onContextMenu,
  onOpen,
  onSelectLayer,
  selectedNodes,
  selectedEdge,
  onSelectionChange,
  flushViewportRef,
}: {
  graph: ProjectGraph;
  activeLayerId?: string;
  layerIds: string[];
  hiddenTypes: string[];
  mode: LayerOverviewMode;
  viewport?: LayerViewport;
  onViewport: (viewport: LayerViewport) => void;
  fitSignal: number;
  onContextMenu: (
    target: CanvasMenuTarget,
    x: number,
    y: number,
    layerId?: string,
  ) => void;
  onSelectLayer: (layerId: string, viewport: LayerViewport) => void;
  onOpen: (layerId: string, nodeId?: string) => void;
  selectedNodes: string[];
  selectedEdge: string | null;
  onSelectionChange: (nodes: string[], edge: string | null) => void;
  flushViewportRef: { current: (() => void) | null };
}) {
  const flat = mode === "flat",
    space = !flat;
  const [cam, setCam] = useState<Camera>(HOME);
  const [gap, setGap] = useState(GAP_HOME);
  const lastFitSignal = useRef(fitSignal);
  const [hover, setHover] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; moved: number; pan: boolean } | null>(null);
  const cameraRef = useRef(cam);
  const pendingViewport = useRef<LayerViewport | null>(null);
  const onViewportRef = useRef(onViewport);
  onViewportRef.current = onViewport;
  const frame = useRef(0);
  const paintRef = useRef<() => void>(() => {});
  const idle = useRef(0);
  const commitRef = useRef<() => void>(() => {});
  const commit = () => {
    window.clearTimeout(idle.current);
    commitRef.current();
  };
  const commitLater = () => {
    window.clearTimeout(idle.current);
    idle.current = window.setTimeout(commit, 120);
  };
  const { settings } = useSettings();
  const types = useNodeTypes();
  const { gridGap, hideSelectedRelations, hiddenRelations } = settings.canvas;

  // 用带小数的实际尺寸：取整后的宽度会让“屏幕中心”偏零点几像素，滚轮缩放的锚点就跟着漂。
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize((old) =>
        old.w === r.width && old.h === r.height ? old : { w: r.width, h: r.height },
      );
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  /** 合并同一帧内的指针和滚轮事件，并始终从最新相机状态累积。 */
  const flushFrame = () => {
    frame.current = 0;
    paintRef.current();
    commitLater();
  };
  const scheduleFrame = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(flushFrame);
  };
  const nudge = (fn: (c: Camera) => Partial<Camera>) => {
    cameraRef.current = { ...cameraRef.current, ...fn(cameraRef.current) };
    spaceMoved.current = true;
    stopTransition();
    scheduleFrame();
  };

  const pick = layerIds.join("|");
  const planes = useMemo(
    () =>
      layersFor(graph)
        .layers.filter((layer) => layerIds.includes(layer.id))
        .map((layer) => ({ layer, graph: projectLayer(graph, layer.id, hiddenTypes) })),
    [graph, pick, hiddenTypes.join("|")],
  );
  const n = Math.max(1, planes.length);
  /** 圆点画在卡片的几何中心：二维画布量到过尺寸就用量到的。 */
  const centers = useMemo(
    () =>
      planes.map(
        ({ graph: g }) =>
          new Map(
            g.layout.map((p) => {
              const s = nodeSize(p.nodeId);
              return [p.nodeId, { x: p.x + s.width / 2, y: p.y + s.height / 2 }] as const;
            }),
          ),
      ),
    [planes],
  );
  const bounds = useMemo(() => {
    let minX = 0,
      maxX = 300,
      minY = 0,
      maxY = 200;
    for (const plane of planes)
      for (const point of plane.graph.layout) {
        minX = Math.min(minX, point.x);
        maxX = Math.max(maxX, point.x + 200);
        minY = Math.min(minY, point.y);
        maxY = Math.max(maxY, point.y + 60);
      }
    const s = PLANE / Math.max(maxX - minX, maxY - minY);
    return {
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      s,
      hw: ((maxX - minX) * s) / 2 + 30,
      hh: ((maxY - minY) * s) / 2 + 30,
    };
  }, [planes]);
  const cols = Math.ceil(Math.sqrt(n));
  // 平铺时相邻图层的间隔取网格间距的整数倍，每一层的内容都和背景网格对齐。
  const cell = useMemo(
    () => ({
      w: Math.ceil((bounds.hw * 2 + 60) / bounds.s / gridGap) * gridGap,
      h: Math.ceil((bounds.hh * 2 + 80) / bounds.s / gridGap) * gridGap,
    }),
    [bounds, gridGap],
  );
  // 适配缩放只随窗口和层数变化，旋转时不变，拖动才跟手。
  const flatFit = useMemo(() => {
    const rows = Math.ceil(n / cols);
    return (
      Math.min(size.w / (cols * cell.w * bounds.s), size.h / (rows * cell.h * bounds.s)) *
      0.92
    );
  }, [n, cols, cell, size.w, size.h, bounds]);
  const spaceFit = useMemo(() => {
    const r = Math.hypot(bounds.hw, bounds.hh),
      stack = ((n - 1) * gap) / 2;
    return (Math.min(size.w, size.h) * 0.46) / Math.max(r, stack + r * 0.6);
  }, [n, size.w, size.h, bounds, gap]);

  // 平铺和二维画布用同一个“画布坐标 → 屏幕”的变换。
  const fallbackZoom = Math.min(1, flatFit * bounds.s);
  const primaryIndex = Math.max(
    0,
    planes.findIndex((p) => p.layer.id === activeLayerId),
  );
  // 适配视图：整片平铺居中。主图层在自己的格子里，其他图层按格子排在周围。
  const tileCenter = {
    x: bounds.cx + ((cols - 1) / 2 - (primaryIndex % cols)) * cell.w,
    y:
      bounds.cy +
      ((Math.ceil(n / cols) - 1) / 2 - Math.floor(primaryIndex / cols)) * cell.h,
  };
  const fallbackViewport = {
    x: size.w / 2 - tileCenter.x * fallbackZoom,
    y: size.h / 2 - tileCenter.y * fallbackZoom,
    zoom: fallbackZoom,
  };
  const sharedViewport = viewport ?? fallbackViewport;
  const viewportRef = useRef(sharedViewport);
  viewportRef.current = pendingViewport.current ?? sharedViewport;
  const moveViewport = (next: LayerViewport) => {
    viewportRef.current = next;
    pendingViewport.current = next;
    stopTransition();
    scheduleFrame();
  };
  const k = spaceFit * cam.zoom,
    ox = size.w / 2 + cam.panX,
    oy = size.h / 2 + cam.panY;
  const cosY = Math.cos(cam.yaw),
    sinY = Math.sin(cam.yaw),
    cosP = Math.cos(cam.pitch),
    sinP = Math.sin(cam.pitch);
  const flatProject = useCallback<Projection>(
    (wx, wy, index) => {
      const fx = ((index % cols) - (primaryIndex % cols)) * cell.w;
      const fy = (Math.floor(index / cols) - Math.floor(primaryIndex / cols)) * cell.h;
      return {
        x: sharedViewport.x + (wx / bounds.s + bounds.cx + fx) * sharedViewport.zoom,
        y: sharedViewport.y + (wy / bounds.s + bounds.cy + fy) * sharedViewport.zoom,
        depth: 0,
      };
    },
    [
      cols,
      primaryIndex,
      cell,
      bounds,
      sharedViewport.x,
      sharedViewport.y,
      sharedViewport.zoom,
    ],
  );
  const spaceProject = useCallback<Projection>(
    (wx, wy, index) => {
      const z = ((n - 1) / 2 - index) * gap; // 第一层（默认层）在最上面
      const u = wx * cosY - wy * sinY,
        v = wx * sinY + wy * cosY;
      return {
        x: ox + u * k,
        y: oy + (v * sinP - z * cosP) * k,
        depth: v * cosP + z * sinP,
      };
    },
    [n, gap, cosY, sinY, cosP, sinP, ox, oy, k],
  );
  const targetProject = flat ? flatProject : spaceProject;
  /** 总览里某一层换算成二维视口：图层中心留在屏幕上的同一点，缩放取当前的显示比例。 */
  const spaceProjection = (camera: Camera): Projection => {
    const scale = spaceFit * camera.zoom,
      cy = Math.cos(camera.yaw),
      sy = Math.sin(camera.yaw),
      cp = Math.cos(camera.pitch),
      sp = Math.sin(camera.pitch);
    const x = size.w / 2 + camera.panX,
      y = size.h / 2 + camera.panY;
    return (wx, wy, index) => {
      const z = ((n - 1) / 2 - index) * gap,
        u = wx * cy - wy * sy,
        v = wx * sy + wy * cy;
      return {
        x: x + u * scale,
        y: y + (v * sp - z * cp) * scale,
        depth: v * cp + z * sp,
      };
    };
  };
  const spaceViewport = (index: number): LayerViewport => {
    const center = spaceProjection(cameraRef.current)(0, 0, index),
      zoom = clampZoom(spaceFit * cameraRef.current.zoom * bounds.s);
    return { x: center.x - bounds.cx * zoom, y: center.y - bounds.cy * zoom, zoom };
  };
  commitRef.current = () => {
    setCam(cameraRef.current);
    const next = pendingViewport.current;
    pendingViewport.current = null;
    if (next) onViewportRef.current(next);
    else if (space && spaceMoved.current)
      onViewportRef.current(spaceViewport(primaryIndex));
  };
  // 背景网格：平铺就是二维视口；总览以图层堆的中心为基准，旋转时网格不动，平移缩放时跟着走。
  const spaceGrid = {
    zoom: clampZoom(k * bounds.s),
    x: ox - bounds.cx * clampZoom(k * bounds.s),
    y: oy - bounds.cy * clampZoom(k * bounds.s),
  };
  const targetGrid: LayerViewport = flat ? sharedViewport : spaceGrid;

  // 总览里动过相机之后，把主图层在屏幕上的位置记成它的二维视口：
  // 切到编辑和阅览或平铺时，这一层还在原来的地方。只是路过总览不会改视口。
  const spaceMoved = useRef(false);
  useLayoutEffect(() => {
    flushViewportRef.current = commit;
    return () => {
      flushViewportRef.current = null;
    };
  });
  useEffect(() => {
    if (space && spaceMoved.current) commitLater();
  }, [gap]);
  // 离开视图时把还没写出去的最后一帧补上，切模式不丢位置。
  useEffect(
    () => () => {
      if (frame.current) {
        cancelAnimationFrame(frame.current);
        frame.current = 0;
      }
      commit();
    },
    [],
  );

  const resetView = () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    pendingViewport.current = null;
    if (space) {
      stopTransition();
      cameraRef.current = HOME;
      spaceMoved.current = true;
      setCam(HOME);
      setGap(GAP_HOME);
    } else moveViewport(fallbackViewport);
  };
  useEffect(() => {
    if (lastFitSignal.current === fitSignal) return;
    lastFitSignal.current = fitSignal;
    resetView();
  }, [fitSignal]);

  // 平铺 ↔ 总览：每个点从原来的屏幕位置移到新位置，图层平移、视角转动连成一个动作。
  // 终点始终取当前的目标投影，过渡途中视口更新也不会跳。
  const [transition, setTransition] = useState<{
    from: Projection;
    fromGrid: LayerViewport;
    progress: number;
  } | null>(null);
  const transitionRef = useRef(transition);
  const previousMode = useRef(mode);
  const displayedProject = useRef<Projection>(targetProject);
  const displayedGrid = useRef<LayerViewport>(targetGrid);
  const transitionFrame = useRef(0);
  const transitionOn = useRef(false);
  /** 过渡途中用户一动相机就交还控制，不和手抢。 */
  function stopTransition() {
    if (!transitionOn.current) return;
    transitionOn.current = false;
    transitionRef.current = null;
    cancelAnimationFrame(transitionFrame.current);
    setTransition(null);
  }
  const eased = transition
    ? transition.progress * transition.progress * (3 - 2 * transition.progress)
    : 1;
  const project = useCallback<Projection>(
    (wx, wy, index) => {
      const to = targetProject(wx, wy, index);
      if (!transition) return to;
      const from = transition.from(wx, wy, index);
      return {
        x: from.x + (to.x - from.x) * eased,
        y: from.y + (to.y - from.y) * eased,
        depth: from.depth + (to.depth - from.depth) * eased,
      };
    },
    [targetProject, transition, eased],
  );
  const grid: LayerViewport = transition
    ? {
        x: transition.fromGrid.x + (targetGrid.x - transition.fromGrid.x) * eased,
        y: transition.fromGrid.y + (targetGrid.y - transition.fromGrid.y) * eased,
        zoom:
          transition.fromGrid.zoom + (targetGrid.zoom - transition.fromGrid.zoom) * eased,
      }
    : targetGrid;
  useLayoutEffect(() => {
    const before = previousMode.current;
    previousMode.current = mode;
    if (before === mode) return;
    cancelAnimationFrame(transitionFrame.current);
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (reducedMotion?.matches) {
      transitionOn.current = false;
      transitionRef.current = null;
      setTransition(null);
      return;
    }
    // 起点取屏幕上此刻画着的样子：过渡到一半又切回去时从半路接着走，不跳回起点。
    const from = displayedProject.current,
      fromGrid = displayedGrid.current;
    const started = performance.now();
    transitionOn.current = true;
    transitionRef.current = { from, fromGrid, progress: 0 };
    setTransition(transitionRef.current);
    const animate = (now: number) => {
      const progress = Math.min(1, (now - started) / TRANSITION_MS);
      if (progress < 1) {
        transitionRef.current = { from, fromGrid, progress };
        paintRef.current();
        transitionFrame.current = requestAnimationFrame(animate);
      } else {
        transitionOn.current = false;
        transitionRef.current = null;
        setTransition(null);
        paintRef.current();
      }
    };
    transitionFrame.current = requestAnimationFrame(animate);
    const stopForReducedMotion = () => {
      if (reducedMotion?.matches) stopTransition();
    };
    reducedMotion?.addEventListener("change", stopForReducedMotion);
    return () => {
      cancelAnimationFrame(transitionFrame.current);
      reducedMotion?.removeEventListener("change", stopForReducedMotion);
    };
  }, [mode]);
  useLayoutEffect(() => {
    displayedProject.current = project;
    displayedGrid.current = grid;
  });

  const unproject = (clientX: number, clientY: number, index: number) => {
    const rect = box.current!.getBoundingClientRect();
    const currentProjection = displayedProject.current;
    const origin = currentProjection(0, 0, index),
      ex = currentProjection(1, 0, index),
      ey = currentProjection(0, 1, index);
    const dx = clientX - rect.left - origin.x,
      dy = clientY - rect.top - origin.y;
    const ax = ex.x - origin.x,
      ay = ex.y - origin.y,
      bx = ey.x - origin.x,
      by = ey.y - origin.y;
    const det = ax * by - ay * bx;
    return {
      x: bounds.cx + (dx * by - dy * bx) / det / bounds.s,
      y: bounds.cy + (dy * ax - dx * ay) / det / bounds.s,
    };
  };
  // 只取决于图谱的数据在相机移动、悬停时保持不变。
  const geometry = useMemo(() => {
    const positions = centers.map(
      (layer) =>
        new Map(
          [...layer].map(([id, p]) => [
            id,
            { x: (p.x - bounds.cx) * bounds.s, y: (p.y - bounds.cy) * bounds.s },
          ]),
        ),
    );
    const copies = new Map<string, number[]>();
    planes.forEach(({ graph: g }, index) =>
      g.nodes.forEach((node) => {
        const indices = copies.get(node.id);
        if (indices) indices.push(index);
        else copies.set(node.id, [index]);
      }),
    );
    return {
      positions,
      copies,
      edges: planes.map(({ graph: g }) =>
        canvasEdges(g).filter((edge) => !hideSelectedRelations || !hiddenRelations.includes(edge.relation)),
      ),
      shared: [...copies].filter(([, indices]) => indices.length > 1),
    };
  }, [planes, centers, bounds, hideSelectedRelations, hiddenRelations]);
  const { copies } = geometry;
  const projected = useMemo(
    () =>
      geometry.positions.map((positions, index) => {
        const out = new Map<string, Projected>();
        for (const [id, p] of positions) out.set(id, project(p.x, p.y, index));
        return out;
      }),
    [geometry, project],
  );
  const at = (index: number, id: string) => projected[index]!.get(id) ?? null;
  const order = useMemo(
    () => planes.map((_, i) => i).sort((a, b) => (flat ? a - b : b - a)),
    [planes, flat],
  ); // 从下往上画
  // 离屏元素保留身份并隐藏，连续移动时复用 DOM，避免反复增删。
  const inView = (p: Projected) =>
    p.x > -40 && p.x < size.w + 40 && p.y > -30 && p.y < size.h + 30;
  const sameSideOut = (a: Projected, b: Projected) =>
    (a.x < 0 && b.x < 0) ||
    (a.x > size.w && b.x > size.w) ||
    (a.y < 0 && b.y < 0) ||
    (a.y > size.h && b.y > size.h);
  const labelZoom = flat ? sharedViewport.zoom * 1.2 : k;
  const totalCount = planes.reduce((sum, p) => sum + p.graph.nodes.length, 0);
  const showLabels = (labelZoom > 0.55 || n <= 2) && totalCount <= LABEL_LIMIT;
  const distances = useMemo(
    () =>
      settings.focus.enabled && selectedNodes.length
        ? focusDistances(geometry.edges.flat(), selectedNodes)
        : null,
    [geometry, selectedNodes, settings.focus],
  );
  const selected = new Set(selectedNodes);
  const selectNode = (index: number, id: string, extend: boolean) => {
    selectPlane(index);
    onSelectionChange(
      extend
        ? selected.has(id)
          ? selectedNodes.filter((node) => node !== id)
          : [...selectedNodes, id]
        : [id],
      null,
    );
  };
  // 相机帧只更新缓存的 SVG 元素。React 仅在图谱、设置或选择改变时提交场景。
  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const elements = new Map(
      Array.from(root.querySelectorAll<SVGElement>("[data-testid]")).map((element) => [
        element.dataset.testid!,
        element,
      ]),
    );
    const edgeElements = new Map(
      Array.from(root.querySelectorAll<SVGGElement>("[data-overview-edge]")).map(
        (element) => [element.dataset.overviewEdge!, element],
      ),
    );
    const layers = planes.map(({ layer, graph: g }, index) => ({
      index,
      face: elements.get(`overview-plane-face-${layer.id}`) as SVGPolygonElement,
      label: elements.get(`overview-label-${layer.id}`) as SVGGElement,
      nodes: g.nodes.map((node) => {
        const group = elements.get(`overview-node-${layer.id}-${node.id}`) as SVGGElement;
        return {
          id: node.id,
          group,
          circles: Array.from(group.querySelectorAll("circle")),
          text: group.querySelector("text")!,
        };
      }),
      edges: geometry.edges[index]!.map((edge) => ({
        edge,
        group: edgeElements.get(`${index}:${edge.id}`)!,
      })),
    }));
    const shared = geometry.shared.map(([id, indices]) => ({
      id,
      indices,
      element: elements.get(`overview-shared-${id}`) as SVGPolylineElement,
    }));
    const gridSvg = root.querySelector('[data-testid="grid-background"]')!;
    const pattern = gridSvg.querySelector("pattern")!,
      dot = pattern.querySelector("circle")!;
    let labels = showLabels;
    const paint = () => {
      const v = { ...viewportRef.current };
      const target: Projection = flat
        ? (wx, wy, index) => {
            return {
              x:
                v.x +
                (wx / bounds.s +
                  bounds.cx +
                  ((index % cols) - (primaryIndex % cols)) * cell.w) *
                  v.zoom,
              y:
                v.y +
                (wy / bounds.s +
                  bounds.cy +
                  (Math.floor(index / cols) - Math.floor(primaryIndex / cols)) * cell.h) *
                  v.zoom,
              depth: 0,
            };
          }
        : spaceProjection(cameraRef.current);
      const animation = transitionRef.current;
      const progress = animation
        ? animation.progress * animation.progress * (3 - 2 * animation.progress)
        : 1;
      const projection: Projection = animation
        ? (wx, wy, index) => {
            const from = animation.from(wx, wy, index),
              to = target(wx, wy, index);
            return {
              x: from.x + (to.x - from.x) * progress,
              y: from.y + (to.y - from.y) * progress,
              depth: from.depth + (to.depth - from.depth) * progress,
            };
          }
        : target;
      const points = geometry.positions.map((positions, index) => {
        const out = new Map<string, Projected>();
        for (const [id, p] of positions) out.set(id, projection(p.x, p.y, index));
        return out;
      });
      const currentZoom = flat
        ? viewportRef.current.zoom * 1.2
        : spaceFit * cameraRef.current.zoom;
      if (totalCount > LABEL_LIMIT) labels = false;
      else if (n <= 2 || currentZoom > 0.59) labels = true;
      else if (currentZoom < 0.51) labels = false;
      for (const layer of layers) {
        const corners = [
          [-bounds.hw, -bounds.hh],
          [bounds.hw, -bounds.hh],
          [bounds.hw, bounds.hh],
          [-bounds.hw, bounds.hh],
        ].map(([x, y]) => projection(x!, y!, layer.index));
        layer.face.setAttribute("points", corners.map((p) => `${p.x},${p.y}`).join(" "));
        const label =
          flat && !transitionOn.current
            ? corners[0]!
            : corners.reduce((a, b) => (b.x < a.x ? b : a));
        const rect = layer.label.querySelector("rect")!,
          text = layer.label.querySelector("text")!;
        rect.setAttribute("x", String(label.x - 4));
        rect.setAttribute("y", String(label.y - 26));
        text.setAttribute("x", String(label.x + 4));
        text.setAttribute("y", String(label.y - 12));
        const at = points[layer.index]!;
        for (const node of layer.nodes) {
          const p = at.get(node.id);
          if (!p) continue;
          const visible = inView(p);
          node.group.style.display = visible ? "" : "none";
          if (!visible) continue;
          for (const circle of node.circles) {
            circle.setAttribute("cx", String(p.x));
            circle.setAttribute("cy", String(p.y));
          }
          node.text.setAttribute("x", String(p.x + 13.5));
          node.text.setAttribute("y", String(p.y + 4));
          node.text.style.display =
            labels || hover === node.id || selected.has(node.id) ? "" : "none";
        }
        for (const { edge, group } of layer.edges) {
          const a = at.get(edge.source),
            b = at.get(edge.target);
          const visible = a && b && !sameSideOut(a, b);
          group.style.display = visible ? "" : "none";
          if (!a || !b || !visible) continue;
          const [start, end] = insetSegment(a, b, 8);
          const line = group.querySelector("line")!,
            arrow = group.querySelector("polygon")!;
          line.setAttribute("x1", String(start.x));
          line.setAttribute("y1", String(start.y));
          line.setAttribute("x2", String(end.x));
          line.setAttribute("y2", String(end.y));
          arrow.setAttribute(
            "points",
            arrowTriangle(end, endDirection([start, end]), 7)
              .map((p) => `${p.x},${p.y}`)
              .join(" "),
          );
        }
      }
      for (const { id, indices, element } of shared) {
        const pts = indices
          .map((index) => points[index]!.get(id))
          .filter((p): p is Projected => !!p);
        element.style.display =
          pts.length < 2 || pts.every((p, i) => i === 0 || sameSideOut(pts[i - 1]!, p))
            ? "none"
            : "";
        element.setAttribute("points", pts.map((p) => `${p.x},${p.y}`).join(" "));
      }
      const c = cameraRef.current,
        zoom = clampZoom(spaceFit * c.zoom * bounds.s);
      const targetGrid = flat
        ? viewportRef.current
        : {
            x: size.w / 2 + c.panX - bounds.cx * zoom,
            y: size.h / 2 + c.panY - bounds.cy * zoom,
            zoom,
          };
      const gridView = animation
        ? {
            x: animation.fromGrid.x + (targetGrid.x - animation.fromGrid.x) * progress,
            y: animation.fromGrid.y + (targetGrid.y - animation.fromGrid.y) * progress,
            zoom:
              animation.fromGrid.zoom +
              (targetGrid.zoom - animation.fromGrid.zoom) * progress,
          }
        : targetGrid;
      const step = gridStep(gridGap, gridView.zoom) * gridView.zoom,
        mod = (value: number) => ((value % step) + step) % step;
      pattern.setAttribute("x", String(mod(gridView.x) - step / 2));
      pattern.setAttribute("y", String(mod(gridView.y) - step / 2));
      pattern.setAttribute("width", String(step));
      pattern.setAttribute("height", String(step));
      dot.setAttribute("cx", String(step / 2));
      dot.setAttribute("cy", String(step / 2));
      dot.setAttribute(
        "r",
        String(Math.max(0.4, (settings.canvas.gridSize * gridView.zoom) / 2)),
      );
      displayedProject.current = projection;
      displayedGrid.current = gridView;
    };
    paintRef.current = paint;
    paint();
  });

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    drag.current = {
      x: e.clientX,
      y: e.clientY,
      moved: 0,
      pan: !space || e.button === 2 || e.button === 1 || e.shiftKey,
    };
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || !e.buttons) {
      drag.current = null;
      return;
    }
    const dx = e.clientX - d.x,
      dy = e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    d.moved += Math.abs(dx) + Math.abs(dy);
    if (d.moved < 3) return;
    // 真正拖动后才捕获指针，单击节点仍能命中节点。
    if (!e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.setPointerCapture(e.pointerId);
    if (!space) {
      const v = viewportRef.current;
      moveViewport({ ...v, x: v.x + dx, y: v.y + dy });
    } else if (d.pan) nudge((c) => ({ panX: c.panX + dx, panY: c.panY + dy }));
    // 用户确认过的方向：横向拖动 yaw 减、纵向拖动 pitch 加。不要改。
    else
      nudge((c) => ({
        yaw: c.yaw - dx * 0.01,
        pitch: Math.max(0.12, Math.min(Math.PI / 2 - 0.02, c.pitch + dy * 0.01)),
      }));
  };
  const endDrag = (e: PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    if (drag.current?.moved) commit();
    setTimeout(() => {
      drag.current = null;
    }, 0);
  };
  const onWheel = (e: globalThis.WheelEvent) => {
    e.preventDefault();
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    if (!space) {
      const v = viewportRef.current,
        z = clampZoom(v.zoom * wheelZoomFactor(e, isMac())),
        ratio = z / v.zoom;
      const x = e.clientX - r.left,
        y = e.clientY - r.top;
      moveViewport({ zoom: z, x: x - (x - v.x) * ratio, y: y - (y - v.y) * ratio });
      return;
    }
    const mx = e.clientX - r.left - size.w / 2,
      my = e.clientY - r.top - size.h / 2;
    nudge((c) => {
      const z = Math.max(0.2, Math.min(6, c.zoom * wheelZoomFactor(e, isMac())));
      const f = z / c.zoom;
      return { zoom: z, panX: mx - (mx - c.panX) * f, panY: my - (my - c.panY) * f };
    });
  };
  const wheelRef = useRef(onWheel);
  wheelRef.current = onWheel;
  useEffect(() => {
    const svg = box.current?.querySelector("svg[data-testid='layer-overview-svg']");
    if (!svg) return;
    const handler = (event: Event) => wheelRef.current(event as globalThis.WheelEvent);
    svg.addEventListener("wheel", handler, { passive: false });
    return () => svg.removeEventListener("wheel", handler);
  }, []);
  const clicked = () => (drag.current?.moved ?? 0) < 4;
  /** 这一层按现在屏幕上的位置换算出的二维视口：选它做主图层后，画面不动。 */
  const planeViewport = (index: number): LayerViewport => {
    if (space) return spaceViewport(index);
    const v = viewportRef.current;
    const fx = ((index % cols) - (primaryIndex % cols)) * cell.w,
      fy = (Math.floor(index / cols) - Math.floor(primaryIndex / cols)) * cell.h;
    return { x: v.x + fx * v.zoom, y: v.y + fy * v.zoom, zoom: v.zoom };
  };
  const selectPlane = (index: number) => {
    const plane = planes[index];
    if (!plane || plane.layer.id === activeLayerId) return;
    // 先把这一层实际的屏幕位置交出去，再换主图层，网格基准才不会跳。
    if (frame.current) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      setCam(cameraRef.current);
    }
    pendingViewport.current = null;
    const next = planeViewport(index);
    viewportRef.current = next;
    onSelectLayer(plane.layer.id, next);
  };
  /** 键盘：回车或空格选中这一层；已经是主图层时再按一次进入二维画布。 */
  const activatePlane = (index: number, nodeId?: string) => {
    const plane = planes[index];
    if (!plane) return;
    if (plane.layer.id === activeLayerId) onOpen(plane.layer.id, nodeId);
    else selectPlane(index);
  };
  const openMenu = (
    target: CanvasMenuTarget,
    e: { clientX: number; clientY: number },
    index: number,
  ) => {
    selectPlane(index);
    onContextMenu(target, e.clientX, e.clientY, planes[index]?.layer.id);
  };

  return (
    <section
      data-testid="layer-overview"
      data-mode={mode}
      data-keyboard-region="canvas"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          onSelectionChange([], null);
          e.stopPropagation();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
          e.preventDefault();
          onSelectionChange([...geometry.copies.keys()], null);
        }
      }}
      data-transition={transition ? "running" : undefined}
      ref={box}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        minHeight: 0,
        overflow: "hidden",
        isolation: "isolate",
      }}
    >
      <GridBackground viewport={grid} />
      <svg
        data-testid="layer-overview-svg"
        width={size.w}
        height={size.h}
        role="img"
        aria-label={t("layers-overview")}
        style={{
          display: "block",
          position: "relative",
          touchAction: "none",
          cursor: drag.current ? "grabbing" : "grab",
          userSelect: "none",
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!planes.length) return;
          openMenu(
            { kind: "pane", position: unproject(e.clientX, e.clientY, primaryIndex) },
            e,
            primaryIndex,
          );
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget && clicked()) onSelectionChange([], null);
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {order.map((index) => {
          const { layer, graph: g } = planes[index]!;
          const corners = [
            [-bounds.hw, -bounds.hh],
            [bounds.hw, -bounds.hh],
            [bounds.hw, bounds.hh],
            [-bounds.hw, bounds.hh],
          ].map(([x, y]) => project(x!, y!, index));
          const active = layer.id === activeLayerId;
          const title = layer.title || t("layer-default");
          return (
            <g
              key={layer.id}
              data-testid={`overview-plane-${layer.id}`}
              data-active={active ? "true" : undefined}
            >
              {/* 平铺时各层不重叠，平面不上底色，背景网格和二维画布里一样透出来；总览里半透明，分得清上下层。 */}
              <polygon
                data-testid={`overview-plane-face-${layer.id}`}
                points={corners.map((p) => `${p.x},${p.y}`).join(" ")}
                fill={active ? "var(--rg-accent)" : "var(--rg-surface)"}
                fillOpacity={active ? 0.07 : flat ? 0 : 0.55}
                stroke={active ? "var(--rg-accent)" : "var(--rg-border)"}
                strokeWidth={active ? 1.5 : 1}
                strokeLinejoin="round"
                style={{ pointerEvents: "all" }}
                onClick={() => {
                  if (clicked()) {
                    selectPlane(index);
                    onSelectionChange([], null);
                  }
                }}
                onDoubleClick={() => {
                  if (clicked()) onOpen(layer.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  openMenu(
                    { kind: "pane", position: unproject(e.clientX, e.clientY, index) },
                    e,
                    index,
                  );
                }}
              />
              {geometry.edges[index]!.map((edge) => {
                const a = at(index, edge.source),
                  b = at(index, edge.target);
                const [start, end] = insetSegment(
                  a ?? { x: 0, y: 0 },
                  b ?? { x: 0, y: 0 },
                  8,
                );
                const dim = distances
                  ? dimFor(
                      edgeDistance(distances, edge.source, edge.target),
                      settings.focus,
                    )
                  : undefined;
                const color = relationColor(settings, edge.relation);
                return (
                  <g
                    key={edge.id}
                    data-overview-edge={`${index}:${edge.id}`}
                    data-selected={selectedEdge === edge.id ? "true" : undefined}
                    style={{
                      opacity: dim?.opacity ?? 0.6,
                      filter: dim ? dimFilter(dim) : undefined,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (clicked()) {
                        selectPlane(index);
                        onSelectionChange([], edge.id);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openMenu({ kind: "edge", edgeId: edge.id, sourceSide:Math.abs(end.x-start.x)>=Math.abs(end.y-start.y)?(end.x>=start.x?"right":"left"):(end.y>=start.y?"bottom":"top"),targetSide:Math.abs(end.x-start.x)>=Math.abs(end.y-start.y)?(end.x>=start.x?"left":"right"):(end.y>=start.y?"top":"bottom") }, e, index);
                    }}
                  >
                    <line
                      x1={start.x}
                      y1={start.y}
                      x2={end.x}
                      y2={end.y}
                      stroke={color}
                      strokeWidth={selectedEdge === edge.id ? 2.7 : 1.2}
                      style={{ pointerEvents: "stroke" }}
                    />
                    <polygon
                      data-testid="overview-edge-arrow"
                      points={arrowTriangle(end, endDirection([start, end]), 7)
                        .map((p) => `${p.x},${p.y}`)
                        .join(" ")}
                      fill={color}
                      style={{ pointerEvents: "none" }}
                    />
                  </g>
                );
              })}
              {g.nodes.map((node) => {
                const p = at(index, node.id) ?? { x: 0, y: 0, depth: 0 };
                const pierced = (copies.get(node.id)?.length ?? 0) > 1;
                const dim = distances
                  ? dimFor(distances.get(node.id), settings.focus)
                  : undefined;
                return (
                  <g
                    key={node.id}
                    data-testid={`overview-node-${layer.id}-${node.id}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${title}: ${node.title}`}
                    aria-pressed={selected.has(node.id)}
                    data-selected={selected.has(node.id) ? "true" : undefined}
                    style={{
                      cursor: "pointer",
                      filter: dim ? dimFilter(dim) : undefined,
                    }}
                    opacity={dim?.opacity ?? 1}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openMenu({ kind: "node", nodeId: node.id }, e, index);
                    }}
                    onPointerEnter={() => setHover(node.id)}
                    onPointerLeave={() => setHover((h) => (h === node.id ? null : h))}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (clicked()) selectNode(index, node.id, e.ctrlKey || e.metaKey);
                    }}
                    onDoubleClick={() => {
                      if (clicked()) onOpen(layer.id, node.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        activatePlane(index, node.id);
                      }
                    }}
                  >
                    {(pierced || selected.has(node.id)) && (
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={9}
                        fill="none"
                        stroke="var(--rg-accent)"
                        strokeWidth={selected.has(node.id) ? 2.5 : 1.5}
                      />
                    )}
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={5.5}
                      fill={types.color(node.type)}
                      stroke="var(--rg-bg)"
                      strokeWidth={1.5}
                    />
                    {
                      <text
                        x={p.x + 13.5}
                        y={p.y + 4}
                        fontSize={12}
                        fill="var(--rg-text)"
                        stroke="var(--rg-bg)"
                        strokeWidth={3}
                        paintOrder="stroke"
                        style={{ pointerEvents: "none" }}
                      >
                        {node.title.length > 18
                          ? node.title.slice(0, 18) + "…"
                          : node.title}
                      </text>
                    }
                    {hover === node.id && (
                      <title>{`${title} · ${types.label(node.type)} · ${node.title}`}</title>
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}
        {geometry.shared.map(([id, indices]) => {
          const pts = indices.map((i) => at(i, id)).filter((p): p is Projected => !!p);

          return (
            <polyline
              key={id}
              data-testid={`overview-shared-${id}`}
              points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="none"
              stroke="var(--rg-accent)"
              strokeWidth={hover === id ? 2.5 : 1.5}
              opacity={hover && hover !== id ? 0.2 : 0.9}
              style={{ pointerEvents: "none" }}
            />
          );
        })}
        {/* 图层名最后画，不会被上层的半透明平面盖住。 */}
        {order.map((index) => {
          const { layer, graph: g } = planes[index]!;
          const corners = [
            [-bounds.hw, -bounds.hh],
            [bounds.hw, -bounds.hh],
            [bounds.hw, bounds.hh],
            [-bounds.hw, bounds.hh],
          ].map(([x, y]) => project(x!, y!, index));
          const label =
            flat && !transition
              ? project(-bounds.hw, -bounds.hh, index)
              : corners.reduce((a, b) => (b.x < a.x ? b : a));
          const active = layer.id === activeLayerId;
          const title = layer.title || t("layer-default");
          return (
            <g key={layer.id}>
              <g
                role="button"
                tabIndex={0}
                aria-label={title}
                aria-pressed={active}
                data-testid={`overview-label-${layer.id}`}
                style={{ cursor: "pointer" }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    activatePlane(index);
                  }
                }}
                onClick={() => {
                  if (clicked()) selectPlane(index);
                }}
                onDoubleClick={() => {
                  if (clicked()) onOpen(layer.id);
                }}
              >
                <rect
                  x={label.x - 4}
                  y={label.y - 26}
                  width={Math.max(48, title.length * 13 + 16)}
                  height={20}
                  rx={10}
                  fill={active ? "var(--rg-accent)" : "var(--rg-bg)"}
                  stroke={active ? "var(--rg-accent)" : "var(--rg-border)"}
                />
                <text
                  x={label.x + 4}
                  y={label.y - 12}
                  fontSize={12}
                  fill={active ? "#fff" : "var(--rg-text)"}
                  style={{ pointerEvents: "none" }}
                >
                  {title} · {g.nodes.length}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
      <div
        style={{
          ...floating,
          left: 12,
          top: 12,
          padding: 3,
          display: "flex",
          gap: 2,
          alignItems: "center",
        }}
      >
        <button data-testid="layers-reset-view" style={segBtn(false)} onClick={resetView}>
          {t("layers-reset-view")}
        </button>
      </div>
      {space && n > 1 && (
        <VerticalSlider
          value={gap}
          min={GAP_MIN}
          max={GAP_MAX}
          onChange={(value) => {
            spaceMoved.current = true;
            setGap(value);
          }}
          label={t("layers-gap")}
        />
      )}
      {!planes.length && (
        <div
          data-testid="layers-empty"
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexDirection: "column",
            gap: 10,
            pointerEvents: "none",
          }}
        >
          <p>{t("layers-empty")}</p>
        </div>
      )}
      {!settings.dev.hideHints && (
        <div
          style={{
            position: "absolute",
            left: 12,
            bottom: 10,
            fontSize: 11,
            color: "var(--rg-muted)",
            pointerEvents: "none",
          }}
          data-hint=""
        >
          {t(space ? "layers-overview-note" : "layers-flat-note")}
        </div>
      )}
    </section>
  );
}
