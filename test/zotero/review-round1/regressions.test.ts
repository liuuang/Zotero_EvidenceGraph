import { assert } from "chai";
import { Z, createPaper, waitFor, win } from "../_helpers";
import {
  app,
  byTestId,
  click,
  closeWorkbench,
  frameDoc,
  frameWindow,
  openWorkbench,
  seedGraph,
} from "../p1/_ui";
import { createLayerOps, projectLayer } from "../../../src/domain/layers";
import { canvasEdges } from "../../../src/domain/graph";
import { DEFAULT_SETTINGS } from "../../../src/domain/settings";

describe("first review interaction regressions", function () {
  this.timeout(90000);
  const settingsPref = "extensions.zotero.researchgraph.ui.settings";
  let originalSettings: unknown;
  const delay = (ms = 80) => Z().Promise.delay(ms);
  const node = (id: string): any =>
    frameDoc().querySelector(`.react-flow__node[data-id="${id}"]`);
  const selectedIds = () =>
    Array.from(frameDoc().querySelectorAll(".react-flow__node.selected"))
      .map((element: any) => element.dataset.id)
      .sort();
  const focus = async (projectId: string, nodeId: string) => {
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId });
    try {
      await waitFor(() => node(nodeId)?.classList.contains("selected"), {
        label: "focused canvas node",
      });
    } catch (error) {
      const errors = (globalThis as any).Services?.console
        ?.getMessageArray?.()
        ?.map((message: any) => message.message)
        .filter((message: string) => message.includes("workbench.js"))
        .slice(-2)
        .map((message: string) => message.slice(0, 2500));
      throw new Error(
        `${error}; project=${byTestId("project-title")?.value}; notice=${byTestId("notice")?.textContent}; body=${frameDoc().body.textContent.slice(-1800)}; errors=${JSON.stringify(errors)}`,
      );
    }
    await click("view-mode-edit");
    await delay(400);
  };
  const key = (target: any, value: string, modifiers: Record<string, boolean> = {}) => {
    const event = new (frameWindow().KeyboardEvent)("keydown", {
      key: value,
      code: value.length === 1 ? `Key${value.toUpperCase()}` : value,
      bubbles: true,
      cancelable: true,
      ...modifiers,
    });
    target.dispatchEvent(event);
    return event;
  };
  const dropPapers = (papers: any[]) => {
    const w = frameWindow(),
      pane = frameDoc().querySelector(".react-flow__pane");
    const rect = pane.getBoundingClientRect(),
      transfer = new w.DataTransfer();
    transfer.setData("zotero/item", papers.map((paper) => paper.id).join(","));
    pane.dispatchEvent(
      new w.DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
        clientX: rect.left + rect.width * 0.4,
        clientY: rect.top + rect.height * 0.4,
      }),
    );
  };
  const createPaperNode = async (projectId: string, id: string, paper: any) => {
    await app().mutation.apply(
      [
        {
          kind: "node.create",
          value: {
            id,
            projectId,
            type: "Paper",
            title: paper.getField("title"),
            paperLibrary: "u",
            paperItemKey: paper.key,
          },
        },
      ],
      { projectId },
    );
    await app().repository.setLayout(projectId, [{ nodeId: id, x: 360, y: 0 }]);
  };

  before(() => {
    originalSettings = Z().Prefs.get(settingsPref, true);
    win().document.title = "ResearchGraph 审查测试 - Zotero";
    assert.include(Z().DataDirectory.dir.replaceAll("\\", "/"), "/.scaffold/test/data");
  });
  beforeEach(async () => {
    await closeWorkbench();
    Z().Prefs.set(settingsPref, JSON.stringify(DEFAULT_SETTINGS), true);
  });
  afterEach(async () => {
    await closeWorkbench();
  });
  after(() => {
    if (typeof originalSettings === "string")
      Z().Prefs.set(settingsPref, originalSettings, true);
    else Z().Prefs.clear(settingsPref, true);
  });

  it("drops hidden existing and new papers together, keeps selection, undoes and reopens", async () => {
    const id = `review-drop-${Date.now()}`,
      root = `${id}-root`,
      existingId = `${id}-paper`;
    const existing = await createPaper("Review existing paper"),
      fresh = await createPaper("Review new paper");
    await seedGraph(id, [{ id: root, type: "Idea", title: "Review root", x: 0, y: 0 }]);
    await createPaperNode(id, existingId, existing);
    await app().mutation.apply(
      createLayerOps(await app().repository.getGraph(id), "second", "Second"),
      { projectId: id },
    );
    await openWorkbench();
    await focus(id, root);
    await click("layer-item-second");
    await waitFor(() => !node(existingId));
    dropPapers([existing, fresh]);
    await waitFor(
      async () =>
        projectLayer(await app().repository.getGraph(id), "second").nodes.length === 2,
      { label: "mixed paper drop committed" },
    );
    await waitFor(() => selectedIds().length === 2, {
      label: "new and existing paper selected on first render",
    });
    let graph = await app().repository.getGraph(id);
    assert.equal(
      graph.nodes.filter((item: any) => item.type === "Paper").length,
      2,
      "existing paper identity reused",
    );
    assert.include(selectedIds(), existingId);
    assert.isOk(byTestId(`directory-node-${existingId}`));
    await click("undo");
    await waitFor(
      async () =>
        projectLayer(await app().repository.getGraph(id), "second").nodes.length === 0,
      { label: "drop undone atomically" },
    );
    graph = await app().repository.getGraph(id);
    assert.isOk(graph.nodes.find((item: any) => item.id === existingId));
    assert.isFalse(graph.nodes.some((item: any) => item.paperItemKey === fresh.key));
    await click("redo");
    await waitFor(() => !!node(existingId));
    await closeWorkbench();
    await openWorkbench();
    await waitFor(() => !!node(existingId), { label: "mixed drop survives reopening" });
    assert.equal(
      projectLayer(await app().repository.getGraph(id), "second").nodes.length,
      2,
    );
  });

  it("shows papers dropped into a hidden active layer and clears hidden overview selections", async () => {
    const id = `review-hidden-${Date.now()}`,
      root = `${id}-root`,
      paperId = `${id}-paper`;
    const paper = await createPaper("Review hidden active paper");
    await seedGraph(id, [
      { id: root, type: "Idea", title: "Hidden layer root", x: 0, y: 0 },
    ]);
    await createPaperNode(id, paperId, paper);
    await app().mutation.apply(
      createLayerOps(await app().repository.getGraph(id), "second", "Second"),
      { projectId: id },
    );
    await openWorkbench();
    await focus(id, root);
    await click("layer-show-overview");
    await click("layer-visible-default");
    await waitFor(() => !node(paperId));
    assert.equal(byTestId("layer-visible-default").getAttribute("aria-pressed"), "false");
    dropPapers([paper]);
    await waitFor(() => node(paperId)?.classList.contains("selected"), {
      label: "hidden active layer restored for drop",
    });
    assert.equal(byTestId("layer-visible-default").getAttribute("aria-pressed"), "true");
    await click("view-mode-space");
    const overview = await waitFor(() => byTestId(`overview-node-default-${paperId}`));
    overview.dispatchEvent(
      new (frameWindow().MouseEvent)("click", { bubbles: true, cancelable: true }),
    );
    await waitFor(() => byTestId("node-title")?.value === paper.getField("title"));
    await click("layer-visible-default");
    await waitFor(() => !byTestId("node-title"), {
      label: "hidden overview node is cleared from details",
    });
    assert.isNull(
      frameDoc().querySelector('[data-testid^="overview-node-"][data-selected="true"]'),
    );
  });

  it("shows the saved source direction when dragging an idea toward a paper", async () => {
    const id = `review-direction-${Date.now()}`,
      idea = `${id}-idea`,
      paperId = `${id}-paper`;
    const paper = await createPaper("Review direction source");
    await seedGraph(id, [
      { id: idea, type: "Idea", title: "Review direction idea", x: 0, y: 0 },
    ]);
    await createPaperNode(id, paperId, paper);
    await openWorkbench();
    await focus(id, idea);
    frameDoc().querySelector(".react-flow__controls-fitview").click();
    await delay(700);
    await click("quick-connect-toggle");
    const w = frameWindow(),
      start = node(idea).getBoundingClientRect(),
      end = node(paperId).getBoundingClientRect();
    const pointer = (element: any, type: string, x: number, y: number, buttons: number) =>
      element.dispatchEvent(
        new w.PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          pointerId: 1,
          button: 0,
          buttons,
        }),
      );
    pointer(node(idea), "pointerdown", start.left + 20, start.top + 20, 1);
    pointer(node(paperId), "pointermove", end.left + 20, end.top + 20, 1);
    await waitFor(() => byTestId("quick-connect-preview")?.dataset.targetId === paperId, {
      label: "preview snaps to visible paper",
    });
    pointer(node(paperId), "pointerup", end.left + 20, end.top + 20, 0);
    const direction = await waitFor(() => byTestId("relation-direction"), {
      label: "source direction picker",
    });
    assert.equal(
      direction.textContent.trim(),
      "Review direction source → Review direction idea",
    );
    await click("quick-relation-1");
    await waitFor(
      async () => (await app().repository.getGraph(id)).paperLinks.length === 1,
    );
    const edge = canvasEdges(await app().repository.getGraph(id)).find(
      (item) => item.kind === "paperLink",
    );
    assert.equal(edge?.source, paperId);
    assert.equal(edge?.target, idea);
  });

  it("keeps newer moves through delayed reads and saves, then undoes only the final move", async () => {
    const id = `review-layout-${Date.now()}`,
      root = `${id}-root`;
    await seedGraph(id, [
      { id: root, type: "Idea", title: "Review layout root", x: 0, y: 0 },
    ]);
    await openWorkbench();
    await focus(id, root);
    const handlers = app().handlers,
      originalRead = handlers.getGraph,
      originalSave = handlers.setLayout;
    let releaseRead!: () => void, releaseSave!: () => void, readStarted!: () => void;
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const readReady = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    let delayRead = true,
      activeSaves = 0,
      maximumSaves = 0;
    const savedPositions: number[] = [];
    handlers.getGraph = async (args: any) => {
      const snapshot = await originalRead(args);
      if (args.projectId === id && delayRead) {
        delayRead = false;
        readStarted();
        await readGate;
      }
      return snapshot;
    };
    handlers.setLayout = async (args: any) => {
      if (args.projectId !== id) return originalSave(args);
      activeSaves++;
      maximumSaves = Math.max(maximumSaves, activeSaves);
      savedPositions.push(args.positions.find((point: any) => point.nodeId === root).x);
      try {
        await saveGate;
        return await originalSave(args);
      } finally {
        activeSaves--;
      }
    };
    try {
      app().mutation.notify(id);
      await readReady;
      const canvas = frameDoc().querySelector('[data-keyboard-region="canvas"]');
      canvas.focus();
      for (let i = 0; i < 3; i++) {
        key(canvas, "ArrowRight", { shiftKey: true });
        await delay();
      }
      const screenX = () => new (frameWindow().DOMMatrix)(node(root).style.transform).e;
      await waitFor(() => screenX() === 3, { label: "three optimistic moves" });
      releaseRead();
      await delay(150);
      assert.closeTo(
        screenX(),
        3,
        0.01,
        "old graph response cannot roll back optimistic coordinates",
      );
      assert.isTrue(
        key(frameDoc().body, "z", { ctrlKey: true }).defaultPrevented,
        "undo shortcut handled",
      );
      releaseSave();
      await waitFor(
        async () =>
          (await app().repository.getGraph(id)).layout.find(
            (point: any) => point.nodeId === root,
          )?.x === 2,
        { label: "queued saves precede undo" },
      );
      await waitFor(() => screenX() === 2, { label: "undo reaches canvas" });
      assert.deepEqual(savedPositions, [1, 2, 3]);
      assert.equal(maximumSaves, 1);
      await closeWorkbench();
      await openWorkbench();
      await waitFor(
        () =>
          node(root) && new (frameWindow().DOMMatrix)(node(root).style.transform).e === 2,
        { label: "last undo survives reopening" },
      );
    } finally {
      releaseRead();
      releaseSave();
      handlers.getGraph = originalRead;
      handlers.setLayout = originalSave;
    }
  });

  it("keeps selection across project switches and a multi-selected overview remount", async () => {
    const idA = `review-project-a-${Date.now()}`,
      idB = `${idA}-b`;
    const a1 = `${idA}-one`,
      a2 = `${idA}-two`,
      b1 = `${idB}-one`;
    await seedGraph(idA, [
      { id: a1, type: "Idea", title: "Project A first", x: 0, y: 0 },
      { id: a2, type: "Idea", title: "Project A second", x: 320, y: 0 },
    ]);
    await seedGraph(idB, [
      { id: b1, type: "Idea", title: "Project B first", x: 0, y: 0 },
    ]);
    await openWorkbench();
    const w = frameWindow(),
      errors: string[] = [];
    const onError = (event: any) => errors.push(event.message);
    w.addEventListener("error", onError);
    try {
      await focus(idA, a1);
      assert.deepEqual(selectedIds(), [a1]);
      await focus(idB, b1);
      assert.deepEqual(selectedIds(), [b1]);
      await focus(idA, a2);
      assert.deepEqual(selectedIds(), [a2]);
      await click("view-mode-flat");
      const first = await waitFor(() => byTestId(`overview-node-default-${a1}`));
      first.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }));
      const second = await waitFor(() => byTestId(`overview-node-default-${a2}`));
      second.dispatchEvent(
        new w.MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }),
      );
      await waitFor(
        () =>
          frameDoc().querySelectorAll(
            '[data-testid^="overview-node-"][data-selected="true"]',
          ).length === 2,
        { label: "overview multi-selection" },
      );
      await click("view-mode-edit");
      await waitFor(() => selectedIds().length === 2, {
        label: "overview selection reaches remounted canvas",
      });
      assert.deepEqual(selectedIds(), [a1, a2].sort());
      assert.deepEqual(errors, [], "selection lifecycle emits no React errors");
    } finally {
      w.removeEventListener("error", onError);
    }
  });

  it("waits for the latest graph before selecting and editing a newly created node", async () => {
    const id = `review-create-race-${Date.now()}`, root = `${id}-root`;
    await seedGraph(id, [
      { id: root, type: "Idea", title: "Creation race root", x: 0, y: 0 },
    ]);
    await openWorkbench();
    await focus(id, root);
    const handlers = app().handlers;
    const originalRead = handlers.getGraph, originalProjects = handlers.listProjects;
    let releaseProjects!: () => void, releaseFirst!: () => void, releaseLatest!: () => void;
    const projectsGate = new Promise<void>(resolve => { releaseProjects = resolve; });
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const latestGate = new Promise<void>(resolve => { releaseLatest = resolve; });
    let reads = 0, createdId = "";
    // Hold the changed-event refresh until applyOps has started its own graph read.
    handlers.listProjects = async () => {
      const projects = await originalProjects();
      await projectsGate;
      return projects;
    };
    handlers.getGraph = async (args: any) => {
      const snapshot = await originalRead(args);
      const created = args.projectId === id && snapshot.nodes.find((item: any) => item.id !== root);
      if (created) {
        createdId = created.id;
        reads++;
        if (reads === 1) {
          await firstGate;
        } else {
          await latestGate;
        }
      }
      return snapshot;
    };
    try {
      const canvas = frameDoc().querySelector('[data-keyboard-region="canvas"]');
      canvas.focus();
      assert.isTrue(key(canvas, "n").defaultPrevented, "new-node shortcut handled");
      await waitFor(() => reads >= 1, { label: "creation applyOps graph read started" });
      releaseProjects();
      await waitFor(() => reads >= 2, { label: "changed refresh supersedes the creation read" });
      // The newer read supersedes applyOps' read, but remains blocked itself.
      releaseFirst();
      await delay(200);
      assert.isOk((await app().repository.getGraph(id)).nodes.find((item: any) => item.id === createdId));
      assert.isNull(node(createdId), "latest snapshot is still held outside the UI");
      assert.isOk(node(root), "previous graph remains visible while the latest read is held");
      releaseLatest();
      await waitFor(() => node(createdId)?.classList.contains("selected") &&
        byTestId("node-title-inline") && byTestId("node-title")?.value === byTestId("node-title-inline")?.value,
      { label: "latest snapshot enables selection, details and inline title editing" });
      assert.deepEqual(selectedIds(), [createdId]);
      const editor = byTestId("node-title-inline");
      assert.equal(editor.selectionStart, 0);
      assert.equal(editor.selectionEnd, editor.value.length);
    } finally {
      releaseProjects();
      releaseFirst();
      releaseLatest();
      handlers.getGraph = originalRead;
      handlers.listProjects = originalProjects;
    }
  });

  it("reveals an externally focused node after reopening on an empty layer", async () => {
    const id = `review-focus-hidden-${Date.now()}`,
      root = `${id}-root`;
    await seedGraph(id, [
      { id: root, type: "Idea", title: "Externally focused idea", x: 0, y: 0 },
    ]);
    await app().mutation.apply(
      createLayerOps(await app().repository.getGraph(id), "empty", "Empty"),
      { projectId: id },
    );
    await openWorkbench();
    await focus(id, root);
    await click("layer-item-empty");
    await waitFor(() => !node(root), { label: "selected empty layer hides target" });
    await waitFor(
      () =>
        JSON.parse(
          Z().Prefs.get("extensions.zotero.researchgraph.ui.layerViews", true) || "{}",
        ).selected?.[id] === "empty",
      { label: "empty layer selection persisted" },
    );
    await closeWorkbench();
    await openWorkbench();
    try {
      await waitFor(
        () => byTestId("layer-visible-default")?.getAttribute("aria-pressed") === "false",
        { label: "empty layer restored" },
      );
    } catch (error) {
      throw new Error(
        `${error}; project=${byTestId("project-title")?.textContent}; empty=${byTestId("layer-item-empty")?.className}; default=${byTestId("layer-item-default")?.className}; canvas=${JSON.stringify(Array.from(frameDoc().querySelectorAll(".react-flow__node")).map((element: any) => element.dataset.id))}; views=${Z().Prefs.get("extensions.zotero.researchgraph.ui.layerViews", true)}; notice=${byTestId("notice")?.textContent}; body=${frameDoc().body.textContent.slice(-800)}`,
      );
    }
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId: id, nodeId: root });
    await waitFor(
      () =>
        node(root)?.classList.contains("selected") &&
        byTestId(`directory-node-${root}`)?.classList.contains("is-active") &&
        byTestId("node-title")?.value === "Externally focused idea",
      { label: "external focus reveals canvas directory and details together" },
    );
    assert.equal(byTestId("layer-visible-default").getAttribute("aria-pressed"), "true");
    assert.equal(byTestId("layer-visible-empty").getAttribute("aria-pressed"), "false");
  });
});
