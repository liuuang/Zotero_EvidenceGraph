import { assert } from "chai";
import { Z, waitFor, note, flushNotes } from "../_helpers";
import {
  app,
  seedGraph,
  openWorkbench,
  closeWorkbench,
  frameDoc,
  frameWindow,
  byTestId,
  click,
  contextMenuOn,
  selectWorkbenchTab,
} from "../p1/_ui";
import { DEFAULT_SETTINGS } from "../../../src/domain/settings";
describe("quick canvas tools", function () {
  this.timeout(120000);
  afterEach(async () => {
    await closeWorkbench();
  });
  const id = `quick-tools-${Date.now()}`;
  const qa = `${id}-a`, qb = `${id}-b`, qc = `${id}-c`;
  const pointer = (
    el: any,
    type: string,
    x: number,
    y: number,
    button = 0,
    buttons = 0,
  ) =>
    el.dispatchEvent(
      new (frameWindow().PointerEvent)(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button,
        buttons,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
      }),
    );
  const node = (id: string) =>
    frameDoc().querySelector(`.react-flow__node[data-id="${id}"]`);
  const tap = (el: any) => {
    const r = el.getBoundingClientRect(),
      x = r.left + r.width / 2,
      y = r.top + r.height / 2;
    pointer(el, "pointerdown", x, y, 0, 1);
    pointer(el, "pointerup", x, y);
  };
  it("orders connection and snap before edit and cancels dedicated connections when switching to read", async () => {
    const projectId = `read-connections-${Date.now()}`, source = `${projectId}-source`, target = `${projectId}-target`;
    const graph = () => app().repository.getGraph(projectId);
    const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    settings.canvas.gestureSlots = 4;
    Z().Prefs.set("extensions.zotero.researchgraph.ui.settings", JSON.stringify(settings), true);
    await seedGraph(projectId, [
      { id: source, type: "Question", title: "关系线起点", x: 0, y: 0 },
      { id: target, type: "Idea", title: "关系线目标", x: 400, y: 0 },
    ]);
    await app().handlers.setUiState({ key: "lastProject", value: projectId });
    await openWorkbench(); selectWorkbenchTab();
    await click("view-mode-edit");
    await waitFor(() => node(source) && node(target), { label: "read permission fixture" });
    await Z().Promise.delay(300);
    const quick = () => byTestId("quick-connect-toggle");
    const snap = byTestId("canvas-snap-toggle"), edit = byTestId("view-mode-edit");
    assert.equal(quick().nextElementSibling, snap);
    assert.equal(snap.nextElementSibling, edit);
    assert.isAtMost(quick().getBoundingClientRect().right, edit.getBoundingClientRect().left);
    assert.isAtMost(snap.getBoundingClientRect().right, edit.getBoundingClientRect().left);
    const point = (nodeId: string) => { const r = node(nodeId).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    const begin = () => {
      const a = point(source), b = point(target);
      pointer(node(source), "pointerdown", a.x, a.y, 0, 1);
      pointer(node(target), "pointermove", b.x, b.y, 0, 1);
    };
    const release = () => { const b = point(target); pointer(node(target), "pointerup", b.x, b.y); };
    const chooseEdit = async () => { await click("view-mode-edit"); assert.isFalse(quick().disabled); assert.equal(quick().getAttribute("aria-pressed"), "false"); await click("quick-connect-toggle"); };
    let completed = false;
    try {
      await click("quick-connect-toggle");
      begin();
      await waitFor(() => byTestId("quick-connect-preview")?.dataset.targetId === target, { label: "preview before switching mode" });
      await click("view-mode-read");
      await waitFor(() => quick().disabled && quick().getAttribute("aria-pressed") === "false" && !byTestId("quick-connect-preview"), { label: "read cancels active preview" });
      release();
      quick().click();
      begin(); release();
      const pane = byTestId("canvas-tools"), r = pane.getBoundingClientRect(), x = r.left + 80, y = r.top + 100;
      pointer(pane, "pointerdown", x, y, 2, 2);
      pointer(pane, "pointermove", x + 65, y, 2, 2);
      await waitFor(() => byTestId("gesture-ring"), { label: "read gesture is recognized" });
      pointer(pane, "pointerup", x + 65, y, 2, 0);
      await Z().Promise.delay(100);
      assert.isFalse(pane.classList.contains("rg-quick-connect"));
      assert.equal(quick().getAttribute("aria-pressed"), "false");
      assert.isNull(byTestId("quick-connect-preview"));
      assert.isNull(byTestId("quick-relation-1"));
      assert.lengthOf((await graph()).edges, 0, "read gestures and drag do not write a dedicated connection");
      await chooseEdit(); begin(); release();
      await waitFor(() => byTestId("quick-relation-1"), { label: "edit relationship picker" });
      await click("view-mode-read");
      await waitFor(() => !byTestId("quick-relation-1"), { label: "read cancels an open relationship picker" });
      assert.lengthOf((await graph()).edges, 0);
      await chooseEdit(); begin(); release();
      await waitFor(() => byTestId("quick-relation-1"));
      await click("quick-relation-1");
      await waitFor(async () => (await graph()).edges.length === 1, { label: "editing can reconnect after read" });
      completed = true;
    } finally {
      release();
      note("review.readConnectionMode", { completed, projectId, edges: (await graph()).edges.length, visibility: frameDoc().visibilityState });
      await flushNotes();
    }
  });
  it("drags a gray preview without moving nodes and chooses relation by digit", async () => {
    await seedGraph(
      id,
      [
        { id: qa, type: "Question", title: "A", x: 0, y: 0 },
        { id: qb, type: "Idea", title: "B", x: 350, y: 0 },
        { id: qc, type: "Idea", title: "C", x: 350, y: 200 },
      ],
      [],
    );
    await openWorkbench();
    selectWorkbenchTab();
    await click("view-mode-edit");
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId: id, nodeId: qa });
    await waitFor(() => node(qb));
    await Z().Promise.delay(1000);
    assert.equal(
      byTestId("quick-connect-toggle").nextElementSibling.dataset.testid,
      "canvas-snap-toggle",
    );
    assert.equal(
      byTestId("canvas-snap-toggle").nextElementSibling.dataset.testid,
      "view-mode-edit",
    );
    await click("canvas-relations-menu");
    await waitFor(() => byTestId("canvas-relations-panel"), { label: "filter opens" });
    pointer(node(qa), "pointerdown", 0, 0, 0, 1);
    await waitFor(() => !byTestId("canvas-relations-panel"), {
      label: "outside closes filter",
    });
    await click("quick-connect-toggle");
    await Z().Promise.delay(100);
    const initial = (await app().repository.getGraph(id)).layout;
    assert.equal(
      frameWindow().getComputedStyle(node(qa).querySelector(".rg-handle")).visibility,
      "hidden",
    );
    const ra = node(qa).getBoundingClientRect(),
      rb = node(qb).getBoundingClientRect();
    pointer(node(qa), "pointerdown", ra.left + 20, ra.top + 20, 0, 1);
    pointer(node(qb), "pointermove", rb.left + 20, rb.top + 20, 0, 1);
    await waitFor(() => byTestId("quick-connect-preview")?.dataset.targetId === qb, {
      label: "gray boundary preview",
    });
    assert.equal(
      byTestId("quick-connect-preview").querySelector("line").getAttribute("stroke"),
      "#9ca3af",
    );
    const preview = byTestId("quick-connect-preview");
    await waitFor(()=>byTestId("quick-connect-preview")?.dataset.targetId===qb);
    assert.equal(byTestId("quick-connect-preview").dataset.targetId, qb);
    assert.lengthOf(
      preview.querySelectorAll("line"),
      2,
      "both nodes show connection bars",
    );
    assert.include(
      byTestId("quick-connect-path").getAttribute("d"),
      "C",
      "preview uses normal curve",
    );
    const sx = Number(preview.querySelector("line").getAttribute("x1"));
    assert.closeTo(sx, ra.right + 7, 1, "source connects outside node edge");
    const pane = byTestId("canvas-tools");
    pointer(pane, "pointermove", rb.left - 18, rb.top + rb.height / 2, 0, 1);
    await Z().Promise.delay(30);
    assert.equal(
      byTestId("quick-connect-preview").dataset.targetId,
      qb,
      "nearby target snaps",
    );
    pointer(pane, "pointerup", rb.left - 18, rb.top + rb.height / 2);
    await waitFor(() => !byTestId("quick-connect-preview"));
    assert.deepEqual((await app().repository.getGraph(id)).layout, initial);
    await waitFor(() => byTestId("quick-relation-1"), {
      label: "relationship picker after clicks",
    });
    const firstLabel=byTestId("quick-relation-1").querySelector("span").textContent;
    const secondLabel=byTestId("quick-relation-2").querySelector("span").textContent;
    const reorder=(from:any,to:any)=>{
      const transfer=new (frameWindow().DataTransfer)();
      from.dispatchEvent(new (frameWindow().DragEvent)("dragstart",{bubbles:true,dataTransfer:transfer}));
      const r=to.getBoundingClientRect();
      to.dispatchEvent(new (frameWindow().DragEvent)("drop",{bubbles:true,cancelable:true,dataTransfer:transfer,clientX:r.left,clientY:r.top}));
      from.dispatchEvent(new (frameWindow().DragEvent)("dragend",{bubbles:true,dataTransfer:transfer}));
    };
    reorder(byTestId("quick-relation-2"),byTestId("quick-relation-1"));
    await waitFor(()=>byTestId("quick-relation-1").querySelector("span").textContent===secondLabel);
    assert.isOk(byTestId("quick-relation-1"),"sorting must not create a relation");
    reorder(byTestId("quick-relation-2"),byTestId("quick-relation-1"));
    await waitFor(()=>byTestId("quick-relation-1").querySelector("span").textContent===firstLabel);
    await Z().Promise.delay(50);
    byTestId("relation-rationale").dispatchEvent(
      new (frameWindow().KeyboardEvent)("keydown", { key: "2", bubbles: true }),
    );
    assert.isOk(byTestId("quick-relation-1"), "typing in rationale must keep dialog open");
    assert.lengthOf((await app().repository.getGraph(id)).edges, 0);
    frameDoc().body.dispatchEvent(
      new (frameWindow().KeyboardEvent)("keydown", { key: "1", bubbles: true }),
    );
    await waitFor(async () => (await app().repository.getGraph(id)).edges.length === 1, {
      label: "number key creates edge",
    });

    const from = node(qb),
      to = node(qc),
      a = from.getBoundingClientRect(),
      b = to.getBoundingClientRect();
    pointer(from, "pointerdown", a.left + 20, a.top + 20, 0, 1);
    pointer(to, "pointermove", b.left + 20, b.top + 20, 0, 1);
    pointer(to, "pointerup", b.left + 20, b.top + 20);
    await waitFor(() => byTestId("quick-relation-2"));
    await click("quick-relation-2");
    await waitFor(async () => (await app().repository.getGraph(id)).edges.length === 2);
    const canvas=frameDoc().querySelector('[data-keyboard-region="canvas"]');
    canvas.dispatchEvent(new (frameWindow().KeyboardEvent)("keydown",{key:"a",ctrlKey:true,bubbles:true}));
    frameWindow().dispatchEvent(new (frameWindow().KeyboardEvent)("keyup",{key:"Control",bubbles:true}));
    await Z().Promise.delay(80);
    const start=node(qa).getBoundingClientRect(),end=node(qc).getBoundingClientRect();
    pointer(node(qa),"pointerdown",start.left+20,start.top+20,0,1);
    pointer(node(qc),"pointermove",end.left+20,end.top+20,0,1);
    pointer(node(qc),"pointerup",end.left+20,end.top+20);
    await waitFor(()=>byTestId("quick-relation-3"));
    await click("quick-relation-3");
    await waitFor(async()=>(await app().repository.getGraph(id)).edges.length===4,{label:"two selected sources connect to target without self edge"});
    assert.equal(byTestId("quick-connect-toggle").getAttribute("aria-pressed"), "true");
    frameWindow().dispatchEvent(
      new (frameWindow().KeyboardEvent)("keydown", { key: "Escape", bubbles: true }),
    );
    await waitFor(
      () => byTestId("quick-connect-toggle").getAttribute("aria-pressed") === "false",
    );
    await closeWorkbench();
  });
  for (const slots of [2, 4, 8])
    it(`right drag supports ${slots} sectors, neutral cancel and both actions`, async () => {
      const key = "extensions.zotero.researchgraph.ui.settings";
      const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
      settings.canvas.gestureSlots = slots;
      Z().Prefs.set(key, JSON.stringify(settings), true);
      await openWorkbench();
      selectWorkbenchTab();
      await click("view-mode-edit");
      Z().ResearchGraph.hooks.dispatch({
        type: "focusNode",
        projectId: id,
        nodeId: qa,
      });
      await waitFor(() => node(qa));
      const el = byTestId("canvas-tools"),
        r = el.getBoundingClientRect(),
        x = r.left + 250,
        y = r.top + 180;
      const gesture = (dx: number, dy: number, release = true) => {
        pointer(el, "pointerdown", x, y, 2, 2);
        pointer(el, "pointermove", x + dx, y + dy, 2, 2);
        if (release) pointer(el, "pointerup", x + dx, y + dy, 2, 0);
      };
      gesture(65, 0);
      await waitFor(
        () => byTestId("quick-connect-toggle").getAttribute("aria-pressed") === "true",
      );
      gesture(65, 0, false);
      await waitFor(() => byTestId("gesture-ring"));
      assert.lengthOf(byTestId("gesture-ring").querySelectorAll("path"), slots);
      pointer(el, "pointermove", x, y, 2, 2);
      pointer(el, "pointerup", x, y, 2, 0);
      await waitFor(() => !byTestId("gesture-ring"));
      const canvas=frameDoc().querySelector('[data-keyboard-region="canvas"]');
    canvas.dispatchEvent(new (frameWindow().KeyboardEvent)("keydown",{key:"a",ctrlKey:true,bubbles:true}));
    frameWindow().dispatchEvent(new (frameWindow().KeyboardEvent)("keyup",{key:"Control",bubbles:true}));
    await Z().Promise.delay(80);
    const start=node(qa).getBoundingClientRect(),end=node(qc).getBoundingClientRect();
    pointer(node(qa),"pointerdown",start.left+20,start.top+20,0,1);
    pointer(node(qc),"pointermove",end.left+20,end.top+20,0,1);
    pointer(node(qc),"pointerup",end.left+20,end.top+20);
    await waitFor(()=>byTestId("quick-relation-3"));
    await click("quick-relation-3");
    await waitFor(async()=>(await app().repository.getGraph(id)).edges.length===4,{label:"two selected sources connect to target without self edge"});
    assert.equal(byTestId("quick-connect-toggle").getAttribute("aria-pressed"), "true");
      if (slots > 2) {
        gesture(0, -65);
        assert.equal(
          byTestId("quick-connect-toggle").getAttribute("aria-pressed"),
          "true",
        );
      }
      const before = (await app().repository.getGraph(id)).nodes.length;
      gesture(-65, 0);
      await waitFor(
        async () => (await app().repository.getGraph(id)).nodes.length === before + 1,
      );
      await closeWorkbench();
    });
});
