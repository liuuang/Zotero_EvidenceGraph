import { assert } from "chai";
import { Z, waitFor, note, flushNotes } from "../_helpers";
import {
  app, byTestId, click, closeWorkbench, fill, frameDoc, frameWindow, openWorkbench, seedGraph, selectWorkbenchTab,
} from "../p1/_ui";
import { DEFAULT_SETTINGS } from "../../../src/domain/settings";
import { routeEdges, type NodeBox } from "../../../src/domain/edgeRouting";
import { routeMode, ROUTE_MODE_DELAY_MS, EDGE_TRANSITION_MS } from "../../../src/ui/routeMotion";
import { edgeGeometry } from "../../../src/ui/edgeGeometry";

describe("automatic route mode timing", function () {
  this.timeout(90000);
  const settingsKey = "extensions.zotero.researchgraph.ui.settings";
  let originalSettings: unknown, originalMotion: unknown;
  const delay = (ms: number) => Z().Promise.delay(ms);
  const frame = () => new Promise<void>((resolve, reject) => {
    const w = frameWindow();
    const timeout = w.setTimeout(() => reject(new Error("route animation frame stalled")), 4000);
    w.requestAnimationFrame(() => { w.clearTimeout(timeout); resolve(); });
  });
  const node = (id: string): any => frameDoc().querySelector(`.react-flow__node[data-id="${id}"]`);
  const path = (edgeId?: string): any => frameDoc().querySelector(edgeId
    ? `.react-flow__edge[data-id="${edgeId}"] .react-flow__edge-path`
    : ".react-flow__edge-path");
  const mouse = (element: any, type: string, x: number, y: number, buttons: number) =>
    element.dispatchEvent(new (frameWindow().MouseEvent)(type, {
      bubbles: true, cancelable: true, composed: true, view: frameWindow(),
      clientX: x, clientY: y, button: 0, buttons,
    }));
  const endpoints = (edgeId?: string) => {
    const element = path(edgeId), matrix = element.getScreenCTM();
    const start = element.getPointAtLength(0), end = element.getPointAtLength(element.getTotalLength());
    return [start, end].map(point =>
      new (frameWindow().DOMPoint)(point.x, point.y).matrixTransform(matrix),
    );
  };
  const relativePort = (id: string, edgeId?: string) => {
    const point = endpoints(edgeId)[0], rect = node(id).getBoundingClientRect();
    return { x: (point.x - rect.left) / rect.width, y: (point.y - rect.top) / rect.height };
  };
  const portDistance = (a: {x:number;y:number}, b: {x:number;y:number}) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  const side = (point: { x: number; y: number }, id: string) => {
    const rect = node(id).getBoundingClientRect();
    return [
      { name: "left", distance: Math.abs(point.x - rect.left) },
      { name: "right", distance: Math.abs(point.x - rect.right) },
      { name: "top", distance: Math.abs(point.y - rect.top) },
      { name: "bottom", distance: Math.abs(point.y - rect.bottom) },
    ].sort((a, b) => a.distance - b.distance)[0]!;
  };
  const attachedSides = (source: string, target: string, edgeId?: string) => {
    const [start, end] = endpoints(edgeId);
    const sides = [side(start, source), side(end, target)];
    for (const item of sides) assert.isBelow(item.distance, 4, "line endpoint stays within four screen pixels of the current card edge");
    return sides.map(item => item.name).join("/");
  };
  const captureGpu = () => {
    const w = frameWindow(), OriginalPath = w.Path2D;
    const paths = new WeakMap<object, string>();
    let latest = "";
    w.Path2D = class extends OriginalPath {
      constructor(value: any) {
        super(value);
        if (typeof value === "string") paths.set(this, value);
      }
    };
    const prototype = w.CanvasRenderingContext2D.prototype, stroke = prototype.stroke;
    prototype.stroke = function (...args: any[]) {
      if (this.canvas.classList.contains("rg-gpu-edge-canvas")) latest = paths.get(args[0]) ?? latest;
      return stroke.apply(this, args);
    };
    return {
      latest: () => latest,
      restore: () => { w.Path2D = OriginalPath; prototype.stroke = stroke; },
    };
  };
  const edgeSettings = async () => {
    // D3 suppresses the click associated with a completed drag until its task finishes.
    await delay(100);
    await click("open-settings");
    try {
      await waitFor(() => byTestId("settings-dialog"), { label: "settings dialog opens after drag", timeout: 2000 });
      await click("settings-tab-appearance");
    } catch (error) {
      note("review.ports.settings-open-error", {
        modal: Boolean(byTestId("settings-dialog")),
        tabs: Array.from(frameDoc().querySelectorAll('[role="tab"]')).map((tab: any) => ({
          id: tab.dataset.testid,
          text: tab.textContent,
        })),
        notice: byTestId("notice")?.textContent,
        activeElement: frameDoc().activeElement?.tagName,
        visibility: frameDoc().visibilityState,
      });
      await flushNotes();
      throw error;
    }
    await click("settings-select-group-edges");
    await waitFor(() => byTestId("canvas-edge-response"));
  };
  const closeSettings = async () => {
    frameDoc().querySelector(".rg-modal-head button").click();
    await waitFor(() => !byTestId("settings-dialog"));
  };
  const portFixture = async (allocation: boolean, legacy = false) => {
    const id = `port-response-${Date.now()}`, source = `${id}-source`, target = `${id}-target`, other = `${id}-other`;
    const nodes = [
      { id: source, type: "Question", title: "Port source", x: 0, y: 0 },
      { id: target, type: "Idea", title: "Moving port target", x: 600, y: allocation ? -200 : 0 },
      ...(allocation ? [{ id: other, type: "Method", title: "Second target", x: 600, y: 200 }] : []),
    ];
    await seedGraph(id, nodes, [
      { source, target, type: "supports" },
      ...(allocation ? [{ source, target: other, type: "informs" }] : []),
    ]);
    const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    settings.canvas.bundleEdges = false;
    if (legacy) delete settings.canvas.edgeResponse;
    Z().Prefs.set(settingsKey, JSON.stringify(settings), true);
    Z().Prefs.set("ui.prefersReducedMotion", 0, true);
    const viewsKey = "extensions.zotero.researchgraph.ui.layerViews";
    const views = JSON.parse(Z().Prefs.get(viewsKey, true) || "{}");
    Z().Prefs.set(viewsKey, JSON.stringify({ ...views,
      selected: { ...views.selected, [id]: "default" },
      viewports: { ...views.viewports, [`${id}:default`]: { x: 20, y: 100, zoom: 0.25 } },
    }), true);
    await app().handlers.setUiState({ key: "lastProject", value: id });
    await openWorkbench();
    selectWorkbenchTab();
    Z().getMainWindow().focus();
    frameWindow().focus();
    frameDoc().querySelector('[data-keyboard-region="canvas"]')?.focus();
    await waitFor(() => node(source) && node(target));
    await click("view-mode-edit");
    await waitFor(() => frameDoc().visibilityState === "visible", { label: "visible port fixture" });
    await delay(550);
    const graph = await app().repository.getGraph(id);
    const inputs = graph.edges.map((edge: any) => ({ id: `edge:${edge.id}`, source: edge.sourceId, target: edge.targetId, relation: edge.type }));
    const main = inputs.find((input: any) => input.target === target).id;
    const raw = () => {
      const w = frameWindow();
      const boxes = new Map<string, NodeBox>(nodes.map(item => {
        const element = node(item.id), position = new w.DOMMatrix(element.style.transform);
        return [item.id, { x: position.e, y: position.f, width: element.offsetWidth, height: element.offsetHeight }];
      }));
      const route = routeEdges(inputs, boxes, { bundle: false, curvature: settings.canvas.curvature, avoidObstacles: true }).edges.get(main)!;
      const box = boxes.get(source)!;
      return { route, mode: routeMode(route), path: edgeGeometry(route, settings.canvas.edgeStyle, settings.canvas.curvature).path,
        port: { x: (route.sourceX - box.x) / box.width, y: (route.sourceY - box.y) / box.height } };
    };
    await waitFor(() => path(main)?.getTotalLength() > 0);
    return { id, source, target, main, secondary: inputs.find((input: any) => input.target === other)?.id, raw };
  };
  const beginDrag = async (target: string) => {
    const w = frameWindow(), rect = node(target).getBoundingClientRect();
    const viewport = new w.DOMMatrix(w.getComputedStyle(frameDoc().querySelector(".react-flow__viewport")).transform);
    assert.equal(viewport.a, 0.25);
    const origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    let current = origin;
    mouse(node(target), "mousedown", origin.x, origin.y, 1);
    mouse(w, "mousemove", origin.x + 2, origin.y, 1);
    await frame();
    return {
      move: async (dx: number, dy: number) => {
        current = { x: origin.x + dx * viewport.a, y: origin.y + dy * viewport.a };
        mouse(w, "mousemove", current.x, current.y, 1);
        await frame();
      },
      release: () => mouse(w, "mouseup", current.x, current.y, 0),
    };
  };

  before(() => {
    originalSettings = Z().Prefs.get(settingsKey, true);
    originalMotion = Z().Prefs.get("ui.prefersReducedMotion", true);
    assert.include(Z().DataDirectory.dir.replaceAll("\\", "/"), "/.scaffold/test/data");
  });
  afterEach(async () => { await closeWorkbench(); });
  after(async () => {
    await flushNotes();
    if (typeof originalSettings === "string") Z().Prefs.set(settingsKey, originalSettings, true);
    else Z().Prefs.clear(settingsKey, true);
    if (typeof originalMotion === "number") Z().Prefs.set("ui.prefersReducedMotion", originalMotion, true);
    else Z().Prefs.clear("ui.prefersReducedMotion", true);
  });

  for (const config of [
    { name: "svg", gpu: false, reduced: false },
    { name: "gpu", gpu: true, reduced: false },
    { name: "reduced-motion", gpu: false, reduced: true },
  ]) {
    it(`${config.name} cancels brief crossings, settles sustained mode changes and follows current endpoints`, async () => {
      const id = `route-timing-${config.name}-${Date.now()}`;
      const source = `${id}-source`, target = `${id}-target`, obstacle = `${id}-obstacle`;
      await seedGraph(id, [
        { id: source, type: "Question", title: "Start", x: 0, y: 0 },
        { id: target, type: "Idea", title: "Target", x: 900, y: 300 },
        { id: obstacle, type: "Idea", title: "Obstacle", x: 400, y: 0 },
      ], [{ source, target, type: "supports" }]);
      const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
      settings.canvas.bundleEdges = false;
      settings.dev.gpuOptimization = config.gpu;
      Z().Prefs.set(settingsKey, JSON.stringify(settings), true);
      Z().Prefs.set("ui.prefersReducedMotion", config.reduced ? 1 : 0, true);
      // Binary-exact zoom and whole-pixel deltas keep DOM-derived raw path comparisons exact.
      const viewsKey = "extensions.zotero.researchgraph.ui.layerViews";
      const views = JSON.parse(Z().Prefs.get(viewsKey, true) || "{}");
      Z().Prefs.set(viewsKey, JSON.stringify({ ...views,
        selected: { ...views.selected, [id]: "default" },
        viewports: { ...views.viewports, [`${id}:default`]: { x: 20, y: 20, zoom: 0.25 } },
      }), true);
      await app().handlers.setUiState({ key: "lastProject", value: id });
      await openWorkbench();
      selectWorkbenchTab();
      await waitFor(() => node(source) && node(target) && node(obstacle));
      await click("view-mode-edit");
      await waitFor(() => frameDoc().visibilityState === "visible", { label: "visible route timing fixture" });
      assert.equal(frameWindow().matchMedia("(prefers-reduced-motion: reduce)").matches, config.reduced);
      await delay(550);
      await waitFor(() => path()?.getTotalLength() > 0);
      const initialSides = attachedSides(source, target);
      const initialPort = relativePort(source);
      const layout = (await app().repository.getGraph(id)).layout.find((point: any) => point.nodeId === target);
      const rect = node(target).getBoundingClientRect(), w = frameWindow();
      const viewport = new w.DOMMatrix(w.getComputedStyle(frameDoc().querySelector(".react-flow__viewport")).transform);
      assert.equal(viewport.a, 0.25, "fixture uses an exact quarter-scale viewport");
      const rawShape = () => {
        const boxes = new Map<string, NodeBox>([source, target, obstacle].map(nodeId => {
          const element = node(nodeId);
          const position = new w.DOMMatrix(element.style.transform);
          return [nodeId, { x: position.e, y: position.f, width: element.offsetWidth, height: element.offsetHeight }];
        }));
        const routing = routeEdges([{ id: "main", source, target, relation: "supports" }], boxes,
          { bundle: false, curvature: settings.canvas.curvature, avoidObstacles: true });
        const route = routing.edges.get("main")!;
        return { mode: routeMode(route), path: edgeGeometry(route, settings.canvas.edgeStyle, settings.canvas.curvature).path };
      };
      assert.equal(rawShape().mode, "direct", "fixture starts in the ordinary routing mode");
      const origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      let current = origin;
      const move = async (dx: number, dy: number) => {
        current = { x: origin.x + dx * viewport.a, y: origin.y + dy * viewport.a };
        mouse(w, "mousemove", current.x, current.y, 1);
        await frame();
        attachedSides(source, target);
      };
      const gpu = config.gpu ? captureGpu() : null;
      let released = false;
      let accepted = 0, finalMode = "", completed = false;
      const samples: { elapsedMs: number; sides: string; matchesRaw: boolean; sampledPolyline: boolean; port: {x:number;y:number} }[] = [];
      try {
        mouse(node(target), "mousedown", origin.x, origin.y, 1);
        mouse(w, "mousemove", origin.x + 2, origin.y, 1);
        await frame();
        await move(0, -300);
        await delay(60);
        assert.equal(attachedSides(source, target), initialSides, "a crossing shorter than 150ms retains its accepted mode");
        assert.isBelow(portDistance(relativePort(source), initialPort), 0.01, "brief crossing retains its boundary attachment");
        await move(0, 0);
        await delay(190);
        assert.equal(attachedSides(source, target), initialSides, "returning before 150ms cancels the candidate");
        assert.isBelow(portDistance(relativePort(source), initialPort), 0.01);

        const started = w.performance.now();
        let step = 0;
        while (w.performance.now() - started < 520) {
          if (config.reduced && step > 0) await frame();
          else await move(config.reduced ? 0 : (step++ % 4) * 4, -300);
          if (config.reduced) step++;
          const elapsed = w.performance.now() - started;
          const sides = attachedSides(source, target);
          const raw = rawShape();
          finalMode = raw.mode;
          const matchesRaw = path().getAttribute("d") === raw.path;
          const port = relativePort(source);
          const displayed = path().getAttribute("d");
          const sampledPolyline = (displayed.match(/L/g)?.length ?? 0) >= 48 && !/[CQ]/.test(displayed);
          samples.push({ elapsedMs: elapsed, sides, matchesRaw, sampledPolyline, port });
          if (!accepted && portDistance(port, initialPort) > 0.01) accepted = elapsed;
          if (accepted && elapsed - accepted > 330 && matchesRaw) break;
          await delay(8);
        }
        assert.isAtLeast(accepted, 115, "mode waits about 150ms before accepting");
        assert.isBelow(accepted, 300, "continuous pointer updates do not restart the candidate timer");
        assert.include(["avoid", "detour"], finalMode, "fixture ends in an obstacle-routing mode");
        if (!config.reduced) assert.equal(path().getAttribute("d"), rawShape().path, "shape converges to the current raw route while pointer updates continue");
        if (config.reduced) {
          assert.isTrue(samples.filter(sample => sample.elapsedMs >= accepted).every(sample => !sample.sampledPolyline), "reduced motion skips sampled shape interpolation");
          const box = node(obstacle).getBoundingClientRect(), element = path(), matrix = element.getScreenCTM();
          for (let distance = 0; distance <= element.getTotalLength(); distance += 3) {
            const local = element.getPointAtLength(distance), point = new w.DOMPoint(local.x, local.y).matrixTransform(matrix);
            assert.isFalse(point.x > box.left + .25 && point.x < box.right - .25 && point.y > box.top + .25 && point.y < box.bottom - .25, "reduced-motion route remains clear of the obstacle");
          }
        } else {
          assert.isTrue(samples.some(sample => sample.elapsedMs >= accepted && !sample.matchesRaw), "accepted mode passes through interpolated shapes");
        }
        if (gpu) {
          await frame();
          assert.equal(gpu.latest(), path().getAttribute("d"), "GPU drawing and SVG hit path share the displayed geometry");
        }
        mouse(w, "mouseup", current.x, current.y, 0);
        released = true;
        await waitFor(async () => (await app().repository.getGraph(id)).layout
          .find((point: any) => point.nodeId === target)?.y < 100, { label: "final drag position persisted" });
        await delay(500);
        attachedSides(source, target);
        await click("undo");
        await waitFor(async () => (await app().repository.getGraph(id)).layout
          .find((point: any) => point.nodeId === target)?.y === layout.y, { label: "undo restores the pre-drag position" });
        await delay(650);
        assert.equal(attachedSides(source, target), initialSides, "undo restores the original route mode");
        completed = true;
      } finally {
        if (!released) mouse(w, "mouseup", current.x, current.y, 0);
        gpu?.restore();
        note(`review.transitions.${config.name}`, {
          modeDelayMs: ROUTE_MODE_DELAY_MS, transitionMs: EDGE_TRANSITION_MS, acceptedMs: accepted,
          initialMode: "direct", finalMode, completed,
          timingToleranceMs: { earliestAcceptance: 115, latestAcceptance: 300 },
          visibility: frameDoc().visibilityState, hasFocus: frameDoc().hasFocus(),
          zoom: viewport.a, samples,
        });
        await flushNotes();
      }
    });
  }

  for (const allocation of [false, true]) {
    it(`delays ${allocation ? "same-side port redistribution" : "same-mode side changes"} and slides attachments on the card boundary`, async () => {
      const fixture = await portFixture(allocation);
      const { id, source, target, main, secondary, raw } = fixture;
      const initial = raw(), initialPort = relativePort(source, main);
      const colorOrder = () => Array.from(node(source).querySelectorAll('.rg-side[data-side="right"] .rg-side-segment'))
        .map((element: any) => element.dataset.relation);
      const initialColors = colorOrder();
      assert.equal(initial.mode, "direct");
      assert.equal(initial.route.sourceSide, "right");
      const drag = await beginDrag(target);
      const delta = allocation ? { x: 0, y: 600 } : { x: -400, y: 400 };
      const w = frameWindow(), started = w.performance.now();
      let firstMotion = 0, completed = false;
      const samples: { elapsedMs: number; port: {x:number;y:number}; matchesRaw: boolean }[] = [];
      try {
        await drag.move(delta.x, delta.y);
        await frame();
        await delay(35);
        const position = new w.DOMMatrix(node(target).style.transform);
        assert.isAbove(position.f, 300, "the dragged node moves before its attachment starts sliding");
        assert.isBelow(portDistance(relativePort(source, main), initialPort), 0.01, "port remains stable during the delay");
        if (allocation) assert.deepEqual(colorOrder(), initialColors, "color segments retain the delayed attachment order");
        let step = 0;
        while (w.performance.now() - started < 560) {
          await drag.move(delta.x + (step++ % 4) * 4, delta.y);
          attachedSides(source, target, main);
          const port = relativePort(source, main), candidate = raw();
          assert.equal(candidate.mode, "direct", "side and allocation changes stay within the ordinary mode");
          if (allocation) {
            assert.equal(candidate.route.sourceSide, "right");
            assert.closeTo(port.x, 1, 0.02, "redistributed port stays on the same right side");
            const otherPort = relativePort(source, secondary);
            if (Math.abs(port.y - otherPort.y) > 0.02) assert.deepEqual(colorOrder(),
              port.y < otherPort.y ? ["supports", "informs"] : ["informs", "supports"],
              "segment order follows the currently displayed attachment positions");
          }
          const elapsedMs = w.performance.now() - started;
          if (!firstMotion && portDistance(port, initialPort) > 0.01) firstMotion = elapsedMs;
          samples.push({ elapsedMs, port, matchesRaw: path(main).getAttribute("d") === candidate.path });
          await delay(8);
        }
        assert.isAtLeast(firstMotion, 115);
        assert.isBelow(firstMotion, 300, "continuous coordinate updates preserve the original delay deadline");
        const final = raw();
        assert.equal(final.route.sourceSide, allocation ? "right" : "bottom");
        assert.isAbove(portDistance(initialPort, final.port), 0.1);
        assert.isTrue(samples.some(sample => portDistance(sample.port, initialPort) > 0.02 && portDistance(sample.port, final.port) > 0.02), "attachment has observable intermediate boundary positions");
        assert.equal(path(main).getAttribute("d"), final.path);
        completed = true;
      } finally {
        drag.release();
        note(`review.ports.${allocation ? "allocation" : "side"}`, { completed, firstMotionMs: firstMotion, samples });
        await flushNotes();
      }
      await waitFor(async () => (await app().repository.getGraph(id)).layout
        .find((point: any) => point.nodeId === target)?.y > 300);
    });
  }

  it("defaults old settings to delayed, flushes an active transition and persists either response choice", async () => {
    const { id, source, target, main, raw } = await portFixture(false, true);
    await edgeSettings();
    assert.equal(byTestId("canvas-edge-response").value, "delayed", "old settings inherit delayed response");
    assert.deepEqual(Array.from(byTestId("canvas-edge-response").options).map((option: any) => option.value), ["delayed", "immediate"]);
    await closeSettings();
    const drag = await beginDrag(target);
    let activeAtOpen = false, activeAtSwitch = false, released = false;
    try {
      await drag.move(-400, 400);
      drag.release();
      released = true;
      await frame();
      activeAtOpen = path(main).getAttribute("d") !== raw().path;
      assert.isTrue(activeAtOpen, "release begins the boundary transition");
      await edgeSettings();
      activeAtSwitch = path(main).getAttribute("d") !== raw().path;
      await fill("canvas-edge-response", "immediate");
      await frame();
      await frame();
      assert.equal(path(main).getAttribute("d"), raw().path, "immediate response uses the current raw geometry");
      await waitFor(() => JSON.parse(Z().Prefs.get(settingsKey, true)).canvas.edgeResponse === "immediate");
      await closeSettings();
      await closeWorkbench();
      await openWorkbench();
      await waitFor(() => node(target));
      await edgeSettings();
      assert.equal(byTestId("canvas-edge-response").value, "immediate");
      await closeSettings();
      const immediateDrag = await beginDrag(target);
      try {
        await immediateDrag.move(400, -400);
        await frame();
        attachedSides(source, target, main);
        assert.equal(path(main).getAttribute("d"), raw().path, "later pointer updates also respond immediately");
      } finally { immediateDrag.release(); }
      await waitFor(async () => (await app().repository.getGraph(id)).layout
        .find((point: any) => point.nodeId === target)?.y < 100);
      await edgeSettings();
      await fill("canvas-edge-response", "delayed");
      await waitFor(() => JSON.parse(Z().Prefs.get(settingsKey, true)).canvas.edgeResponse === "delayed");
      await closeSettings();
      await closeWorkbench();
      await openWorkbench();
      await waitFor(() => node(target));
      await edgeSettings();
      assert.equal(byTestId("canvas-edge-response").value, "delayed");
      await closeSettings();
    } finally {
      if (!released) drag.release();
      note("review.ports.settings", { activeAtOpen, activeAtSwitch });
      await flushNotes();
    }
  });
});
