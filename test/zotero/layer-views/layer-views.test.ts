import { assert } from "chai";
import { Z, note, flushNotes, waitFor, createPaper } from "../_helpers";
import { createLayerOps, shareNodesOps, layersFor, projectLayer } from "../../../src/domain/layers";
import { app, byTestId, click, contextMenuOn, menuSelect, closeWorkbench, frameDoc, frameWindow, openWorkbench, screenshot, seedGraph, waitTestId, fill } from "../p1/_ui";

/**
 * 统一画布：编辑和阅览共用同一张二维画布；平铺、总览共用主图层选择。
 * 布局：默认层有 shared、onlyA；第二层有 shared（另一个位置）、onlyB；第三层是空的。
 */
describe("unified canvas, shared background, snapping and multi-layer navigation", function () {
  this.timeout(120000);
  const projectId = `layer-views-${Date.now()}`;
  const shared = `${projectId}-shared`, onlyA = `${projectId}-a`, onlyB = `${projectId}-b`;
  const second = `${projectId}-second`, empty = `${projectId}-empty`;
  const settingsPref = "extensions.zotero.researchgraph.ui.settings";
  const viewsPref = "extensions.zotero.researchgraph.ui.layerViews";
  let originalSettings: unknown;
  const graph = () => app().repository.getGraph(projectId);
  const delay = (ms: number) => Z().Promise.delay(ms);
  const showAll = async () => {
    await click("layer-show-overview");
    await delay(80);
  };
  const settings = () => JSON.parse(Z().Prefs.get(settingsPref, true) || "{}");
  const views = () => JSON.parse(Z().Prefs.get(viewsPref, true) || "{}");

  const flowNode = (id: string): any => frameDoc().querySelector(`.react-flow__node[data-id="${id}"]`);
  const canvasIds = () => Array.from(frameDoc().querySelectorAll(".react-flow__node")).map((el: any) => el.dataset.id).sort();
  const center = (el: any) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const viewport = () => {
    const el = frameDoc().querySelector(".react-flow__viewport");
    const m = new (frameWindow().DOMMatrix)(frameWindow().getComputedStyle(el).transform);
    return { x: m.e, y: m.f, zoom: m.a };
  };
  const mode = async (name: string) => {
    await click(`view-mode-${name}`);
    await waitFor(() => byTestId(`view-mode-${name}`)?.getAttribute("aria-pressed") === "true", { label: `mode ${name}` });
    if (name === "flat" || name === "space") await waitFor(() => byTestId("layer-overview")?.dataset.mode === name);
    else await waitFor(() => frameDoc().querySelector('[data-keyboard-region="canvas"]')?.dataset.viewMode === name);
  };
  const settle = () => waitFor(() => !byTestId("layer-overview")?.dataset.transition, { label: "transition finished" });
  /** 适配视图：所有图层都在画面里（画面外的点不进 DOM）。 */
  const fitOverview = async () => { await settle(); await click("layers-reset-view"); await delay(120); };
  const overviewDot = (layer: string, id: string) => {
    const c = byTestId(`overview-node-${layer}-${id}`)?.querySelector("circle:last-of-type");
    const r = byTestId("layer-overview-svg").getBoundingClientRect();
    return c ? { x: r.left + Number(c.getAttribute("cx")), y: r.top + Number(c.getAttribute("cy")) } : null;
  };
  const faceCenter = (layer: string) => {
    const points = byTestId(`overview-plane-face-${layer}`).getAttribute("points").split(" ").map((p: string) => p.split(",").map(Number));
    return { x: points.reduce((s: number, p: number[]) => s + p[0]!, 0) / 4, y: points.reduce((s: number, p: number[]) => s + p[1]!, 0) / 4 };
  };
  const DRAG_START = 2;
  const mouse = (type: string, x: number, y: number, buttons: number) =>
    new (frameWindow().MouseEvent)(type, { bubbles: true, cancelable: true, composed: true, view: frameWindow(), clientX: x, clientY: y, button: 0, buttons });
  const dragNode = async (id: string, dx: number, dy: number) => {
    const el = flowNode(id), from = center(el), w = frameWindow();
    el.dispatchEvent(mouse("mousedown", from.x, from.y, 1));
    // React Flow 过了拖动阈值才开始算位移：先挪 2px 触发，这 2px 不计入节点位移。
    w.dispatchEvent(mouse("mousemove", from.x + DRAG_START, from.y, 1)); await delay(20);
    for (let i = 1; i <= 5; i++) { w.dispatchEvent(mouse("mousemove", from.x + (dx * i) / 5, from.y + (dy * i) / 5, 1)); await delay(30); }
    w.dispatchEvent(mouse("mouseup", from.x + dx, from.y + dy, 0));
    await delay(250);
  };
  /** 适配视图：节点都在画布里。拖到画布外松手按设计不保存位置。 */
  const fitCanvas = async () => { await contextMenuOn(frameDoc().querySelector(".react-flow__pane")); await menuSelect("fit"); await delay(900); };
  const layoutOf = async (layer: string, id: string) => projectLayer(await graph(), layer).layout.find((p: any) => p.nodeId === id);
  const clickEl = (el: any) => { for (const type of ["pointerdown", "pointerup", "click"]) el.dispatchEvent(new (frameWindow().MouseEvent)(type, { bubbles: true, cancelable: true, view: frameWindow() })); };
  const open = async () => {
    await openWorkbench();
    await click(`project-${projectId}`);
    await waitTestId(`layer-item-${second}`);
    await showAll();
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: shared });
    try {
      await waitFor(() => byTestId("node-title")?.value === "Shared research idea", { label: "focused node shown" });
    } catch (error) {
      throw new Error(`${error}; title=${byTestId("node-title")?.value}; body=${String(frameDoc()?.body?.textContent).slice(0, 300)}`);
    }
  };

  before(async () => {
    originalSettings = Z().Prefs.get(settingsPref, true);
    await closeWorkbench();
    Z().Prefs.set(settingsPref, "{}", true);
    await seedGraph(projectId, [
      { id: shared, type: "Idea", title: "Shared research idea", x: 20, y: 40 },
      { id: onlyA, type: "Question", title: "Only in default", x: 320, y: 300 },
    ], [{ source: onlyA, target: shared, type: "supports" }]);
    await app().mutation.apply(createLayerOps(await graph(), second, "Second angle"), { projectId });
    await app().mutation.apply(createLayerOps(await graph(), empty, ""), { projectId });
    await app().mutation.apply(shareNodesOps(await graph(), [shared], second), { projectId });
    await app().mutation.apply([{ kind: "node.create", value: { id: onlyB, projectId, type: "Idea", title: "Only in second" } }], { projectId, layerId: second });
    await app().repository.setLayout(projectId, [{ nodeId: shared, x: 350, y: 180 }, { nodeId: onlyB, x: 640, y: 60 }], second);
    await open();
  });
  after(async () => {
    await flushNotes();
    await closeWorkbench();
    if (typeof originalSettings === "string") Z().Prefs.set(settingsPref, originalSettings, true);
    else Z().Prefs.clear(settingsPref, true);
    Z().Prefs.clear("ui.prefersReducedMotion", true);
  });
  beforeEach(async () => {
    await showAll();
  });

  it("an empty selected layer is empty in edit and read, and All restores the combined graph", async () => {
    await click(`layer-item-${empty}`);
    await waitFor(() => byTestId(`layer-item-${empty}`).classList.contains("is-active"));
    const seen: Record<string, string[]> = {};
    for (const name of ["edit", "read"]) {
      await mode(name);
      await waitFor(() => canvasIds().length === 0, { label: `${name} shows the empty layer` });
      seen[name] = canvasIds();
    }
    assert.deepEqual(seen.edit, []);
    assert.deepEqual(seen.read, seen.edit);
    await screenshot("unified-read-empty-primary");
    await showAll();
    await waitFor(() => canvasIds().length === 3, { label: "All restores three nodes" });
    // 隐藏第二层：三种模式一起少掉只在第二层的节点；再显示就回来。
    await click(`layer-visible-${second}`);
    for (const name of ["edit", "read"]) {
      await mode(name);
      await waitFor(() => canvasIds().length === 2, { label: `${name} hides layer` });
      assert.deepEqual(canvasIds(), [onlyA, shared].sort());
    }
    assert.isNull(byTestId("layer-overview"), "hiding a layer stays on the 2D canvas");
    await click(`layer-visible-${second}`);
    await waitFor(() => canvasIds().length === 3);
  });

  it("keeps one canvas, viewport, selection and screen positions across edit and read", async () => {
    await mode("edit");
    const pane = frameDoc().querySelector(".react-flow");
    clickEl(flowNode(onlyA));
    await waitFor(() => flowNode(onlyA).classList.contains("selected"));
    const before = { viewport: viewport(), a: center(flowNode(onlyA)), b: center(flowNode(onlyB)), s: center(flowNode(shared)) };
    for (const name of ["read", "edit", "read"]) {
      await mode(name);
      assert.strictEqual(frameDoc().querySelector(".react-flow"), pane, `${name} reuses the canvas element`);
      assert.deepEqual(viewport(), before.viewport, `${name} viewport`);
      for (const [id, was] of [[onlyA, before.a], [onlyB, before.b], [shared, before.s]] as const) {
        const now = center(flowNode(id));
        assert.closeTo(now.x, was.x, 0.01, `${name} ${id} x`); assert.closeTo(now.y, was.y, 0.01, `${name} ${id} y`);
      }
      assert.isTrue(flowNode(onlyA).classList.contains("selected"), `${name} keeps the selection`);
    }
    assert.lengthOf(frameDoc().querySelectorAll(".rg-dot-label"), 0);
    await screenshot("unified-read-cards");
  });

  it("keeps read as cards when clicked again and lets Tab navigate without changing data", async () => {
    await mode("read");
    const pane = frameDoc().querySelector(".react-flow");
    const before = JSON.stringify(await graph()),
      was = viewport();
    await click("view-mode-read");
    const canvas = frameDoc().querySelector('[data-keyboard-region="canvas"]');
    canvas.focus();
    canvas.dispatchEvent(
      new (frameWindow().KeyboardEvent)("keydown", {
        key: "Tab",
        code: "Tab",
        bubbles: true,
        cancelable: true,
      }),
    );
    await delay(350);
    assert.equal(canvas.dataset.viewMode, "read");
    assert.isUndefined(canvas.dataset.presentation);
    assert.isNull(byTestId("view-mode-overlay"));
    assert.lengthOf(frameDoc().querySelectorAll(".rg-dot-label,.rg-node-dots"), 0);
    assert.strictEqual(frameDoc().querySelector(".react-flow"), pane);
    assert.deepEqual(viewport(), was);
    assert.equal(JSON.stringify(await graph()), before);
  });

  it("keeps card arrows on the SVG and GPU path endpoints after zoom", async () => {
    const saved = Z().Prefs.get(settingsPref, true);
    try {
      for (const gpu of [false, true]) {
        await closeWorkbench();
        const config = settings();
        Z().Prefs.set(
          settingsPref,
          JSON.stringify({ ...config, dev: { ...config.dev, gpuOptimization: gpu } }),
          true,
        );
        await open();
        await mode("read");
        await fitCanvas();
        const w = frameWindow(),
          proto = w.CanvasRenderingContext2D.prototype,
          originals: any = {};
        let vertices: number[][] = [],
          triangles: number[][][] = [];
        for (const method of ["clearRect", "beginPath", "moveTo", "lineTo", "fill"]) {
          originals[method] = proto[method];
          proto[method] = function (...args: any[]) {
            if (this.canvas.classList.contains("rg-gpu-edge-canvas")) {
              if (method === "clearRect") triangles = [];
              if (method === "beginPath") vertices = [];
              if (method === "moveTo" || method === "lineTo")
                vertices.push([args[0], args[1]]);
              if (method === "fill" && vertices.length === 3)
                triangles.push(vertices.map((p) => [...p]));
            }
            return originals[method].apply(this, args);
          };
        }
        try {
          const pane = frameDoc().querySelector(".react-flow__pane"),
            r = pane.getBoundingClientRect();
          pane.dispatchEvent(
            new w.WheelEvent("wheel", {
              bubbles: true,
              cancelable: true,
              deltaY: 30,
              clientX: r.left + r.width / 2,
              clientY: r.top + r.height / 2,
            }),
          );
          await delay(300);
          const paths = Array.from(
            frameDoc().querySelectorAll(".react-flow__edge-path"),
          ) as any[];
          assert.isAbove(paths.length, 0);
          for (const path of paths) {
            const length = path.getTotalLength(),
              tip = path.getPointAtLength(length),
              last = path.getPointAtLength(Math.max(0, length - 0.01));
            const triangle = gpu
              ? triangles.find(
                  (points) =>
                    Math.hypot(points[0]![0]! - tip.x, points[0]![1]! - tip.y) < 0.1,
                )
              : path.parentElement
                  .querySelector('[data-testid="edge-arrow"]')
                  .getAttribute("points")
                  .split(" ")
                  .map((p: string) => p.split(",").map(Number));
            assert.isOk(triangle, "arrow is drawn at the actual endpoint");
            assert.closeTo(triangle[0][0], tip.x, 0.1);
            assert.closeTo(triangle[0][1], tip.y, 0.1);
            const bx = (triangle[1][0] + triangle[2][0]) / 2,
              by = (triangle[1][1] + triangle[2][1]) / 2;
            const ax = tip.x - bx,
              ay = tip.y - by,
              al = Math.hypot(ax, ay),
              dx = tip.x - last.x,
              dy = tip.y - last.y,
              len = Math.hypot(dx, dy);
            if (len > 0.001) {
              assert.closeTo(ax / al, dx / len, 0.04);
              assert.closeTo(ay / al, dy / len, 0.04);
            }
            assert.closeTo(al * viewport().zoom, 7, 0.1);
          }
        } finally {
          for (const method of Object.keys(originals)) proto[method] = originals[method];
        }
      }
    } finally {
      await closeWorkbench();
      Z().Prefs.set(settingsPref, saved, true);
      await open();
      await mode("edit");
    }
  });

  it("selects, multi-selects, focuses and clears overview nodes while retaining layer data and directed business arrows", async () => {
    const saved = JSON.stringify(await graph());
    for (const name of ["flat", "space"]) {
      await mode(name);
      await settle();
      await fitOverview();
      const node = byTestId(`overview-node-${second}-${shared}`);
      node.dispatchEvent(
        new (frameWindow().MouseEvent)("click", { bubbles: true, cancelable: true }),
      );
      await waitFor(() => byTestId(`layer-item-${second}`).classList.contains("is-active"));
      await waitFor(
        () => byTestId(`overview-node-default-${shared}`)?.dataset.selected === "true",
      );
      assert.equal(
        byTestId(`overview-node-${second}-${shared}`).dataset.selected,
        "true",
        "shared copies selected together",
      );
      assert.equal(byTestId("node-title").value, "Shared research idea");
      assert.isBelow(
        Number(byTestId(`overview-node-${second}-${onlyB}`).getAttribute("opacity")),
        1,
        "reader focus applies to unrelated nodes",
      );
      await click("open-settings");
      await click("settings-tab-appearance");
      await click("settings-select-group-focus");
      await fill("focus-opacity", "0.4");
      await waitFor(
        () =>
          Number(byTestId(`overview-node-${second}-${onlyB}`).getAttribute("opacity")) ===
          0.4,
      );
      await click("focus-enabled");
      await waitFor(
        () =>
          Number(byTestId(`overview-node-${second}-${onlyB}`).getAttribute("opacity")) ===
          1,
      );
      await click("focus-enabled");
      await waitFor(
        () =>
          Number(byTestId(`overview-node-${second}-${onlyB}`).getAttribute("opacity")) ===
          0.4,
      );
      frameDoc().querySelector(".rg-modal-head button").click();
      await waitFor(() => !byTestId("settings-dialog"));
      byTestId(`overview-node-default-${onlyA}`).dispatchEvent(
        new (frameWindow().MouseEvent)("click", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
        }),
      );
      await waitFor(
        () => byTestId(`overview-node-default-${onlyA}`).dataset.selected === "true",
      );
      assert.equal(byTestId(`overview-node-${second}-${shared}`).dataset.selected, "true");
      byTestId(`overview-node-${second}-${shared}`).dispatchEvent(
        new (frameWindow().MouseEvent)("click", {
          bubbles: true,
          cancelable: true,
          metaKey: true,
        }),
      );
      await waitFor(
        () => byTestId(`overview-node-${second}-${shared}`).dataset.selected !== "true",
      );
      assert.equal(
        byTestId(`overview-node-default-${onlyA}`).dataset.selected,
        "true",
        "Cmd toggles only the targeted identity",
      );
      const svg = byTestId("layer-overview-svg");
      svg.dispatchEvent(
        new (frameWindow().MouseEvent)("click", { bubbles: true, cancelable: true }),
      );
      await waitFor(
        () =>
          !frameDoc().querySelector(
            '[data-testid^="overview-node-"][data-selected="true"]',
          ),
      );
      const arrows = Array.from(
        frameDoc().querySelectorAll('[data-testid="overview-edge-arrow"]'),
      ) as any[];
      assert.isAbove(arrows.length, 0);
      for (const arrow of arrows) {
        const line = arrow.parentElement.querySelector("line"),
          tip = arrow.getAttribute("points").split(" ")[0].split(",").map(Number);
        assert.closeTo(tip[0], Number(line.getAttribute("x2")), 0.001);
        assert.closeTo(tip[1], Number(line.getAttribute("y2")), 0.001);
      }
      for (const line of Array.from(
        frameDoc().querySelectorAll('[data-testid^="overview-shared-"]'),
      ) as any[])
        assert.isNull(line.getAttribute("marker-end"));
      await contextMenuOn(byTestId(`overview-node-${second}-${shared}`));
      await waitTestId("ctx-copy-nodes");
      assert.equal(byTestId(`overview-node-${second}-${shared}`).dataset.selected, "true");
      frameDoc().body.dispatchEvent(
        new (frameWindow().KeyboardEvent)("keydown", { key: "Escape", bubbles: true }),
      );
      await contextMenuOn(frameDoc().querySelector('[data-overview-edge^="0:"] line'));
      await waitTestId("ctx-reverse-direction");
      await waitFor(() => byTestId("layer-item-default").classList.contains("is-active"));
      frameDoc().body.dispatchEvent(
        new (frameWindow().KeyboardEvent)("keydown", { key: "Escape", bubbles: true }),
      );
      assert.equal(
        JSON.stringify(await graph()),
        saved,
        "selection and focus preserve every layer",
      );
    }
    await mode("edit");
  });

  it("creates at the current camera position before the idle viewport save", async () => {
    await mode("edit");
    await click("layer-item-default");
    await showAll();
    await fitCanvas();
    const v = viewport(),
      r = frameDoc().querySelector(".react-flow").getBoundingClientRect(),
      c = center(flowNode(onlyA));
    const expected = { x: (c.x - r.left - v.x) / v.zoom, y: (c.y - r.top - v.y) / v.zoom };
    const sharedCenter = center(flowNode(shared)),
      sharedWorld = {
        x: (sharedCenter.x - r.left - v.x) / v.zoom,
        y: (sharedCenter.y - r.top - v.y) / v.zoom,
      };
    for (const name of ["flat", "space"]) {
      await mode(name);
      await fitOverview();
      const before = await graph(),
        known = new Set(before.nodes.map((node: any) => node.id));
      const svg = byTestId("layer-overview-svg"),
        w = frameWindow(),
        rect = svg.getBoundingClientRect();
      svg.dispatchEvent(
        new w.WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          deltaY: 120,
          clientX: rect.left + 100,
          clientY: rect.top + 80,
        }),
      );
      await new Promise((resolve) =>
        w.requestAnimationFrame(() => w.requestAnimationFrame(resolve)),
      );
      const dot = overviewDot("default", onlyA)!,
        other = overviewDot("default", shared)!;
      // MouseEvent 的 client 坐标按整像素保存，低缩放下允许相应的业务坐标误差。
      const scale =
        Math.hypot(dot.x - other.x, dot.y - other.y) /
        Math.hypot(expected.x - sharedWorld.x, expected.y - sharedWorld.y);
      const tolerance = 3 / scale;
      svg.dispatchEvent(
        new w.MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: dot.x,
          clientY: dot.y,
        }),
      );
      await click("ctx-new-node");
      await menuSelect("new-node-Idea");
      const created: any = await waitFor(async () => {
        const g = await graph();
        return g.nodes.find((node: any) => !known.has(node.id));
      });
      try {
        await waitFor(() => byTestId("node-title")?.value === created.title, {
          label: "create and layout completed",
        });
      } catch (error) {
        const latest = await graph();
        const diagnostic = {
          mode: name,
          projectId,
          created,
          layers: layersFor(latest),
          defaultLayout: projectLayer(latest, "default").layout,
          views: views(),
          overviewIds: Array.from(frameDoc().querySelectorAll('[data-testid^="overview-node-"]'))
            .map((element: any) => ({ id: element.dataset.testid, className: element.getAttribute("class") })),
          selectedCanvasIds: Array.from(frameDoc().querySelectorAll(".react-flow__node.selected"))
            .map((element: any) => element.dataset.id),
          activeDirectoryIds: Array.from(frameDoc().querySelectorAll('[data-testid^="directory-node-"].is-active'))
            .map((element: any) => element.dataset.testid),
          layerControls: Array.from(frameDoc().querySelectorAll('[data-testid^="layer-item-"]'))
            .map((element: any) => ({ id: element.dataset.testid, className: element.className })),
          detailTitle: byTestId("node-title")?.value,
          inlineTitle: byTestId("node-title-inline")?.value,
          notice: byTestId("notice")?.textContent,
          consoleErrors: Services.console.getMessageArray()
            .map((message: any) => message.message)
            .filter((message: string) => message.includes("workbench.js"))
            .slice(-4),
          body: frameDoc().body.textContent.slice(-1800),
        };
        note("review.camera.creationFailure", diagnostic);
        await flushNotes();
        throw new Error(`${error}; diagnostic=${JSON.stringify(diagnostic)}`);
      }
      const point = projectLayer(await graph(), "default").layout.find(
        (point: any) => point.nodeId === created.id,
      )!;
      assert.closeTo(point.x, expected.x, tolerance, `${name} current camera x`);
      assert.closeTo(point.y, expected.y, tolerance, `${name} current camera y`);
      assert.deepEqual(
        projectLayer(await graph(), second).layout,
        projectLayer(before, second).layout,
      );
      await click("undo");
      await waitFor(
        async () => !(await graph()).nodes.some((node: any) => node.id === created.id),
      );
    }
    await mode("edit");
  });

  it("draws a shared node once at the primary layer's position and writes moves back to the owning layer", async () => {
    await mode("edit");
    await click("layer-item-default");
    await showAll();
    await waitFor(() => byTestId("layer-item-default").classList.contains("is-active"));
    await fitCanvas();
    assert.lengthOf(frameDoc().querySelectorAll(`.react-flow__node[data-id="${shared}"]`), 1);
    const zoom = viewport().zoom, v = viewport();
    const topLeft = (id: string) => { const r = flowNode(id).getBoundingClientRect(), p = frameDoc().querySelector(".react-flow").getBoundingClientRect(); return { x: (r.left - p.left - viewport().x) / viewport().zoom, y: (r.top - p.top - viewport().y) / viewport().zoom }; };
    await waitFor(() => Math.abs(topLeft(shared).x - 20) < 0.5 && Math.abs(topLeft(shared).y - 40) < 0.5, { label: "default position" });
    // 单击切到第二层，再显式显示全部，检查共享节点的主层位置与视口。
    const aBefore = center(flowNode(onlyA));
    await click(`layer-item-${second}`);
    await showAll();
    await waitFor(() => Math.abs(topLeft(shared).x - 350) < 0.5 && Math.abs(topLeft(shared).y - 180) < 0.5, { label: "second position" });
    assert.deepEqual(viewport(), v); assert.closeTo(viewport().zoom, zoom, 1e-9);
    assert.closeTo(center(flowNode(onlyA)).x, aBefore.x, 0.01);
    // 拖共享节点：只改第二层的位置。拖只在默认层的节点：写回默认层。
    const defaultShared = await layoutOf("default", shared), secondB = await layoutOf(second, onlyB);
    await dragNode(shared, 61, 47);
    await waitFor(async () => (await layoutOf(second, shared)).x !== 350, { label: "second layer layout saved" });
    assert.closeTo((await layoutOf(second, shared)).x, 350 + (61 - DRAG_START) / viewport().zoom, 0.5);
    assert.deepEqual(await layoutOf("default", shared), defaultShared, "default layer keeps its own position");
    await dragNode(onlyA, -33, 29);
    await waitFor(async () => (await layoutOf("default", onlyA)).x !== 320, { label: "default layer layout saved" });
    assert.closeTo((await layoutOf("default", onlyA)).x, 320 - (33 + DRAG_START) / viewport().zoom, 0.5);
    assert.deepEqual(await layoutOf(second, onlyB), secondB);
    assert.notInclude(layersFor(await graph()).layers.find((l: any) => l.id === second)!.nodeIds, onlyA, "moving does not add membership");
  });

  it("magnet button snaps node centres to the background grid and remembers its state", async () => {
    await mode("edit");
    const toggle = () => byTestId("canvas-snap-toggle");
    assert.equal(toggle().getAttribute("aria-pressed"), "false", "off by default");
    // 非整数缩放下检查。
    const pane = frameDoc().querySelector(".react-flow__pane"), pr = pane.getBoundingClientRect();
    await fitCanvas();
    pane.dispatchEvent(new (frameWindow().WheelEvent)("wheel", { bubbles: true, cancelable: true, deltaY: 37, deltaMode: 0, clientX: pr.left + pr.width / 2, clientY: pr.top + pr.height / 2 }));
    await delay(300);
    assert.notEqual(viewport().zoom, Math.round(viewport().zoom * 10) / 10, "fractional zoom");
    const nodeBox = (id: string) => { const r = flowNode(id).getBoundingClientRect(), z = viewport().zoom; return { width: r.width / z, height: r.height / z }; };
    const onGrid = (value: number, gap: number) => Math.abs(value / gap - Math.round(value / gap)) * gap;
    // 关着：自由拖动，中心不在网格点上。
    await dragNode(onlyB, 37, 23);
    await waitFor(async () => (await layoutOf(second, onlyB)).x !== 640);
    const free = await layoutOf(second, onlyB), box = nodeBox(onlyB);
    assert.isAbove(onGrid(free.x + box.width / 2, 20) + onGrid(free.y + box.height / 2, 20), 0.05, "free drag is not snapped");
    await click("canvas-snap-toggle");
    await waitFor(() => toggle().getAttribute("aria-pressed") === "true");
    await waitFor(() => settings().canvas?.snapToGrid === true, { label: "snap persisted" });
    for (const name of ["edit", "read"]) {
      await mode(name);
      const was = await layoutOf(second, onlyB);
      await dragNode(onlyB, name === "edit" ? 43 : -29, name === "read" ? 31 : 17);
      await waitFor(async () => { const p = await layoutOf(second, onlyB); return p.x !== was.x || p.y !== was.y; }, { label: `${name} snapped move saved` });
      const p = await layoutOf(second, onlyB), b = nodeBox(onlyB);
      assert.closeTo(onGrid(p.x + b.width / 2, 20), 0, 0.3, `${name}: centre x on grid`);
      assert.closeTo(onGrid(p.y + b.height / 2, 20), 0, 0.3, `${name}: centre y on grid`);
      // 屏幕上：节点中心正对一个背景网格点。
      const c = center(flowNode(onlyB)), r = frameDoc().querySelector(".react-flow").getBoundingClientRect(), vp = viewport();
      assert.closeTo(onGrid((c.x - r.left - vp.x) / vp.zoom, 20), 0, 0.6, `${name}: screen x on grid`);
      assert.closeTo(onGrid((c.y - r.top - vp.y) / vp.zoom, 20), 0, 0.6, `${name}: screen y on grid`);
    }
    // 换一个间距，重新打开：状态还在，按新间距吸附。
    await closeWorkbench();
    const stored = settings();
    Z().Prefs.set(settingsPref, JSON.stringify({ ...stored, canvas: { ...stored.canvas, gridGap: 32 } }), true);
    await open();
    await mode("edit"); await fitCanvas();
    assert.equal(toggle().getAttribute("aria-pressed"), "true", "state survives reopening");
    assert.equal(byTestId("grid-background").dataset.gridGap, "32");
    const was = await layoutOf(second, onlyB);
    await dragNode(onlyB, 51, -45);
    await waitFor(async () => { const p = await layoutOf(second, onlyB); return p.x !== was.x || p.y !== was.y; });
    const p = await layoutOf(second, onlyB), b = nodeBox(onlyB);
    assert.closeTo(onGrid(p.x + b.width / 2, 32), 0, 0.3); assert.closeTo(onGrid(p.y + b.height / 2, 32), 0, 0.3);
    await click("canvas-snap-toggle");
    await waitFor(() => settings().canvas?.snapToGrid === false);
  });

  it("uses one background in all four views and follows the appearance settings", async () => {
    const read = async (name: string) => {
      await mode(name);
      if (name === "flat" || name === "space") await settle();
      const el = await waitTestId("grid-background"), style = frameWindow().getComputedStyle(el), circle = el.querySelector("circle");
      return { gap: el.dataset.gridGap, size: el.dataset.gridSize, color: frameWindow().getComputedStyle(circle).fill, opacity: circle.getAttribute("fill-opacity"), background: style.backgroundColor };
    };
    const looks: Record<string, any> = {};
    for (const name of ["edit", "read", "flat", "space"]) looks[name] = await read(name);
    for (const name of ["read", "flat", "space"]) assert.deepEqual(looks[name], looks.edit, `${name} background`);
    assert.equal(looks.edit.gap, "32");
    assert.lengthOf(frameDoc().querySelectorAll(".react-flow__background"), 0, "no second background implementation");
    // 二维画布里网格点画在画布坐标的网格点上：视口平移后图案跟着走。
    await mode("edit");
    const pattern = () => byTestId("grid-background").querySelector("pattern");
    const vp = viewport(), step = Number(pattern().getAttribute("width"));
    const offset = (value: number) => ((value % step) + step) % step;
    assert.closeTo(Number(pattern().getAttribute("x")) + step / 2, offset(vp.x), 0.01);
    assert.closeTo(Number(pattern().getAttribute("y")) + step / 2, offset(vp.y), 0.01);
    assert.closeTo(step / vp.zoom / 32, Math.round(step / vp.zoom / 32), 1e-6);
    // 改外观设置：五种视图一起变。
    await closeWorkbench();
    const stored = settings();
    Z().Prefs.set(settingsPref, JSON.stringify({ ...stored, canvas: { ...stored.canvas, gridGap: 24, gridSize: 2, backgroundColor: "#102030", gridColor: "#ff8800" } }), true);
    await open();
    for (const name of ["edit", "read", "flat", "space"]) {
      const look = await read(name);
      assert.deepEqual(look, { gap: "24", size: "2", color: "rgb(255, 136, 0)", opacity: "1", background: "rgb(16, 32, 48)" }, name);
    }
    await screenshot("unified-background-custom");
    await closeWorkbench();
    Z().Prefs.set(settingsPref, JSON.stringify({ ...stored, canvas: { ...stored.canvas, gridGap: 20, gridSize: 1, backgroundColor: "", gridColor: "" } }), true);
    await open();
  });

  it("selects the primary layer in flat view without leaving it and keeps the place when going 2D", async () => {
    await mode("edit"); await click("layer-item-default");
    await showAll();
    await waitFor(() => byTestId("layer-item-default").classList.contains("is-active"));
    const inCanvas = center(flowNode(onlyA));
    await mode("flat"); await settle();
    // 平铺用的就是主图层的二维视口：主图层的节点和二维画布里在同一个位置。
    assert.closeTo(overviewDot("default", onlyA)!.x, inCanvas.x, 1); assert.closeTo(overviewDot("default", onlyA)!.y, inCanvas.y, 1);
    await fitOverview();
    const before = { a: overviewDot("default", onlyA)!, s: overviewDot(second, shared)!, b: overviewDot(second, onlyB)! };
    await screenshot("layer-views-flat");
    const storedBefore = JSON.stringify(views().viewports?.[`${projectId}:${second}`] ?? null);
    clickEl(byTestId(`overview-plane-face-${second}`));
    await waitFor(() => byTestId(`layer-item-${second}`).classList.contains("is-active"), { label: "second becomes primary" });
    assert.equal(byTestId("layer-overview")?.dataset.mode, "flat", "single click stays in flat view");
    assert.equal(byTestId(`overview-plane-${second}`).dataset.active, "true");
    assert.lengthOf(frameDoc().querySelectorAll('[data-testid^="overview-plane-face-"]'), 3, "visible layers unchanged");
    for (const [layer, id, was] of [["default", onlyA, before.a], [second, shared, before.s], [second, onlyB, before.b]] as const) {
      const now = overviewDot(layer, id)!;
      assert.closeTo(now.x, was.x, 0.01, `${id} does not jump on select`); assert.closeTo(now.y, was.y, 0.01);
    }
    await waitFor(() => views().selected?.[projectId] === second && JSON.stringify(views().viewports?.[`${projectId}:${second}`] ?? null) !== storedBefore, { label: "selection and viewport persisted" });
    // 切到二维：所选图层的节点还在平铺里的屏幕位置，缩放不变。
    const flatZoom = views().viewports[`${projectId}:${second}`].zoom;
    for (const name of ["read", "edit", "read"]) {
      await mode(name);
      await waitFor(() => flowNode(onlyB));
      assert.closeTo(viewport().zoom, flatZoom, 1e-6, `${name} zoom; stored=${JSON.stringify(views().viewports)} selected=${views().selected?.[projectId]}`);
      for (const [id, was] of [[shared, before.s], [onlyB, before.b]] as const) {
        const now = center(flowNode(id));
        assert.closeTo(now.x, was.x, 1, `${name}: ${id} x`); assert.closeTo(now.y, was.y, 1, `${name}: ${id} y`);
      }
      await mode("flat"); await settle();
      const back = overviewDot(second, onlyB)!;
      assert.closeTo(back.x, before.b.x, 1); assert.closeTo(back.y, before.b.y, 1);
    }
    // 双击进入二维画布。
    const face = byTestId("overview-plane-face-default");
    clickEl(face); face.dispatchEvent(new (frameWindow().MouseEvent)("dblclick", { bubbles: true, cancelable: true, view: frameWindow() }));
    await waitFor(() => !byTestId("layer-overview") && frameDoc().querySelector(".react-flow"), { label: "double click opens the canvas" });
    assert.isTrue(byTestId("layer-item-default").classList.contains("is-active"));
  });

  it("selects in overview, keeps the camera, and flat/overview/2D agree on where the layer is", async () => {
    await mode("space"); await fitOverview();
    await waitTestId("layer-gap");
    const dotsBefore = { a: overviewDot("default", onlyA)!, b: overviewDot(second, onlyB)! };
    clickEl(byTestId(`overview-label-${second}`));
    await waitFor(() => byTestId(`layer-item-${second}`).classList.contains("is-active"));
    assert.equal(byTestId("layer-overview")?.dataset.mode, "space", "single click stays in overview");
    const dotsAfter = { a: overviewDot("default", onlyA)!, b: overviewDot(second, onlyB)! };
    assert.closeTo(dotsAfter.a.x, dotsBefore.a.x, 0.01, "selecting does not reset the camera"); assert.closeTo(dotsAfter.b.y, dotsBefore.b.y, 0.01);
    await screenshot("layer-views-space");
    const planeCenter = faceCenter(second);
    // 总览 → 平铺：主图层的平面中心留在原处。
    await mode("flat"); await settle();
    const flatCenter = faceCenter(second);
    assert.closeTo(flatCenter.x, planeCenter.x, 1.5, "flat keeps the selected layer in place"); assert.closeTo(flatCenter.y, planeCenter.y, 1.5);
    // 平铺 → 二维：节点位置一致。
    const dot = overviewDot(second, onlyB)!;
    await mode("read");
    await waitFor(() => flowNode(onlyB));
    assert.closeTo(center(flowNode(onlyB)).x, dot.x, 1); assert.closeTo(center(flowNode(onlyB)).y, dot.y, 1);
    // 键盘：回车先选层，已是主图层时再按进入画布。
    await mode("space"); await settle();
    const node = await waitTestId(`overview-node-default-${onlyA}`);
    node.dispatchEvent(new (frameWindow().KeyboardEvent)("keydown", { key: "Enter", bubbles: true }));
    await waitFor(() => byTestId("layer-item-default").classList.contains("is-active"));
    assert.isNotNull(byTestId("layer-overview"), "first Enter only selects");
    (await waitTestId(`overview-node-default-${onlyA}`)).dispatchEvent(new (frameWindow().KeyboardEvent)("keydown", { key: "Enter", bubbles: true }));
    await waitFor(() => !byTestId("layer-overview") && frameDoc().querySelector(".react-flow"), { label: "second Enter opens" });
  });

  it("animates flat and overview switches, survives rapid toggles and respects reduced motion", async () => {
    await mode("flat"); await fitOverview();
    const flatRest = { a: overviewDot("default", onlyA)!, b: overviewDot(second, onlyB)! };
    await click("view-mode-space");
    await waitFor(() => byTestId("layer-overview")?.dataset.transition === "running", { label: "transition starts", timeout: 2000 });
    const mid = overviewDot("default", onlyA)!;
    await settle();
    const spaceRest = { a: overviewDot("default", onlyA)!, b: overviewDot(second, onlyB)! };
    assert.isAbove(Math.hypot(spaceRest.a.x - flatRest.a.x, spaceRest.a.y - flatRest.a.y) + Math.hypot(spaceRest.b.x - flatRest.b.x, spaceRest.b.y - flatRest.b.y), 5, "views differ");
    note("layer-views.transition", { flatRest, mid, spaceRest });
    // 快速来回切：最后停在和不带动画时一样的位置。
    for (const name of ["flat", "space", "flat", "space", "flat"]) { await click(`view-mode-${name}`); await delay(45); }
    await settle();
    assert.equal(byTestId("layer-overview").dataset.mode, "flat");
    assert.closeTo(overviewDot("default", onlyA)!.x, flatRest.a.x, 0.01); assert.closeTo(overviewDot(second, onlyB)!.y, flatRest.b.y, 0.01);
    assert.equal(byTestId("view-mode-flat").getAttribute("aria-pressed"), "true");
    // 过渡途中滚轮缩放：过渡立刻让位，缩放照常生效。
    await click("view-mode-space");
    await waitFor(() => byTestId("layer-overview")?.dataset.transition === "running", { timeout: 2000 });
    const svg = byTestId("layer-overview-svg"), r = svg.getBoundingClientRect();
    svg.dispatchEvent(new (frameWindow().WheelEvent)("wheel", { bubbles: true, cancelable: true, deltaY: -2, deltaMode: 1, clientX: r.left + 200, clientY: r.top + 200 }));
    await waitFor(() => !byTestId("layer-overview").dataset.transition, { label: "interaction cancels transition", timeout: 1000 });
    await delay(80);
    const zoomed = overviewDot("default", onlyA)!;
    assert.closeTo(zoomed.x, r.left + 200 + (spaceRest.a.x - r.left - 200) * 2 ** 0.1, 0.05, "wheel applied on top of the overview camera");
    await click("layers-reset-view"); await delay(80);
    assert.closeTo(overviewDot("default", onlyA)!.x, spaceRest.a.x, 0.01);
    // 减少动态效果：直接切换。
    Z().Prefs.set("ui.prefersReducedMotion", 1, true);
    await waitFor(() => frameWindow().matchMedia("(prefers-reduced-motion: reduce)").matches, { label: "reduced motion on" });
    let ran = false;
    const observer = new (frameWindow().MutationObserver)(() => { if (byTestId("layer-overview")?.dataset.transition) ran = true; });
    observer.observe(byTestId("layer-overview"), { attributes: true });
    await click("view-mode-flat"); await delay(120); await click("view-mode-space"); await delay(120);
    observer.disconnect();
    assert.isFalse(ran, "no transition with reduced motion");
    assert.closeTo(overviewDot("default", onlyA)!.x, spaceRest.a.x, 0.01);
    Z().Prefs.clear("ui.prefersReducedMotion", true);
    await waitFor(() => !frameWindow().matchMedia("(prefers-reduced-motion: reduce)").matches);
  });

  it("joins the copies of a pierced node with a straight solid line that is not a relation", async () => {
    const edgesBefore = JSON.stringify((await graph()).edges);
    for (const name of ["flat", "space"]) {
      await mode(name); await fitOverview();
      const line = await waitTestId(`overview-shared-${shared}`);
      const points = line.getAttribute("points").trim().split(" ");
      assert.lengthOf(points, 2, "one straight segment between the two copies");
      const a = overviewDot("default", shared)!, b = overviewDot(second, shared)!, r = byTestId("layer-overview-svg").getBoundingClientRect();
      assert.closeTo(Number(points[0].split(",")[0]), a.x - r.left, 0.01); assert.closeTo(Number(points[1].split(",")[1]), b.y - r.top, 0.01);
      assert.isNull(line.getAttribute("stroke-dasharray")); assert.equal(frameWindow().getComputedStyle(line).strokeDasharray, "none");
      assert.isNull(byTestId(`overview-shared-${onlyA}`), "only nodes present in several layers are joined");
    }
    await click(`layer-visible-${second}`);
    await waitFor(() => !byTestId(`overview-shared-${shared}`), { label: "line follows visibility" });
    await click("layer-visible-default"); await click(`layer-visible-${empty}`);
    await waitTestId("layers-empty");
    assert.lengthOf(frameDoc().querySelectorAll('[data-testid^="overview-plane-face-"]'), 0);
    assert.isNull(byTestId("layers-show-all"));
    await click("layer-visible-default");
    await click(`layer-visible-${second}`);
    await click(`layer-visible-${empty}`);
    await waitTestId(`overview-shared-${shared}`);
    assert.equal(JSON.stringify((await graph()).edges), edgesBefore, "no relation was created");
  });

  it("normalizes wheel units and keeps the pointer anchor in flat and overview", async () => {
    for (const name of ["flat", "space"]) {
      await mode(name); await fitOverview();
      const node = await waitTestId(`overview-node-default-${onlyA}`);
      const svg = byTestId("layer-overview-svg"), rect = svg.getBoundingClientRect();
      const circle = node.querySelector("circle:last-of-type"), before = Number(circle.getAttribute("cx"));
      const anchor = before + 40;
      const event = new (frameWindow().WheelEvent)("wheel", { bubbles: true, cancelable: true, deltaY: -4, deltaMode: 1, clientX: rect.left + anchor, clientY: rect.top + 100 });
      svg.dispatchEvent(event);
      assert.isTrue(event.defaultPrevented);
      // 浏览器会把合成事件的坐标取整，按事件实际带的坐标算锚点。
      const at = event.clientX - rect.left;
      await waitFor(() => Number(byTestId(`overview-node-default-${onlyA}`).querySelector("circle:last-of-type").getAttribute("cx")) !== before);
      assert.closeTo(Number(byTestId(`overview-node-default-${onlyA}`).querySelector("circle:last-of-type").getAttribute("cx")), at + (before - at) * 2 ** 0.2, 0.01, name);
    }
    // 平铺里缩放平移后切二维，再回来：位置一致，最后一帧不丢。
    await mode("flat"); await settle();
    const svg = byTestId("layer-overview-svg"), r = svg.getBoundingClientRect();
    svg.dispatchEvent(new (frameWindow().WheelEvent)("wheel", { bubbles: true, cancelable: true, deltaY: 3, deltaMode: 1, clientX: r.left + 100, clientY: r.top + 100 }));
    await click("view-mode-edit");
    await waitFor(() => flowNode(onlyA));
    const primary = byTestId("layer-item-default").classList.contains("is-active") ? "default" : second;
    const probe = primary === "default" ? onlyA : onlyB;
    const inCanvas = center(flowNode(probe));
    await mode("flat"); await settle();
    const dot = overviewDot(primary, probe)!;
    assert.closeTo(dot.x, inCanvas.x, 1); assert.closeTo(dot.y, inCanvas.y, 1);
  });

  it("migrates a stored legacy overlay overview mode", async () => {
    await closeWorkbench();
    const stored = views();
    Z().Prefs.set(viewsPref, JSON.stringify({ ...stored, modes: { ...stored.modes, [projectId]: "overlay" } }), true);
    Z().Prefs.set("extensions.zotero.researchgraph.ui.viewMode", "overlay", true);
    await open();
    await waitFor(() => frameDoc().querySelector(`[data-keyboard-region="canvas"]`)?.dataset.viewMode === "read", { label: "legacy overlay falls back to read cards" });
    assert.isNull(byTestId("view-mode-overlay"));
    assert.equal(byTestId("view-mode-read").getAttribute("aria-pressed"), "true");
    assert.isNull(byTestId("layer-overview"));
    await click("layer-show-overview");
    await delay(150);
    assert.isNull(byTestId("layer-overview"), "showing all layers stays on the canvas");
    assert.lengthOf(canvasIds(), 3);
    await mode("space");
    assert.equal(byTestId("view-mode-space").getAttribute("aria-pressed"), "true");
  });

  it("shares the same node menu across all four views", async () => {
    await mode("edit"); await click(`layer-item-${second}`);
    await showAll();
    let expected: string[] = [];
    for (const name of ["edit", "read", "flat", "space"]) {
      await mode(name);
      if (name === "flat" || name === "space") await fitOverview();
      const node = name === "flat" || name === "space" ? await waitTestId(`overview-node-${second}-${shared}`) : await waitFor(() => flowNode(shared));
      await contextMenuOn(node);
      const ids = Array.from(byTestId("context-menu").querySelectorAll("[data-testid]")).map((el: any) => el.dataset.testid);
      if (!expected.length) expected = ids; else assert.deepEqual(ids, expected, name);
      await menuSelect("copy-nodes");
    }
    // 在多图层视图里右键别的图层的节点：菜单对着那一层，画面不跳。
    await mode("flat"); await fitOverview();
    const before = overviewDot("default", onlyA)!;
    await contextMenuOn(await waitTestId(`overview-node-default-${onlyA}`));
    await waitFor(() => byTestId("layer-item-default").classList.contains("is-active"));
    const after = overviewDot("default", onlyA)!;
    assert.closeTo(after.x, before.x, 0.01); assert.closeTo(after.y, before.y, 0.01);
    await menuSelect("copy-nodes");
  });

  it("pastes node identity into a different layer and does not duplicate on repeat", async () => {
    await mode("read");
    await contextMenuOn(flowNode(onlyA)); await menuSelect("copy-nodes");
    await click(`layer-item-${empty}`);
    for (let i = 0; i < 2; i++) {
      await contextMenuOn(frameDoc().querySelector(".react-flow__pane")); await menuSelect("paste-nodes");
      await waitFor(async () => layersFor(await graph()).layers.find((l: any) => l.id === empty)?.nodeIds.includes(onlyA));
    }
    const g = await graph();
    assert.lengthOf(g.nodes.filter((n: any) => n.id === onlyA), 1);
    assert.deepEqual(layersFor(g).layers.find((l: any) => l.id === empty)!.nodeIds, [onlyA]);
  });

  it("handles native clipboard events without taking over text editing", async () => {
    await mode("edit");
    clickEl(flowNode(shared));
    await waitFor(() => byTestId("node-title")?.value === "Shared research idea");
    await contextMenuOn(flowNode(shared)); await menuSelect("copy-nodes");
    const win = frameWindow(), data = new win.DataTransfer();
    const copy = new win.ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: data });
    frameDoc().body.dispatchEvent(copy);
    assert.isTrue(copy.defaultPrevented);
    assert.include(copy.clipboardData.getData("application/x-researchgraph-nodes"), shared);
    await click(`layer-item-${empty}`);
    const paste = new win.ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data });
    paste.clipboardData.setData("application/x-researchgraph-nodes", copy.clipboardData.getData("application/x-researchgraph-nodes"));
    frameDoc().body.dispatchEvent(paste); assert.isTrue(paste.defaultPrevented);
    await waitFor(() => byTestId("node-title")?.value === "Shared research idea");
    const textPaste = new win.ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data });
    byTestId("node-title").dispatchEvent(textPaste); assert.isFalse(textPaste.defaultPrevented);
    const textCopy = new win.ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: new win.DataTransfer() });
    byTestId("node-title").dispatchEvent(textCopy); assert.isFalse(textCopy.defaultPrevented);
    await waitFor(async () => layersFor(await graph()).layers.find((l: any) => l.id === empty)?.nodeIds.includes(shared), { label: "paste shared the node" });
  });

  it("cross-layer operations land in the right layer and never damage the others", async () => {
    // 显式准备跨层夹具，避免依赖前两个剪贴板用例是否完成。
    await closeWorkbench();
    await app().mutation.apply(shareNodesOps(await graph(), [onlyA, shared], empty), { projectId });
    await open();
    // 默认层 shared、onlyA；第二层 shared、onlyB；第三层（主图层）onlyA、shared。
    await mode("edit"); await click(`layer-item-${empty}`);
    await showAll();
    await waitFor(() => byTestId(`layer-item-${empty}`).classList.contains("is-active"));
    const membership = async () => Object.fromEntries(layersFor(await graph()).layers.map((l: any) => [l.id, [...l.nodeIds].sort()]));
    // 给只在第二层的节点加子节点：新节点和连线进第二层，不进主图层。
    await contextMenuOn(flowNode(onlyB));
    const addChild = byTestId("ctx-add-child");
    assert.isNotNull(addChild);
    clickEl(addChild);
    const firstType = await waitFor(() => Array.from(byTestId("context-menu").querySelectorAll('[data-testid^="ctx-add-"]')).find((el: any) => el.dataset.testid !== "ctx-add-child" && el.dataset.testid !== "ctx-add-papers" && !el.dataset.testid.includes("link")) as any, { label: "child type" });
    const nodesBefore = (await graph()).nodes.length;
    clickEl(firstType);
    await waitFor(async () => (await graph()).nodes.length === nodesBefore + 1, { label: "child created" });
    const g1 = await graph(), child = g1.nodes.find((n: any) => ![shared, onlyA, onlyB].includes(n.id)).id;
    const layers1 = layersFor(g1).layers;
    assert.include(layers1.find((l: any) => l.id === second)!.nodeIds, child, "child belongs to the layer of its parent");
    assert.notInclude(layers1.find((l: any) => l.id === empty)!.nodeIds, child);
    assert.notInclude(layers1.find((l: any) => l.id === "default")!.nodeIds, child);
    assert.lengthOf(projectLayer(g1, second).edges.filter((e: any) => e.sourceId === onlyB && e.targetId === child), 1);
    frameDoc().activeElement?.dispatchEvent(new (frameWindow().KeyboardEvent)("keydown", { key: "Escape", bubbles: true }));
    await waitFor(() => flowNode(child));
    // 删除只在第二层的节点：实体删除，别的图层不受影响。
    const defaultEdges = JSON.stringify(projectLayer(await graph(), "default").edges);
    await contextMenuOn(flowNode(child)); await menuSelect("delete");
    await waitFor(async () => !(await graph()).nodes.some((n: any) => n.id === child), { label: "child deleted" });
    // 删除多层共享的节点：只从显示它的那一层（主图层）移除，其他图层和它们的连线、位置都在。
    const beforeRemove = await membership(), secondLayout = await layoutOf(second, shared), defaultLayout = await layoutOf("default", shared);
    await contextMenuOn(flowNode(shared)); await menuSelect("delete");
    await waitFor(async () => !(await membership())[empty].includes(shared), { label: "removed from the primary layer" });
    const afterRemove = await membership();
    assert.deepEqual(afterRemove.default, beforeRemove.default); assert.deepEqual(afterRemove[second], beforeRemove[second]);
    assert.isTrue((await graph()).nodes.some((n: any) => n.id === shared), "the node itself survives");
    assert.equal(JSON.stringify(projectLayer(await graph(), "default").edges), defaultEdges, "default layer relations untouched");
    assert.deepEqual(await layoutOf(second, shared), secondLayout); assert.deepEqual(await layoutOf("default", shared), defaultLayout);
    await waitFor(() => flowNode(shared), { label: "still drawn from another visible layer" });
    // 撤销：归属回来。
    frameDoc().body.dispatchEvent(new (frameWindow().KeyboardEvent)("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true }));
    await waitFor(async () => (await membership())[empty].includes(shared), { label: "undo restores membership" });
    assert.deepEqual(await membership(), beforeRemove);
  });

  it("waits for the selected project's graph before saving evidence", async () => {
    const destination = `${projectId}-evidence-target`, targetNode = `${destination}-root`;
    await app().mutation.apply([
      { kind: "project.create", value: { id: destination, title: "Evidence destination" } },
      { kind: "node.create", value: { id: targetNode, projectId: destination, type: "Question", title: "Destination question" } },
    ], { projectId: destination });
    const paper = await createPaper("Evidence target switching");
    const originalGraph = JSON.stringify(await graph());
    Z().ResearchGraph.hooks.dispatch({ type: "createEvidence", drafts: [{
      paper: { library: "u", itemKey: paper.key }, attachmentKey: null, annotationKey: null,
      pageIndex: null, pageLabel: null, quote: "Target switching regression", title: "Evidence target switching",
    }] });
    await waitFor(() => byTestId("target-node")?.options.length && !byTestId("evidence-submit")?.disabled);
    const handlers = app().handlers, getGraph = handlers.getGraph;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    handlers.getGraph = async (args: any) => {
      if (args.projectId === destination) await gate;
      return getGraph(args);
    };
    try {
      await fill("target-project", destination);
      await waitFor(() => byTestId("evidence-submit")?.disabled, { label: "cannot submit stale project graph" });
    } finally {
      handlers.getGraph = getGraph;
      release();
    }
    await waitFor(() => Array.from(byTestId("target-node")?.options ?? []).some((option: any) => option.value === targetNode) && !byTestId("evidence-submit")?.disabled);
    await fill("target-node", targetNode);
    await fill("evidence-relation", "supports");
    await click("evidence-submit");
    await waitFor(() => !byTestId("evidence-submit"), { label: "evidence saved in destination" });
    const saved = await app().repository.getGraph(destination);
    assert.lengthOf(saved.evidence, 1);
    assert.isTrue(saved.evidenceLinks.some((link: any) => link.nodeId === targetNode));
    assert.equal(JSON.stringify(await graph()), originalGraph, "source project remains intact");
  });

  it("controls paper counts from the paper plugin and remembers the setting", async () => {
    const countsProject = `${projectId}-counts`, root = `${countsProject}-root`;
    const paper = await createPaper("Count display source");
    await seedGraph(countsProject, [{ id: root, type: "Idea", title: "Count display node", x: 0, y: 0 }]);
    await app().handlers.applyOps({ projectId: countsProject, ops: [{ kind: "paperLink.create", value: { projectId: countsProject, nodeId: root, library: "u", itemKey: paper.key } }] });
    await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId: countsProject, nodeId: root });
    await waitFor(() => flowNode(root));
    await mode("edit");
    await waitFor(() => flowNode(root).querySelector('[data-testid="node-paper-count"]')?.textContent.includes("1"));
    const pluginSettings = async () => {
      await click("open-settings");
      await click("settings-tab-usage");
      await click("settings-select-plugin-paper");
      await waitTestId("show-paper-counts");
    };
    await pluginSettings();
    await click("show-paper-counts");
    await waitFor(() => !flowNode(root).querySelector('[data-testid="node-paper-count"]'));
    await waitFor(() => settings().showPaperCounts === false);
    frameDoc().querySelector(".rg-modal-head button").click();
    await closeWorkbench(); await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId: countsProject, nodeId: root });
    await waitFor(() => flowNode(root));
    assert.isNull(flowNode(root).querySelector('[data-testid="node-paper-count"]'));
    await pluginSettings();
    assert.isFalse(byTestId("show-paper-counts").checked);
    await click("setting-reset-show-paper-counts");
    await waitFor(() => !!flowNode(root).querySelector('[data-testid="node-paper-count"]'));
    frameDoc().querySelector(".rg-modal-head button").click();
  });

  it("stays responsive in overview with a large multi-layer graph", async function () {
    const big = `${projectId}-big`, count = 1500;
    const nodes = Array.from({ length: count }, (_, i) => ({ id: `${big}-n${i}`, type: "Idea", title: `Node ${i}`, x: (i % 50) * 240, y: Math.floor(i / 50) * 120 }));
    await seedGraph(big, nodes, Array.from({ length: count - 1 }, (_, i) => ({ source: `${big}-n${i}`, target: `${big}-n${i + 1}`, type: "supports" })));
    for (const layer of ["l2", "l3"]) {
      await app().mutation.apply(createLayerOps(await app().repository.getGraph(big), `${big}-${layer}`, layer), { projectId: big });
      await app().mutation.apply(shareNodesOps(await app().repository.getGraph(big), nodes.filter((_, i) => i % 3 === 0).map(n => n.id), `${big}-${layer}`), { projectId: big });
    }
    await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId: big, nodeId: nodes[0]!.id });
    await waitFor(() => byTestId("node-title")?.value === "Node 0");
    await showAll();
    const frames = async (name: string) => {
      await mode(name); await settle(); await click("layers-reset-view"); await delay(500);
      const svg = byTestId("layer-overview-svg"), r = svg.getBoundingClientRect(), w = frameWindow();
      const times: number[] = [];
      let previous = await new Promise<number>(resolve => w.requestAnimationFrame(resolve));
      const firstNode=frameDoc().querySelector('[data-testid^="overview-node-"]');
      let added=0;
      const observer=new w.MutationObserver((records:any[])=>{for(const record of records)added+=record.addedNodes.length;});
      observer.observe(svg,{childList:true,subtree:true});
      svg.dispatchEvent(new w.PointerEvent("pointerdown", { bubbles: true, clientX: r.left + 200, clientY: r.top + 200, buttons: 1, pointerId: 1 }));
      for (let i = 0; i < 90; i++) {
        svg.dispatchEvent(new w.PointerEvent("pointermove", { bubbles: true, clientX: r.left + 200 + i * .5, clientY: r.top + 200 + i * .1, buttons: 1, pointerId: 1 }));
        const time=await new Promise<number>(resolve => w.requestAnimationFrame(resolve));
        if(i>=10)times.push(time-previous);
        previous=time;
      }
      observer.disconnect();
      assert.equal(added,0,"camera motion reuses existing SVG elements");
      assert.strictEqual(frameDoc().querySelector('[data-testid^="overview-node-"]'),firstNode);
      svg.dispatchEvent(new w.PointerEvent("pointerup", { bubbles: true, clientX: r.left + 245, clientY: r.top + 209, buttons: 0, pointerId: 1 }));
      times.sort((a, b) => a - b);
      return { median: times[Math.floor(times.length*.5)]!, p95: times[Math.ceil(times.length*.95)-1]!, worst: times[times.length-1]!, samples:times.length, added,
        drawn: Array.from(frameDoc().querySelectorAll('[data-testid^="overview-node-"]')).filter((el:any)=>el.style.display!=="none").length };
    };
    const space = await frames("space"), flat = await frames("flat");
    note("layer-views.performance", { nodes: count, layers: 3, hidden: frameDoc().visibilityState, space, flat });
    await screenshot("layer-views-big");
    // 窗口被挡住时浏览器会把帧率降到很低，这时只记录不判定。
    if (frameDoc().visibilityState === "visible") {
      assert.isAtMost(space.median, 20, "overview median close to 16.7ms");
      assert.isAtMost(flat.median, 20, "flat median close to 16.7ms");
      assert.isAtMost(space.p95, 33, "overview P95");
      assert.isAtMost(flat.p95, 33, "flat P95");
    }
  });
});
