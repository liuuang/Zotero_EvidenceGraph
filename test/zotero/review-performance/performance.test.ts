import { assert } from "chai";
import { Z, win, waitFor, note, flushNotes } from "../_helpers";
import {
  app,
  byTestId,
  click,
  closeWorkbench,
  contextMenuOn,
  frameDoc,
  frameWindow,
  menuSelect,
  nodeEl,
  openWorkbench,
  seedGraph,
} from "../p1/_ui";
import { createLayerOps, shareNodesOps } from "../../../src/domain/layers";
import { DEFAULT_SETTINGS } from "../../../src/domain/settings";

describe("first review real canvas performance observations", function () {
  this.timeout(360000);
  const settingsKey = "extensions.zotero.researchgraph.ui.settings";
  let originalSettings: unknown;
  const delay = (ms: number) => Z().Promise.delay(ms);
  const frame = () =>
    new Promise<number>((resolve, reject) => {
      const w = frameWindow();
      const timeout = w.setTimeout(
        () =>
          reject(
            new Error(
              `requestAnimationFrame stalled; visibility=${w.document.visibilityState}`,
            ),
          ),
        5000,
      );
      w.requestAnimationFrame((time: number) => {
        w.clearTimeout(timeout);
        resolve(time);
      });
    });
  const center = (element: any) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };
  const viewport = () => {
    const w = frameWindow();
    const element = frameDoc().querySelector(".react-flow__viewport");
    const matrix = new w.DOMMatrix(w.getComputedStyle(element).transform);
    return { x: matrix.e, y: matrix.f, zoom: matrix.a };
  };
  const mouse = (
    element: any,
    type: string,
    x: number,
    y: number,
    buttons: number,
    ctrlKey = false,
  ) => {
    const w = frameWindow();
    element.dispatchEvent(
      new w.MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: w,
        clientX: x,
        clientY: y,
        button: 0,
        buttons,
        ctrlKey,
      }),
    );
  };
  const pointer = (element: any, type: string, x: number, y: number, buttons: number) => {
    element.dispatchEvent(
      new (frameWindow().PointerEvent)(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: x,
        clientY: y,
        button: 0,
        buttons,
        pointerId: 1,
        isPrimary: true,
        pointerType: "mouse",
      }),
    );
  };
  const selectNode = async (id: string, ctrlKey = false) => {
    const element = nodeEl(id),
      point = center(element);
    mouse(element, "mousedown", point.x, point.y, 1, ctrlKey);
    mouse(element, "mouseup", point.x, point.y, 0, ctrlKey);
    mouse(element, "click", point.x, point.y, 0, ctrlKey);
    await frame();
  };
  const stats = (samples: number[]) => {
    const sorted = [...samples].sort((a, b) => a - b);
    return {
      samples: sorted.length,
      p50Ms: sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : null,
      p95Ms: sorted.length ? sorted[Math.ceil(sorted.length * 0.95) - 1] : null,
      maxMs: sorted.length ? sorted[sorted.length - 1] : null,
    };
  };
  const instrument = () => {
    const w = frameWindow(),
      handlers = app().handlers;
    const counts: Record<string, number> = {
      getGraph: 0,
      setLayout: 0,
      applyOps: 0,
      bounds: 0,
      nodeBounds: 0,
      pathLength: 0,
      pathPoint: 0,
    };
    const restore: (() => void)[] = [];
    const layoutNodeCounts: number[] = [];
    for (const name of ["getGraph", "setLayout", "applyOps"]) {
      const original = handlers[name];
      handlers[name] = function (...args: any[]) {
        counts[name]++;
        if (name === "setLayout") layoutNodeCounts.push(args[0].positions.length);
        return original.apply(this, args);
      };
      restore.push(() => {
        handlers[name] = original;
      });
    }
    const bounds = w.Element.prototype.getBoundingClientRect;
    w.Element.prototype.getBoundingClientRect = function (...args: any[]) {
      counts.bounds++;
      if (this.classList?.contains("react-flow__node")) counts.nodeBounds++;
      return bounds.apply(this, args);
    };
    restore.push(() => {
      w.Element.prototype.getBoundingClientRect = bounds;
    });
    for (const [method, count] of [
      ["getTotalLength", "pathLength"],
      ["getPointAtLength", "pathPoint"],
    ]) {
      const prototype = w.SVGPathElement.prototype,
        original = prototype[method];
      prototype[method] = function (...args: any[]) {
        counts[count]++;
        return original.apply(this, args);
      };
      restore.push(() => {
        prototype[method] = original;
      });
    }
    return {
      counts,
      layoutNodeCounts,
      restore: () => {
        for (const undo of restore.reverse()) undo();
      },
    };
  };

  before(() => {
    originalSettings = Z().Prefs.get(settingsKey, true);
    assert.include(Z().DataDirectory.dir.replaceAll("\\", "/"), "/.scaffold/test/data");
    if (win().windowState === win().STATE_MINIMIZED) win().restore();
    win().focus();
    win().document.title = "ResearchGraph 性能审查 - Zotero";
  });
  after(async () => {
    await flushNotes();
    await closeWorkbench();
    if (typeof originalSettings === "string")
      Z().Prefs.set(settingsKey, originalSettings, true);
    else Z().Prefs.clear(settingsKey, true);
  });

  for (const count of [28, 80]) {
    it(`records ${count}-node pointer flows with long text and shared nodes`, async () => {
      const id = `review-perf-${count}-${Date.now()}`,
        second = `${id}-shared`;
      Z().Prefs.set(settingsKey, JSON.stringify(DEFAULT_SETTINGS), true);
      const columns = Math.ceil(Math.sqrt(count));
      const nodes = Array.from({ length: count }, (_, i) => ({
        id: `${id}-n${i}`,
        type: i === 0 ? "Question" : "Idea",
        title:
          i % 7 === 0
            ? `长文本研究问题 ${i}，综合比较不同研究设计中的证据一致性及潜在解释，保留方法与结果的上下文`
            : `Research idea ${i}`,
        x: (i % columns) * 290 + (i % 3) * 7,
        y: Math.floor(i / columns) * 230 + (i % 5) * 3,
      }));
      const edges: { source: string; target: string; type: string }[] = [];
      const add = (source: number, target: number, type = "supports") => {
        if (source !== target)
          edges.push({ source: nodes[source]!.id, target: nodes[target]!.id, type });
      };
      for (let i = 1; i < count; i++) add(Math.floor((i - 1) / 4), i);
      if (count === 80) {
        for (let i = 1; i <= 30; i++) add(0, i, "qualifies");
        for (let i = 1; i < count; i += 2) add(i, count - 1, "contradicts");
        for (let i = 1; i < count - columns; i += 3) add(i, i + columns, "qualifies");
      }
      await seedGraph(id, nodes, edges);
      await app().mutation.apply(
        createLayerOps(await app().repository.getGraph(id), second, "Shared ideas"),
        { projectId: id },
      );
      await app().mutation.apply(
        shareNodesOps(
          await app().repository.getGraph(id),
          nodes.slice(0, 3).map((node) => node.id),
          second,
        ),
        { projectId: id },
      );
      await openWorkbench();
      Z().ResearchGraph.hooks.dispatch({
        type: "focusNode",
        projectId: id,
        nodeId: nodes[0]!.id,
      });
      await waitFor(() => nodeEl(nodes[0]!.id));
      await click("view-mode-edit");
      await click("layer-item-default");
      await contextMenuOn(frameDoc().querySelector(".react-flow__pane"));
      await menuSelect("fit");
      await delay(1000);
      win().document.title = `ResearchGraph 性能审查 ${count} - Zotero`;
      note(`review.performance.window.${count}`, {dataDir:Z().DataDirectory.dir,windowState:win().windowState,visibility:frameDoc().visibilityState,hasFocus:frameDoc().hasFocus()});
      await flushNotes();
      await waitFor(
        () => {
          frameWindow().focus();
          frameDoc().querySelector('[data-keyboard-region="canvas"]').focus();
          return frameDoc().visibilityState === "visible" && frameDoc().hasFocus();
        },
        { label: "visible focused performance window", timeout:60000 },
      );
      const w = frameWindow(),
        doc = frameDoc(),
        steps = doc.visibilityState === "visible" ? 24 : 6;
      const observations: Record<string, unknown>[] = [];
      const hooks = instrument();
      let completed = false;
      let boxSelected = 0;
      let batchMovedIds: string[] = [];
      const measure = async (name: string, operation: () => Promise<unknown>) => {
        const before = { ...hooks.counts },
          times: number[] = [];
        const layoutCountStart = hooks.layoutNodeCounts.length;
        const start = w.performance.now(),
          initialViewport = viewport();
        let previous = start,
          active = true,
          request = 0;
        const tick = (time: number) => {
          times.push(time - previous);
          previous = time;
          if (active) request = w.requestAnimationFrame(tick);
        };
        request = w.requestAnimationFrame(tick);
        try {
          await operation();
          await frame();
        } finally {
          active = false;
          w.cancelAnimationFrame(request);
          observations.push({
            name,
            durationMs: w.performance.now() - start,
            frames: stats(times),
            visibility: doc.visibilityState,
            hasFocus: doc.hasFocus(),
            initialViewport,
            finalViewport: viewport(),
            layoutNodeCounts: hooks.layoutNodeCounts.slice(layoutCountStart),
            calls: Object.fromEntries(
              Object.entries(hooks.counts).map(([key, value]) => [
                key,
                value - before[key]!,
              ]),
            ),
          });
        }
      };
      const drag = async (nodeId: string, dx: number, dy: number) => {
        const element = nodeEl(nodeId),
          start = center(element);
        mouse(element, "mousedown", start.x, start.y, 1);
        mouse(w, "mousemove", start.x + 2, start.y, 1);
        await frame();
        for (let i = 1; i <= steps; i++) {
          mouse(
            w,
            "mousemove",
            start.x + (dx * i) / steps,
            start.y + (dy * i) / steps,
            1,
          );
          await frame();
        }
        mouse(w, "mouseup", start.x + dx, start.y + dy, 0);
        await delay(250);
      };
      const clearSelection = async () => {
        const pane = doc.querySelector(".react-flow__pane"),
          rect = pane.getBoundingClientRect();
        const capture = pane.setPointerCapture,
          release = pane.releasePointerCapture;
        pane.setPointerCapture = () => undefined;
        pane.releasePointerCapture = () => undefined;
        try {
          pointer(pane, "pointerdown", rect.left + 3, rect.top + 3, 1);
          pointer(pane, "pointerup", rect.left + 3, rect.top + 3, 0);
        } finally {
          pane.setPointerCapture = capture;
          pane.releasePointerCapture = release;
        }
        await waitFor(
          () => doc.querySelectorAll(".react-flow__node.selected").length === 0,
          { label: "canvas selection cleared" },
        );
      };
      try {
        await selectNode(nodes[0]!.id);
        const layoutBefore = await app().repository.getGraph(id);
        await measure("node-drag", () => drag(nodes[0]!.id, 36, 24));
        await waitFor(
          async () =>
            JSON.stringify((await app().repository.getGraph(id)).layout) !==
            JSON.stringify(layoutBefore.layout),
          { label: "drag persisted" },
        );

        const pane = doc.querySelector(".react-flow__pane"),
          paneCenter = center(pane);
        const oldZoom = viewport().zoom;
        await measure("wheel-zoom", async () => {
          for (let i = 0; i < steps; i++) {
            pane.dispatchEvent(
              new w.WheelEvent("wheel", {
                bubbles: true,
                cancelable: true,
                deltaY: i < steps / 2 ? 6 : -4,
                clientX: paneCenter.x,
                clientY: paneCenter.y,
              }),
            );
            await frame();
          }
        });
        assert.notEqual(viewport().zoom, oldZoom, "wheel flow changes the viewport");

        const canvas = doc.querySelector('[data-keyboard-region="canvas"]');
        canvas.dispatchEvent(
          new w.KeyboardEvent("keydown", {
            key: "Control",
            ctrlKey: true,
            bubbles: true,
          }),
        );
        await frame();
        await measure("ctrl-pan", async () => {
          mouse(pane, "mousedown", paneCenter.x, paneCenter.y, 1, true);
          for (let i = 1; i <= steps; i++) {
            mouse(w, "mousemove", paneCenter.x + i, paneCenter.y + i / 2, 1, true);
            await frame();
          }
          mouse(w, "mouseup", paneCenter.x + steps, paneCenter.y + steps / 2, 0, true);
        });
        canvas.dispatchEvent(
          new w.KeyboardEvent("keyup", { key: "Control", ctrlKey: false, bubbles: true }),
        );
        await frame();

        const rect = pane.getBoundingClientRect();
        const capture = pane.setPointerCapture,
          release = pane.releasePointerCapture;
        pane.setPointerCapture = () => undefined;
        pane.releasePointerCapture = () => undefined;
        await measure("box-select", async () => {
          pointer(pane, "pointerdown", rect.left + 12, rect.top + 12, 1);
          for (let i = 1; i <= steps; i++) {
            pointer(
              pane,
              "pointermove",
              rect.left + (rect.width * 0.75 * i) / steps,
              rect.top + (rect.height * 0.65 * i) / steps,
              1,
            );
            await frame();
          }
          pointer(
            pane,
            "pointerup",
            rect.left + rect.width * 0.75,
            rect.top + rect.height * 0.65,
            0,
          );
        });
        pane.setPointerCapture = capture;
        pane.releasePointerCapture = release;
        boxSelected = doc.querySelectorAll(".react-flow__node.selected").length;
        assert.isAbove(boxSelected, 1, "box selection changes the selected group");

        await clearSelection();
        await selectNode(nodes[0]!.id);
        await click("quick-connect-toggle");
        const source = nodeEl(nodes[0]!.id),
          target = nodeEl(nodes[3]!.id);
        const from = center(source),
          to = center(target),
          tools = byTestId("canvas-tools");
        await measure("connection-preview", async () => {
          pointer(source, "pointerdown", from.x, from.y, 1);
          for (let i = 1; i <= steps; i++) {
            pointer(
              tools,
              "pointermove",
              from.x + ((to.x - from.x) * i) / steps,
              from.y + ((to.y - from.y) * i) / steps,
              1,
            );
            await frame();
          }
          assert.isOk(byTestId("quick-connect-preview"), "actual preview is rendered");
          pointer(target, "pointerup", to.x, to.y, 0);
          await waitFor(() => byTestId("quick-relation-1"), {
            label: "preview ends at relation chooser",
          });
        });
        doc.querySelector(".rg-modal-head button").click();
        await waitFor(() => !byTestId("quick-relation-1"));
        await click("quick-connect-toggle");

        await measure("layer-switch", async () => {
          for (let i = 0; i < 3; i++) {
            await click(`layer-item-${second}`);
            await waitFor(() => doc.querySelectorAll(".react-flow__node").length === 3);
            await click("layer-item-default");
            await waitFor(
              () => doc.querySelectorAll(".react-flow__node").length === count,
            );
          }
        });
        await contextMenuOn(doc.querySelector(".react-flow__pane"));
        await menuSelect("fit");
        await delay(500);
        await clearSelection();
        await selectNode(nodes[0]!.id);
        w.dispatchEvent(
          new w.KeyboardEvent("keydown", { key: "Shift", shiftKey: true, bubbles: true }),
        );
        await frame();
        await selectNode(nodes[1]!.id);
        await selectNode(nodes[2]!.id);
        w.dispatchEvent(
          new w.KeyboardEvent("keyup", { key: "Shift", shiftKey: false, bubbles: true }),
        );
        await frame();
        await waitFor(
          () => doc.querySelectorAll(".react-flow__node.selected").length === 3,
          { label: "batch selection" },
        );
        const beforeBatch = await app().repository.getGraph(id);
        const selectedBatchIds = nodes.slice(0, 3).map((node) => node.id);
        await measure("batch-three-node-drag", () => drag(nodes[0]!.id, 24, 18));
        await waitFor(
          async () => {
            const afterBatch = await app().repository.getGraph(id);
            batchMovedIds = selectedBatchIds.filter((nodeId) => {
              const before = beforeBatch.layout.find(
                (point: any) => point.nodeId === nodeId,
              );
              const after = afterBatch.layout.find(
                (point: any) => point.nodeId === nodeId,
              );
              return before && after && (before.x !== after.x || before.y !== after.y);
            });
            return batchMovedIds.length === 3;
          },
          { label: "all three dragged nodes persisted" },
        );
        completed = true;
      } finally {
        note(`review.performance.ui.${count}`, {
          kind: "after-only synthetic DOM events in real Zotero",
          nodes: count,
          edges: edges.length,
          layers: 2,
          sharedNodes: 3,
          longTitleNodes: nodes.filter((_, i) => i % 7 === 0).length,
          window: { width: w.innerWidth, height: w.innerHeight, dpr: w.devicePixelRatio },
          nativeWindow: {
            windowState: win().windowState,
            visibility: win().document.visibilityState,
            hasFocus: win().document.hasFocus(),
          },
          gpuOptimization: DEFAULT_SETTINGS.dev.gpuOptimization,
          avoidNodes: DEFAULT_SETTINGS.canvas.avoidNodes,
          bundleEdges: DEFAULT_SETTINGS.canvas.bundleEdges,
          steps,
          boxSelected,
          batchMovedIds,
          completed,
          observations,
        });
        hooks.restore();
        await flushNotes();
        await closeWorkbench();
      }
    });
  }
});
