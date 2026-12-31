import { assert } from "chai";
import { Z, waitFor, note, flushNotes } from "../_helpers";
import {
  app, byTestId, click, closeWorkbench, frameDoc, frameWindow, openWorkbench, seedGraph, selectWorkbenchTab,
} from "../p1/_ui";
import { DEFAULT_SETTINGS } from "../../../src/domain/settings";
import { routeEdges, type NodeBox } from "../../../src/domain/edgeRouting";
import { edgeGeometry } from "../../../src/ui/edgeGeometry";
import { routeMode, ROUTE_MODE_DELAY_MS, EDGE_TRANSITION_MS } from "../../../src/ui/routeMotion";

describe("short-release route mode timing", function () {
  this.timeout(30000);
  const settingsKey = "extensions.zotero.researchgraph.ui.settings";
  let originalSettings: unknown, originalMotion: unknown;
  const delay = (ms: number) => Z().Promise.delay(ms);
  const node = (id: string): any => frameDoc().querySelector(`.react-flow__node[data-id="${id}"]`);
  const path = (): any => frameDoc().querySelector(".react-flow__edge-path");
  const frame = () => new Promise<void>((resolve, reject) => {
    const w = frameWindow();
    const timeout = w.setTimeout(() => reject(new Error("short-release animation frame stalled")), 4000);
    w.requestAnimationFrame(() => { w.clearTimeout(timeout); resolve(); });
  });
  const mouse = (element: any, type: string, x: number, y: number, buttons: number) =>
    element.dispatchEvent(new (frameWindow().MouseEvent)(type, {
      bubbles: true, cancelable: true, composed: true, view: frameWindow(),
      clientX: x, clientY: y, button: 0, buttons,
    }));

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
    { before: "direct", after: "avoid", initialY: 300, finalY: 0 },
    { before: "avoid", after: "direct", initialY: 0, finalY: 300 },
  ]) {
    it(`keeps the 150ms wait and 280ms transition after releasing ${config.before} to ${config.after}`, async () => {
      const id = `short-release-${config.before}-${Date.now()}`;
      const source = `${id}-source`, target = `${id}-target`, obstacle = `${id}-obstacle`;
      await seedGraph(id, [
        { id: source, type: "Question", title: "Start", x: 0, y: 0 },
        { id: target, type: "Idea", title: "Target", x: 900, y: config.initialY },
        { id: obstacle, type: "Idea", title: "Obstacle", x: 400, y: 0 },
      ], [{ source, target, type: "supports" }]);
      const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
      settings.canvas.bundleEdges = false;
      settings.canvas.edgeResponse = "delayed";
      settings.dev.gpuOptimization = false;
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
      await waitFor(() => node(source) && node(target) && node(obstacle), { label: "short-release fixture nodes" });
      await click("view-mode-edit");
      await waitFor(() => frameDoc().visibilityState === "visible", { label: "visible short-release fixture" });
      frameWindow().focus();
      frameDoc().querySelector('[data-keyboard-region="canvas"]').focus();
      await delay(550);
      await waitFor(() => path()?.getTotalLength() > 0);
      const w = frameWindow();
      const viewport = new w.DOMMatrix(w.getComputedStyle(frameDoc().querySelector(".react-flow__viewport")).transform);
      assert.equal(viewport.a, 0.25, "fixture uses binary-exact zoom");
      const raw = () => {
        const boxes = new Map<string, NodeBox>([source, target, obstacle].map(nodeId => {
          const element = node(nodeId), position = new w.DOMMatrix(element.style.transform);
          return [nodeId, { x: position.e, y: position.f, width: element.offsetWidth, height: element.offsetHeight }];
        }));
        const route = routeEdges([{ id: "main", source, target, relation: "supports" }], boxes,
          { bundle: false, curvature: settings.canvas.curvature, avoidObstacles: true, previousRoutes: new Map() }).edges.get("main")!;
        return { mode: routeMode(route), path: edgeGeometry(route, settings.canvas.edgeStyle, settings.canvas.curvature).path };
      };
      assert.equal(raw().mode, config.before);
      assert.equal(path().getAttribute("d"), raw().path, "initial route is settled");
      const bounds = node(target).getBoundingClientRect();
      const origin = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
      const destination = { x: origin.x, y: origin.y + (config.finalY - config.initialY) * viewport.a };
      let released = false, completed = false, started = 0, releaseAfterMs = 0;
      const samples: { elapsedMs: number; matchesHeld: boolean; matchesRaw: boolean; mode: string }[] = [];
      let heldPath = "", firstChangeMs: number | undefined, settledMs: number | undefined;
      try {
        mouse(node(target), "mousedown", origin.x, origin.y, 1);
        started = w.performance.now();
        mouse(w, "mousemove", destination.x, destination.y, 1);
        await frame();
        const firstPosition = new w.DOMMatrix(node(target).style.transform);
        assert.closeTo(firstPosition.e, 900, 0.1, "first move keeps the original grab point horizontally");
        assert.closeTo(firstPosition.f, config.finalY, 0.1, "first move applies the whole pointer displacement");
        await waitFor(() => raw().mode === config.after, {
          label: "drag DOM position reaches the opposite raw mode", timeout: 100, interval: 5,
        });
        await frame();
        heldPath = path().getAttribute("d");
        releaseAfterMs = w.performance.now() - started;
        assert.isBelow(releaseAfterMs, 90, "pointer releases before the 150ms candidate deadline");
        mouse(w, "mouseup", destination.x, destination.y, 0);
        released = true;
        while (w.performance.now() - started < 650) {
          await frame();
          assert.isNull(frameDoc().querySelector(".rg-canvas-layout-animating"),
            "saving a manual drag does not start a full-canvas layout animation");
          const targetShape = raw(), displayed = path().getAttribute("d");
          samples.push({ elapsedMs: w.performance.now() - started,
            matchesHeld: displayed === heldPath, matchesRaw: displayed === targetShape.path, mode: targetShape.mode });
        }
        const early = samples.filter(sample => sample.elapsedMs < ROUTE_MODE_DELAY_MS - 20);
        // 单测使用可控时钟核对精确期限。真实窗口可能跳过等待中的部分帧。
        assert.isNotEmpty(early, "a rendered frame is observed before the mode deadline");
        assert.isTrue(early.every(sample => sample.matchesHeld), "release preserves the remaining mode wait");
        firstChangeMs = samples.find(sample => !sample.matchesHeld)?.elapsedMs;
        settledMs = samples.find(sample => sample.matchesRaw)?.elapsedMs;
        assert.isDefined(firstChangeMs, "display eventually starts its transition");
        assert.isAtLeast(firstChangeMs!, ROUTE_MODE_DELAY_MS - 20);
        assert.isBelow(firstChangeMs!, ROUTE_MODE_DELAY_MS + 120);
        assert.isDefined(settledMs, "display converges to the current raw target");
        assert.isAtLeast(settledMs!, ROUTE_MODE_DELAY_MS + EDGE_TRANSITION_MS - 35);
        assert.isBelow(settledMs!, 650);
        assert.isTrue(samples.some(sample => !sample.matchesHeld && !sample.matchesRaw), "intermediate frames preserve the 280ms shape transition");
        assert.isTrue(samples.every(sample => sample.mode === config.after));
        await waitFor(async () => (await app().repository.getGraph(id)).layout
          .find((point: any) => point.nodeId === target)?.y === config.finalY, { label: "released position persisted" });
        completed = true;
      } finally {
        if (!released) mouse(w, "mouseup", destination.x, destination.y, 0);
        note(`review.shortRelease.${config.before}-${config.after}`, {
          completed, modeDelayMs: ROUTE_MODE_DELAY_MS, transitionMs: EDGE_TRANSITION_MS,
          releaseAfterMs, firstChangeMs, settledMs, samples,
          visibility: frameDoc().visibilityState, hasFocus: frameDoc().hasFocus(), zoom: viewport.a,
        });
        await flushNotes();
      }
    });
  }

  it("reroutes around an unconnected obstacle and restores the route while its pointer stays pressed", async () => {
    const id = `unconnected-obstacle-${Date.now()}`;
    const source = `${id}-source`, target = `${id}-target`, obstacle = `${id}-obstacle`;
    await seedGraph(id, [
      { id: source, type: "Question", title: "Start", x: 0, y: 0 },
      { id: target, type: "Idea", title: "Target", x: 900, y: 0 },
      { id: obstacle, type: "Method", title: "Unconnected obstacle", x: 400, y: 220 },
    ], [{ source, target, type: "supports" }]);
    const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    settings.canvas.bundleEdges = false;
    settings.dev.gpuOptimization = false;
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
    await waitFor(() => node(source) && node(target) && node(obstacle), { label: "unconnected obstacle fixture nodes" });
    await click("view-mode-edit");
    await waitFor(() => frameDoc().visibilityState === "visible", { label: "visible unconnected obstacle fixture" });
    await delay(550);
    const w = frameWindow();
    const viewport = new w.DOMMatrix(w.getComputedStyle(frameDoc().querySelector(".react-flow__viewport")).transform);
    assert.equal(viewport.a, 0.25);
    const raw = () => {
      const boxes = new Map<string, NodeBox>([source, target, obstacle].map(nodeId => {
        const element = node(nodeId), position = new w.DOMMatrix(element.style.transform);
        return [nodeId, { x: position.e, y: position.f, width: element.offsetWidth, height: element.offsetHeight }];
      }));
      const route = routeEdges([{ id: "main", source, target, relation: "supports" }], boxes,
        { bundle: false, curvature: settings.canvas.curvature, avoidObstacles: true, previousRoutes: new Map() }).edges.get("main")!;
      return { mode: routeMode(route), path: edgeGeometry(route, settings.canvas.edgeStyle, settings.canvas.curvature).path };
    };
    assert.equal(raw().mode, "direct");
    await waitFor(() => path()?.getAttribute("d") === raw().path, { label: "initial unconnected route settled" });
    const bounds = node(obstacle).getBoundingClientRect();
    const origin = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    let current = origin, completed = false;
    const steps: unknown[] = [];
    const hold = async (dy: number, expectedMode: string) => {
      const heldPath = path().getAttribute("d"), started = w.performance.now();
      current = { x: origin.x, y: origin.y + dy * viewport.a };
      mouse(w, "mousemove", current.x, current.y, 1);
      const samples: { elapsedMs: number; matchesHeld: boolean; matchesRaw: boolean; mode: string }[] = [];
      // 等真正绘出最终形状，允许系统长帧把确认和过渡往后推。
      while (w.performance.now() - started < 1000) {
        await frame();
        const targetShape = raw(), displayed = path().getAttribute("d");
        samples.push({ elapsedMs: w.performance.now() - started,
          matchesHeld: displayed === heldPath, matchesRaw: displayed === targetShape.path, mode: targetShape.mode });
        if (targetShape.mode === expectedMode && displayed === targetShape.path) break;
      }
      steps.push({ expectedMode, samples });
      const committed = samples.findIndex(sample => sample.mode === expectedMode);
      assert.isAtLeast(committed, 0, "fixture reaches its expected raw mode");
      assert.isTrue(samples.slice(committed).every(sample => sample.mode === expectedMode), "committed fixture keeps its expected raw mode");
      assert.isTrue(samples.filter(sample => sample.elapsedMs < 130).every(sample => sample.matchesHeld), "new mode retains its 150ms wait");
      assert.isTrue(samples.some(sample => !sample.matchesHeld && !sample.matchesRaw), "held drag includes transition frames");
      assert.equal(path().getAttribute("d"), raw().path, "unconnected obstacle reroutes before mouseup");
    };
    try {
      mouse(node(obstacle), "mousedown", origin.x, origin.y, 1);
      mouse(w, "mousemove", origin.x + 2, origin.y, 1);
      await frame();
      await hold(-220, "avoid");
      await hold(0, "direct");
      completed = true;
    } finally {
      mouse(w, "mouseup", current.x, current.y, 0);
      note("review.unconnectedObstacle", { completed, steps,
        visibility: frameDoc().visibilityState, hasFocus: frameDoc().hasFocus(), zoom: viewport.a });
      await flushNotes();
    }
  });
});
