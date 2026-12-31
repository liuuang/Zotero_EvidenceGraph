import { assert } from "chai";
import { Z, waitFor, note, flushNotes } from "../_helpers";
import { app, click, closeWorkbench, frameDoc, frameWindow, openWorkbench, seedGraph, selectWorkbenchTab } from "../p1/_ui";
import { DEFAULT_SETTINGS } from "../../../src/domain/settings";
import { denseScene, DENSE_DRAG_Y, DENSE_GATE_X } from "./fixture";

describe("dense obstacle routing observations", function () {
  this.timeout(60000);
  const settingsKey = "extensions.zotero.researchgraph.ui.settings";
  let originalSettings: unknown;
  const delay = (ms: number) => Z().Promise.delay(ms);
  const node = (id: string): any => frameDoc().querySelector(`.react-flow__node[data-id="${id}"]`);
  const position = (id: string) => new (frameWindow().DOMMatrix)(node(id).style.transform);
  const frame = () => new Promise<void>((resolve, reject) => {
    const w = frameWindow(), timeout = w.setTimeout(() => reject(new Error(`dense rAF stalled; visibility=${w.document.visibilityState}`)), 4000);
    w.requestAnimationFrame(() => { w.clearTimeout(timeout); resolve(); });
  });
  const mouse = (element: any, type: string, x: number, y: number, buttons: number) =>
    element.dispatchEvent(new (frameWindow().MouseEvent)(type, {
      bubbles: true, cancelable: true, composed: true, view: frameWindow(),
      clientX: x, clientY: y, button: 0, buttons,
    }));
  const stats = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    return { count: sorted.length, p50Ms: sorted[Math.floor(sorted.length * .5)] ?? null,
      p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * .95))] ?? null,
      maxMs: sorted.at(-1) ?? null };
  };
  before(() => { originalSettings = Z().Prefs.get(settingsKey, true); });
  afterEach(async () => { await closeWorkbench(); });
  after(async () => {
    await flushNotes();
    if (typeof originalSettings === "string") Z().Prefs.set(settingsKey, originalSettings, true);
    else Z().Prefs.clear(settingsKey, true);
  });

  for (const gpu of [false, true]) {
    it(`records dense ${gpu ? "GPU" : "SVG"} corridor changes and frame intervals for the fixed coordinate sequence`, async () => {
      const id = `dense-obstacles-${gpu}-${Date.now()}`, scene = denseScene(id);
      await seedGraph(id, scene.nodes, scene.edges);
      const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
      settings.canvas.bundleEdges = true;
      settings.canvas.minimap = false;
      settings.dev.gpuOptimization = gpu;
      Z().Prefs.set(settingsKey, JSON.stringify(settings), true);
      Z().Prefs.set("ui.prefersReducedMotion", 0, true);
      const viewsKey = "extensions.zotero.researchgraph.ui.layerViews";
      const views = JSON.parse(Z().Prefs.get(viewsKey, true) || "{}");
      Z().Prefs.set(viewsKey, JSON.stringify({ ...views,
        selected: { ...views.selected, [id]: "default" },
        viewports: { ...views.viewports, [`${id}:default`]: { x: 20, y: 100, zoom: .25 } },
      }), true);
      await app().handlers.setUiState({ key: "lastProject", value: id });
      await openWorkbench();
      selectWorkbenchTab();
      Z().getMainWindow().focus();
      frameWindow().focus();
      await waitFor(() => scene.nodes.every(item => node(item.id)), { label: "dense cards rendered" });
      await click("view-mode-edit");
      await waitFor(() => frameDoc().visibilityState === "visible", { label: "visible dense fixture" });
      await delay(650);
      const graph = await app().repository.getGraph(id);
      const main = graph.edges.find((edge: any) => edge.sourceId === scene.source && edge.targetId === scene.target);
      const edgePath = (): any => frameDoc().querySelector(`.react-flow__edge[data-id="edge:${main.id}"] .react-flow__edge-path`);
      await waitFor(() => edgePath()?.getTotalLength() > 0, { label: "dense primary relationship drawn" });
      const w = frameWindow(), doc = frameDoc();
      const viewport = new w.DOMMatrix(w.getComputedStyle(doc.querySelector(".react-flow__viewport")).transform);
      assert.equal(viewport.a, .25);
      const dimensions = scene.nodes.map(item => ({ id: item.id, width: node(item.id).offsetWidth, height: node(item.id).offsetHeight }));
      const lane = () => {
        const element = edgePath(), length = element.getTotalLength();
        let previous = element.getPointAtLength(0), gateY: number | undefined;
        for (let i = 1; i <= 160; i++) {
          const point = element.getPointAtLength(length * i / 160);
          if ((previous.x - DENSE_GATE_X) * (point.x - DENSE_GATE_X) <= 0 && point.x !== previous.x) {
            gateY = previous.y + (point.y - previous.y) * (DENSE_GATE_X - previous.x) / (point.x - previous.x);
            break;
          }
          previous = point;
        }
        const obstacle = position(scene.gateObstacle), bottom = obstacle.f + node(scene.gateObstacle).offsetHeight;
        return { gateY, lane: gateY === undefined ? "unknown" : gateY < obstacle.f ? "above" : gateY > bottom ? "below" : "through" };
      };
      const collisions = () => {
        const element = edgePath(), length = element.getTotalLength(), hits = new Set<string>();
        const boxes = scene.nodes.filter(item => item.id !== scene.source && item.id !== scene.target).map(item => {
          const p = position(item.id), el = node(item.id);
          return { id: item.id, x: p.e, y: p.f, right: p.e + el.offsetWidth, bottom: p.f + el.offsetHeight };
        });
        for (let distance = 0; distance <= length; distance += 3) {
          const point = element.getPointAtLength(distance);
          for (const box of boxes) if (point.x > box.x + 1 && point.x < box.right - 1 && point.y > box.y + 1 && point.y < box.bottom - 1) hits.add(box.id);
        }
        return [...hits];
      };
      const OriginalPath = w.Path2D, canvasPrototype = w.CanvasRenderingContext2D.prototype, originalStroke = canvasPrototype.stroke;
      const paths = new WeakMap<object, string>(), drawn = new Set<string>(), displayedPaths = new Set<string>();
      if (gpu) {
        w.Path2D = class extends OriginalPath { constructor(value: any) { super(value); if (typeof value === "string") paths.set(this, value); } };
        canvasPrototype.stroke = function (...args: any[]) {
          if (this.canvas.classList.contains("rg-gpu-edge-canvas") && paths.has(args[0])) drawn.add(paths.get(args[0])!);
          return originalStroke.apply(this, args);
        };
      }
      const bounds = node(scene.source).getBoundingClientRect();
      const origin = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
      const intervals: number[] = [], trace: unknown[] = [];
      let recording = true, previousFrame = 0, request = 0, released = false, completed = false;
      const tick = (time: number) => {
        if (previousFrame) intervals.push(time - previousFrame);
        previousFrame = time;
        if (recording) request = w.requestAnimationFrame(tick);
      };
      request = w.requestAnimationFrame(tick);
      const started = w.performance.now();
      let idleLane: unknown, finalCollisions: string[] = [];
      try {
        trace.push({ y: DENSE_DRAG_Y[0], ...lane() });
        mouse(node(scene.source), "mousedown", origin.x, origin.y, 1);
        mouse(w, "mousemove", origin.x + 2, origin.y, 1);
        await frame();
        for (const y of DENSE_DRAG_Y.slice(1)) {
          mouse(w, "mousemove", origin.x, origin.y + (y - DENSE_DRAG_Y[0]) * viewport.a, 1);
          await waitFor(() => Math.abs(position(scene.source).f - y) < .01, { label: `dense actual y ${y}`, interval: 5, timeout: 1000 });
          await frame();
          displayedPaths.add(edgePath().getAttribute("d"));
          trace.push({ y, actualY: position(scene.source).f, elapsedMs: w.performance.now() - started, ...lane() });
        }
        recording = false;
        w.cancelAnimationFrame(request);
        await delay(650);
        idleLane = lane();
        finalCollisions = collisions();
        assert.deepEqual(finalCollisions, [], "settled primary relationship avoids every unrelated card");
        assert.notEqual((idleLane as any).lane, "through");
        assert.notEqual((idleLane as any).lane, "unknown");
        if (gpu) assert.isTrue([...displayedPaths].some(value => drawn.has(value)), "GPU painted primary geometry also shown by its SVG hit path");
        mouse(w, "mouseup", origin.x, origin.y, 0);
        released = true;
        await waitFor(async () => (await app().repository.getGraph(id)).layout.find((point: any) => point.nodeId === scene.source)?.y === DENSE_DRAG_Y.at(-1));
        completed = true;
      } finally {
        if (!released) mouse(w, "mouseup", origin.x, origin.y, 0);
        recording = false;
        w.cancelAnimationFrame(request);
        w.Path2D = OriginalPath;
        canvasPrototype.stroke = originalStroke;
        const valid = trace.map((item: any) => item.lane).filter(item => item === "above" || item === "below");
        const switches = valid.slice(1).filter((value, index) => value !== valid[index]).length;
        note(`review.stableObstacles.${gpu ? "gpu" : "svg"}`, {
          stage: Z().Prefs.get("extensions.researchgraph.review.stage", true), completed,
          nodes: scene.nodes.length, edges: scene.edges.length, gpu, bundleEdges: true,
          coordinateSequence: DENSE_DRAG_Y, laneSwitches: switches, trace, idleLane, finalCollisions,
          frames: stats(intervals), frameIntervals: intervals, dimensions,
          gpuMatchedPrimaryPaths: [...displayedPaths].filter(value => drawn.has(value)).length,
          window: { width: w.innerWidth, height: w.innerHeight, dpr: w.devicePixelRatio },
          visibility: doc.visibilityState, hasFocus: doc.hasFocus(), zoom: viewport.a,
          probe: "one 160-point primary-path lane sample per coordinate; collision sampling after timed drag",
        });
        await flushNotes();
      }
    });
  }
});
