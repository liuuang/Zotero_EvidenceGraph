import { assert } from "chai";
import { Z, waitFor } from "../_helpers";
import {
  app, byTestId, click, closeWorkbench, contextMenuOn, fill,
  frameDoc, frameWindow, menuSelect, openWorkbench, seedGraph,
} from "../p1/_ui";
import { DEFAULT_SETTINGS } from "../../../src/domain/settings";
import { featureOn } from "../../../src/domain/features";

describe("first review product workflows", function () {
  this.timeout(120000);
  const settingsPref = "extensions.zotero.researchgraph.ui.settings";
  let originalSettings: unknown;
  const delay = (ms = 80) => Z().Promise.delay(ms);
  const settings = () => JSON.parse(Z().Prefs.get(settingsPref, true));
  const node = (id: string): any =>
    frameDoc().querySelector(`.react-flow__node[data-id="${id}"]`);
  const key = (target: any, value: string) => target.dispatchEvent(
    new (frameWindow().KeyboardEvent)("keydown", {
      key: value, bubbles: true, cancelable: true,
    }),
  );
  const closeMenu = async () => {
    key(frameDoc().body, "Escape");
    await waitFor(() => !byTestId("context-menu"), { label: "Escape closes menu" });
  };
  const focus = async (projectId: string, nodeId: string) => {
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId });
    await waitFor(() => node(nodeId)?.classList.contains("selected"));
    await click("view-mode-edit");
    await delay(400);
  };
  const openPlugin = async (id: string) => {
    await click("open-settings");
    await click("settings-tab-usage");
    await click(`settings-select-plugin-${id}`);
    await waitFor(() => byTestId(`feature-${id}`));
  };
  const closeSettings = async () => {
    frameDoc().querySelector(".rg-modal-head button").click();
    await waitFor(() => !byTestId("settings-dialog"));
  };
  const options = (prefix: string): any[] => Array.from(
    byTestId("context-menu").querySelectorAll(`[data-testid^="ctx-${prefix}-"]`),
  );
  const optionIds = (prefix: string) => options(prefix).map(element => element.dataset.testid);
  const optionNumbers = (prefix: string) => options(prefix).map(element =>
    element.querySelector("kbd")?.textContent,
  );
  const reorder = (from: any, to: any) => {
    const w = frameWindow(), transfer = new w.DataTransfer();
    from.dispatchEvent(new w.DragEvent("dragstart", {
      bubbles: true, cancelable: true, dataTransfer: transfer,
    }));
    const rect = to.getBoundingClientRect();
    to.dispatchEvent(new w.DragEvent("drop", {
      bubbles: true, cancelable: true, dataTransfer: transfer,
      clientX: rect.left + 2, clientY: rect.top + 1,
    }));
    from.dispatchEvent(new w.DragEvent("dragend", { bubbles: true, dataTransfer: transfer }));
  };
  const pointer = (element: any, type: string, x: number, y: number, buttons: number) =>
    element.dispatchEvent(new (frameWindow().PointerEvent)(type, {
      bubbles: true, cancelable: true, clientX: x, clientY: y,
      button: 2, buttons, pointerId: 7, pointerType: "mouse", isPrimary: true,
    }));

  before(() => {
    originalSettings = Z().Prefs.get(settingsPref, true);
    assert.include(Z().DataDirectory.dir.replaceAll("\\", "/"), "/.scaffold/test/data");
  });
  beforeEach(async () => {
    await closeWorkbench();
    const next = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    next.canvas.avoidNodes = false;
    Z().Prefs.set(settingsPref, JSON.stringify(next), true);
  });
  afterEach(async () => { await closeWorkbench(); });
  after(() => {
    if (typeof originalSettings === "string") Z().Prefs.set(settingsPref, originalSettings, true);
    else Z().Prefs.clear(settingsPref, true);
  });

  it("edits a shared source trunk as one group, undoes once and edits a branch alone", async () => {
    const id = `review-trunk-${Date.now()}`, source = `${id}-source`;
    const targets = [0, 1, 2].map(index => `${id}-target-${index}`);
    await seedGraph(id, [
      { id: source, type: "Question", title: "Trunk source", x: 0, y: 200 },
      ...targets.map((target, index) => ({
        id: target, type: "Idea", title: `Branch ${index + 1}`, x: 600, y: index * 300 - 100,
      })),
    ], targets.map(target => ({ source, target, type: "supports" })));
    await openWorkbench();
    await focus(id, source);
    frameDoc().querySelector(".react-flow__controls-fitview").click();
    await delay(500);
    const graph = () => app().repository.getGraph(id);
    const edgeId = (await graph()).edges.find((edge: any) => edge.targetId === targets[0]).id;
    const path = (): any => Array.from(frameDoc().querySelectorAll(".react-flow__edge-path"))
      .find((element: any) => element.closest(".react-flow__edge")?.dataset.id === `edge:${edgeId}`);
    await waitFor(() => path()?.getTotalLength() > 0, { label: "bundled SVG path" });
    const contextAtLength = async (distance: number) => {
      const element = path(), point = element.getPointAtLength(distance);
      const screen = new (frameWindow().DOMPoint)(point.x, point.y)
        .matrixTransform(element.getScreenCTM());
      element.dispatchEvent(new (frameWindow().MouseEvent)("contextmenu", {
        bubbles: true, cancelable: true, button: 2, clientX: screen.x, clientY: screen.y,
      }));
      await waitFor(() => byTestId("context-menu"));
    };
    const firstSegment = path().getAttribute("d").match(
      /^M\s*([-\d.e]+)[,\s]+([-\d.e]+)\s+L\s*([-\d.e]+)[,\s]+([-\d.e]+)/i,
    );
    assert.isOk(firstSegment, "shared trunk starts with a straight SVG segment");
    const trunkLength = Math.hypot(
      Number(firstSegment[3]) - Number(firstSegment[1]),
      Number(firstSegment[4]) - Number(firstSegment[2]),
    );
    assert.isAbove(trunkLength, 5);
    await contextAtLength(trunkLength / 2);
    assert.include(byTestId("ctx-bundle-count")?.textContent, "3");
    assert.include(byTestId("ctx-delete")?.textContent, "3");
    await menuSelect("change-relation", "change-relation-qualifies");
    await waitFor(async () => (await graph()).edges.every((edge: any) => edge.type === "qualifies"));
    assert.lengthOf((await graph()).edges, 3);
    await click("undo");
    await waitFor(async () => (await graph()).edges.every((edge: any) => edge.type === "supports"));
    await waitFor(() => path()?.getTotalLength() > trunkLength);
    await contextAtLength(path().getTotalLength() * 0.8);
    assert.isNull(byTestId("ctx-bundle-count"), "branch menu operates on one relation");
    await menuSelect("change-relation", "change-relation-qualifies");
    await waitFor(async () => (await graph()).edges.filter((edge: any) => edge.type === "qualifies").length === 1);
    const changed = (await graph()).edges.find((edge: any) => edge.type === "qualifies");
    assert.equal(changed.id, edgeId);
    assert.equal((await graph()).edges.filter((edge: any) => edge.type === "supports").length, 2);
  });

  it("keeps quick action order and current choices across plugin toggles and independent gesture settings", async () => {
    const id = `review-plugins-${Date.now()}`, idea = `${id}-idea`, question = `${id}-question`;
    await seedGraph(id, [
      { id: idea, type: "Idea", title: "Plugin idea", x: 0, y: 0 },
      { id: question, type: "Question", title: "Plugin question", x: 400, y: 0 },
    ], [{ source: idea, target: question, type: "supports" }]);
    await openWorkbench();
    await focus(id, idea);
    await contextMenuOn(node(idea));
    await click("ctx-change-type");
    assert.isOk(byTestId("ctx-change-type-Idea"), "current node type is retained");
    const types = options("change-type"), movingType = types[types.length - 1].dataset.testid;
    reorder(types[types.length - 1], types[0]);
    await waitFor(() => optionIds("change-type")[0] === movingType);
    const typeOrder = optionIds("change-type"), typeNumbers = optionNumbers("change-type");
    assert.equal(typeNumbers[0], "1");
    assert.isTrue(options("change-type").every(element => element.draggable));
    const beforeType = (await app().repository.getGraph(id)).nodes.find((item: any) => item.id === idea).type;
    key(byTestId("node-title"), "1");
    await delay();
    assert.isOk(byTestId("context-menu"), "typing a digit leaves the menu open");
    assert.equal((await app().repository.getGraph(id)).nodes.find((item: any) => item.id === idea).type, beforeType);
    await closeMenu();
    await focus(id, question);
    await contextMenuOn(node(question));
    await click("ctx-change-type");
    assert.isOk(byTestId("ctx-change-type-Question"), "another node keeps its current type too");
    assert.deepEqual(optionIds("change-type"), typeOrder);
    assert.deepEqual(optionNumbers("change-type"), typeNumbers);
    key(frameDoc().body, "1");
    await waitFor(async () => (await app().repository.getGraph(id)).nodes
      .find((item: any) => item.id === question).type === movingType.slice("ctx-change-type-".length),
    { label: "digit follows the reordered node catalogue" });
    assert.isNull(byTestId("context-menu"));

    const relationPath = () => frameDoc().querySelector(".react-flow__edge-path");
    await waitFor(() => relationPath());
    await contextMenuOn(relationPath());
    await click("ctx-change-relation");
    assert.isOk(byTestId("ctx-change-relation-supports"), "current relationship is retained");
    const relations = options("change-relation"), movingRelation = relations[relations.length - 1].dataset.testid;
    reorder(relations[relations.length - 1], relations[0]);
    await waitFor(() => optionIds("change-relation")[0] === movingRelation);
    const relationOrder = optionIds("change-relation"), relationNumbers = optionNumbers("change-relation");
    assert.equal(relationNumbers[0], "1");
    await closeMenu();
    await waitFor(() => settings().order.nodeTypes[0] === movingType.slice("ctx-change-type-".length) &&
      settings().order.relations[0] === movingRelation.slice("ctx-change-relation-".length), { label: "both orders persisted" });

    await openPlugin("shortcut-tools");
    assert.isTrue(byTestId("feature-shortcut-tools").checked);
    await click("feature-shortcut-tools");
    await waitFor(() => !featureOn(settings(), "shortcut-tools"));
    assert.isTrue(featureOn(settings(), "mouse-gestures"), "quick action toggle preserves mouse gestures");
    await closeSettings();
    await contextMenuOn(node(idea));
    await click("ctx-change-type");
    assert.isNull(byTestId("ctx-change-type-Idea"));
    assert.isTrue(options("change-type").every(element => !element.querySelector("kbd") && !element.draggable));
    key(frameDoc().body, "1");
    await delay();
    assert.isOk(byTestId("context-menu"), "disabled quick actions ignore digit selection");
    await closeMenu();
    await contextMenuOn(relationPath());
    await click("ctx-change-relation");
    assert.isNull(byTestId("ctx-change-relation-supports"));
    assert.isTrue(options("change-relation").every(element => !element.querySelector("kbd") && !element.draggable));
    await closeMenu();
    await openPlugin("shortcut-tools");
    await click("feature-shortcut-tools");
    await waitFor(() => featureOn(settings(), "shortcut-tools"));
    await closeSettings();

    await openPlugin("mouse-gestures");
    assert.isTrue(byTestId("feature-mouse-gestures").checked);
    assert.deepEqual(Array.from(byTestId("gesture-slots").options).map((option: any) => option.value), ["2", "4", "8"]);
    await click("feature-mouse-gestures");
    await waitFor(() => !byTestId("gesture-slots"));
    await waitFor(() => !featureOn(settings(), "mouse-gestures"));
    assert.isTrue(featureOn(settings(), "shortcut-tools"), "mouse gesture toggle preserves quick actions");
    assert.isTrue(byTestId("feature-shortcut-tools") === null, "gesture details remain scoped to their own plugin");
    await closeSettings();
    const gesture = (release: boolean) => {
      const host = byTestId("canvas-tools"), rect = host.getBoundingClientRect();
      const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
      pointer(host, "pointerdown", x, y, 2);
      pointer(host, "pointermove", x + 65, y, 2);
      if (release) pointer(host, "pointerup", x + 65, y, 0);
      return { host, x, y };
    };
    gesture(true);
    await delay();
    assert.isNull(byTestId("gesture-ring"));
    assert.equal(byTestId("quick-connect-toggle").getAttribute("aria-pressed"), "false");
    await openPlugin("mouse-gestures");
    await click("feature-mouse-gestures");
    await closeSettings();
    for (const slots of [2, 4, 8]) {
      await openPlugin("mouse-gestures");
      await fill("gesture-slots", String(slots));
      await waitFor(() => settings().canvas.gestureSlots === slots);
      await closeSettings();
      const { host, x, y } = gesture(false);
      await waitFor(() => byTestId("gesture-ring"));
      assert.lengthOf(byTestId("gesture-ring").querySelectorAll("path"), slots);
      pointer(host, "pointermove", x, y, 2);
      pointer(host, "pointerup", x, y, 0);
      await waitFor(() => !byTestId("gesture-ring"));
      assert.equal(byTestId("quick-connect-toggle").getAttribute("aria-pressed"), "false");
    }
    gesture(true);
    await waitFor(() => byTestId("quick-connect-toggle").getAttribute("aria-pressed") === "true");
    key(frameWindow(), "Escape");
    await waitFor(() => byTestId("quick-connect-toggle").getAttribute("aria-pressed") === "false");
    await closeWorkbench();
    await openWorkbench();
    await focus(id, idea);
    await contextMenuOn(node(idea));
    await click("ctx-change-type");
    assert.deepEqual(optionIds("change-type"), typeOrder);
    assert.deepEqual(optionNumbers("change-type"), typeNumbers);
    await closeMenu();
    await contextMenuOn(relationPath());
    await click("ctx-change-relation");
    assert.deepEqual(optionIds("change-relation"), relationOrder);
    assert.deepEqual(optionNumbers("change-relation"), relationNumbers);
    await closeMenu();
    await openPlugin("mouse-gestures");
    assert.isTrue(byTestId("feature-mouse-gestures").checked);
    assert.equal(byTestId("gesture-slots").value, "8");
    await closeSettings();
  });
});
