import { assert } from "chai";
import { createPaper, waitFor, win, Z } from "../_helpers";
import {
  app, byTestId, click, closeWorkbench, contextMenuOn, frameDoc, frameWindow,
  openWorkbench, seedGraph, selectLibraryTab, selectWorkbenchTab, setValue, waitNode, waitTestId,
} from "../p1/_ui";
import { createLayerOps, projectLayer } from "../../../src/domain/layers";
import { DEFAULT_SETTINGS, parseSettings } from "../../../src/domain/settings";

describe("context menu letter shortcuts", function () {
  this.timeout(90000);
  const id = `menu-shortcuts-${Date.now()}`;
  const source = `${id}-source`;
  const movable = `${id}-movable`;
  const graph = () => app().repository.getGraph(id);
  const pane = () => frameDoc().querySelector(".react-flow__pane");
  const press = (
    key: string,
    modifiers: KeyboardEventInit = {},
    target = frameDoc().activeElement ?? frameDoc().body,
  ) => {
    const event = new (frameWindow().KeyboardEvent)("keydown", {
      bubbles: true, cancelable: true, key, ...modifiers,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  before(async () => {
    await closeWorkbench();
    Z().Prefs.set("extensions.zotero.researchgraph.ui.settings", JSON.stringify(DEFAULT_SETTINGS), true);
    await seedGraph(id, [
      { id: source, type: "Question", title: "Shortcut source", x: 0, y: 0 },
      { id: movable, type: "Idea", title: "Shortcut movable", x: 300, y: 0 },
    ]);
    for (const layer of ["second", "third"]) {
      await app().mutation.apply(createLayerOps(await graph(), layer, layer), { projectId: id });
    }
    await app().handlers.setUiState({ key: "lastProject", value: id });
    await openWorkbench();
    selectWorkbenchTab();
    win().focus();
    await click("view-mode-edit");
    await waitNode(source);
    await waitFor(() =>
      byTestId("project-title")?.textContent.trim() === id &&
      byTestId("view-mode-edit")?.getAttribute("aria-pressed") === "true" &&
      Boolean(pane()?.getBoundingClientRect().width),
    { label: "edit canvas ready" });
  });

  after(async () => closeWorkbench());

  it("opens the creation submenu, selects by digit, renames and deletes", async () => {
    const editMode = byTestId("view-mode-edit");
    editMode.focus({ preventScroll: true });
    await waitFor(() => frameDoc().activeElement === editMode, { label: "edit toolbar focused" });
    await contextMenuOn(pane());
    assert.equal(byTestId("ctx-new-node").getAttribute("aria-keyshortcuts"), "A");
    assert.isTrue(press("a"), "A opens the first creation submenu");
    await waitFor(() => byTestId("ctx-new-node-Idea"), { label: "first creation submenu opened" });
    assert.isTrue(press("s"), "S returns from the creation submenu");
    await waitFor(() => !byTestId("ctx-new-node-Idea"));
    assert.isOk(byTestId("context-menu"), "canvas menu remains after backing out of the submenu");
    assert.equal(frameDoc().activeElement, byTestId("ctx-new-node"));
    assert.isTrue(press("s"), "S returns from the canvas menu");
    await waitFor(() => !byTestId("context-menu"));
    assert.equal(frameDoc().activeElement, editMode);

    await contextMenuOn(pane());
    assert.equal(byTestId("ctx-paste-nodes").querySelector("kbd").textContent, "V");
    assert.isTrue(byTestId("ctx-paste-nodes").disabled);
    assert.isTrue(press("v"), "disabled action is consumed without executing");
    assert.isOk(byTestId("context-menu"));
    assert.isTrue(press("a"), "A reopens the creation submenu");
    const type = await waitFor(() => byTestId("ctx-new-node-Idea"), { label: "reopened creation submenu" });
    assert.isTrue(press(type.querySelector("kbd").textContent), "digit selects the numbered node type");
    const created = await waitFor(async () =>
      (await graph()).nodes.find((node: any) => node.id !== source && node.id !== movable),
      { label: "new node saved after number key" },
    );
    assert.equal(created.type, "Idea");
    const newTitle = await waitFor(() => byTestId("node-title-inline"), { label: "A and digit open the new title editor" });
    assert.isTrue(press("Escape", {}, newTitle), "Escape closes the new title editor");
    await waitFor(() => !byTestId("node-title-inline"), { label: "new title editor closed" });

    await contextMenuOn(await waitNode(source));
    assert.isTrue(press("R"), "R opens the rename editor");
    const title = await waitFor(() => byTestId("node-title-inline"), { label: "R opens the title editor" });
    title.focus();
    setValue(title, "Renamed by menu");
    await Z().Promise.delay(20);
    assert.isTrue(press("Enter", {}, title), "Enter commits the renamed title");
    await waitFor(async () => (await graph()).nodes.some((node: any) =>
      node.id === source && node.title === "Renamed by menu",
    ), { label: "R rename saved" });
    await contextMenuOn(await waitNode(created.id));
    assert.isTrue(press("d"), "D deletes from the node context menu");
    await waitFor(async () => !(await graph()).nodes.some((node: any) => node.id === created.id), { label: "D deleted created node" });
  });

  it("opens the layer submenu and uses copy, cut, and paste actions in context", async () => {
    await contextMenuOn(await waitNode(source));
    assert.isTrue(press("q"));
    const second = await waitTestId("ctx-pierce-to-second");
    assert.equal(frameDoc().activeElement, second);
    press("ArrowDown");
    const third = await waitTestId("ctx-pierce-to-third");
    assert.equal(frameDoc().activeElement, third);
    third.click();
    await waitFor(async () => projectLayer(await graph(), "third").nodes.some((node: any) => node.id === source));

    await contextMenuOn(await waitNode(source));
    press("c", { ctrlKey: true });
    assert.isOk(byTestId("context-menu"), "Ctrl+C does not run the menu action");
    assert.isTrue(press("c"));
    await waitFor(() => !byTestId("context-menu"));
    await click("layer-item-second");
    await contextMenuOn(pane());
    assert.isTrue(press("v"));
    await waitFor(async () => projectLayer(await graph(), "second").nodes.some((node: any) => node.id === source));
    assert.include(projectLayer(await graph(), "default").nodes.map((node: any) => node.id), source);

    await click("layer-item-default");
    await contextMenuOn(await waitNode(movable));
    assert.isTrue(press("x"));
    await waitFor(() => !byTestId("context-menu"));
    await click("layer-item-second");
    await contextMenuOn(pane());
    assert.isTrue(press("v"));
    await waitFor(async () => projectLayer(await graph(), "second").nodes.some((node: any) => node.id === movable));
    assert.notInclude(projectLayer(await graph(), "default").nodes.map((node: any) => node.id), movable);
  });

  it("moves between node types with Q and E and confirms with W", async () => {
    await contextMenuOn(await waitNode(source));
    assert.isTrue(press("a"));
    const question = await waitTestId("ctx-add-child-Question");
    const idea = await waitTestId("ctx-add-child-Idea");
    assert.equal(frameDoc().activeElement, question);
    assert.isTrue(press("e"));
    assert.equal(frameDoc().activeElement, idea);
    assert.isTrue(press("q"));
    assert.equal(frameDoc().activeElement, question);
    assert.isTrue(press("s"));
    const addChild = byTestId("ctx-add-child");
    await waitFor(() => addChild.getAttribute("aria-expanded") === "false");
    assert.equal(frameDoc().activeElement, addChild);
    assert.isFalse(byTestId("ctx-pierce-target").getAttribute("aria-expanded") === "true");
    assert.isTrue(press("a"));
    await waitTestId("ctx-add-child-Idea");
    press("e");
    const before = new Set((await graph()).nodes.map((node: any) => node.id));
    assert.isTrue(press("w"));
    const child = await waitFor(async () => (await graph()).nodes.find((node: any) => !before.has(node.id)), { label: "W created child node" });
    assert.equal(child.type, "Idea");
    const title = await waitTestId("node-title-inline");
    assert.isTrue(press("Escape", {}, title));
    await waitFor(() => !byTestId("node-title-inline"), { label: "child title editor closed" });
  });

  it("opens Add Papers with W and dismisses add and remove notices after five seconds", async () => {
    const paper = await createPaper("Shortcut paper");
    selectLibraryTab();
    await win().ZoteroPane.selectItems([paper.id]);
    selectWorkbenchTab();
    await contextMenuOn(await waitTestId(`directory-node-${source}`));
    assert.isTrue(press("w"));
    await waitTestId("link-papers-list");
    assert.isTrue(press("s"));
    const directoryAction = await waitTestId("ctx-add-papers");
    assert.equal(frameDoc().activeElement, directoryAction);
    assert.isOk(byTestId("ctx-dir-separator"), "S restores the directory menu");
    assert.isTrue(press("s"));
    await waitFor(() => !byTestId("context-menu"));

    await contextMenuOn(await waitNode(source));
    assert.equal(byTestId("ctx-add-papers").querySelector("kbd").textContent, "W");
    assert.isTrue(press("w"));
    const list = await waitTestId("link-papers-list");
    assert.include(list.textContent, "Shortcut paper");
    assert.isTrue(press("s"));
    const restored = await waitTestId("ctx-add-papers");
    assert.equal(frameDoc().activeElement, restored);
    assert.isNotOk(byTestId("link-papers-list"));
    assert.isFalse((await graph()).nodes.some((node: any) => node.type === "Paper"));
    assert.isTrue(press("w"));
    await waitTestId("link-papers-list");
    const expectTimedNotice = async (label: RegExp) => {
      const notice = await waitTestId("notice");
      assert.match(notice.textContent, label);
      const shown = Date.now();
      await Z().Promise.delay(3500);
      assert.equal(byTestId("notice"), notice, "notice remains visible before five seconds");
      await waitFor(() => !byTestId("notice"), { label: "notice expires", timeout: 3500 });
      assert.isAtLeast(Date.now() - shown, 4700, "notice does not disappear early");
    };
    const confirm = await waitFor(() => {
      const button = byTestId("link-submit");
      return button && !button.disabled && button;
    }, { label: "paper confirmation enabled" });
    assert.equal(frameDoc().activeElement, confirm.closest('[role="dialog"]'));
    assert.equal(confirm.getAttribute("aria-keyshortcuts"), "Enter W");
    const relation = byTestId("link-relation");
    assert.isTrue(press("Enter", {}, relation), "Enter opens the selector without confirming the dialog");
    const options = await waitFor(() => frameDoc().getElementById(relation.getAttribute("aria-controls")));
    const selected = options.querySelector('[aria-selected="true"]');
    const other = options.querySelector('[aria-selected="false"]');
    assert.notEqual(frameWindow().getComputedStyle(selected).backgroundColor, frameWindow().getComputedStyle(other).backgroundColor);
    assert.isTrue(press("Home", {}, relation));
    await waitFor(() => options.firstElementChild.getAttribute("data-keyboard") === "true");
    assert.equal(options.querySelector('[aria-selected="true"]'), selected, "navigation leaves the selected value highlighted");
    assert.isTrue(press("Escape", {}, relation));
    await waitFor(() => relation.getAttribute("aria-expanded") === "false");
    assert.equal(relation.value, "cites");
    assert.isTrue(press("w"));
    await expectTimedNotice(/已添加 1 篇文献|Added 1 paper/);
    const paperNode = (await graph()).nodes.find((node: any) => node.type === "Paper");
    assert.isOk(paperNode);
    await contextMenuOn(await waitNode(paperNode.id));
    assert.isTrue(press("d"));
    await expectTimedNotice(/已移除 1 篇文献|Removed 1 paper/);
    assert.isFalse((await graph()).nodes.some((node: any) => node.id === paperNode.id));
  });

  const openEvidence = async (quote: string) => {
    Z().ResearchGraph.hooks.dispatch({ type: "createEvidence", drafts: [{
      paper: { library: "u", itemKey: "TEST0001" },
      attachmentKey: null, annotationKey: null, pageIndex: null, pageLabel: null,
      quote, title: "Test evidence",
    }] });
    return waitFor(() => {
      const button = byTestId("evidence-submit");
      return button && !button.disabled && button;
    }, { label: "evidence confirmation enabled" });
  };

  it("changes letter keys and number order from the Quick actions plugin settings", async () => {
    await click("open-settings");
    await click("settings-tab-usage");
    await click("settings-select-plugin-shortcut-tools");
    await waitTestId("settings-quick-shortcuts");

    for (const [action, key] of Object.entries({ menuCreate: "j", creationNext: "m", dialogConfirm: "g", back: "b" })) {
      const buttonId = `shortcut-${action}`;
      await click(buttonId);
      const button = byTestId(buttonId);
      assert.isTrue(press(key, { code: `Key${key.toUpperCase()}` }, button));
      await waitFor(() => button.textContent.trim() === key.toUpperCase());
    }
    await click("shortcut-menuCopy");
    assert.isTrue(press("j", {}, byTestId("shortcut-menuCopy")));
    await waitTestId("shortcut-conflict-menuCreate");
    await click("shortcut-reset-menuCopy");
    await waitFor(() => !byTestId("shortcut-conflict-menuCreate"));

    const order = await waitTestId("quick-shortcut-order");
    order.querySelector("summary").click();
    type DropSide = "before" | "after";
    const dragShortcut = async (group: string, moving: string, target: string, side: DropSide) => {
      const list = await waitTestId(`quick-shortcut-order-${group}`);
      assert.isNull(list.querySelector("button"), "numeric shortcut rows use drag alone");
      const from = list.querySelector(`[data-shortcut-id="${moving}"]`);
      const to = list.querySelector(`[data-shortcut-id="${target}"]`);
      assert.isTrue(from.draggable, "the shortcut row is draggable");
      const rows = () => Array.from(list.querySelectorAll("[data-shortcut-id]") as NodeListOf<HTMLElement>);
      const positions = () => rows().map((row) => {
        const { top, left, width, height } = row.getBoundingClientRect();
        return { id: row.dataset.shortcutId, top, left, width, height };
      });
      const start = positions();
      const { DataTransfer, DragEvent } = frameWindow();
      const bounds = to.getBoundingClientRect();
      const begin = () => {
        const dataTransfer = new DataTransfer();
        const dispatch = (element: Element, type: string, position: DropSide = side) =>
          element.dispatchEvent(new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer,
            clientX: bounds.left + bounds.width / 2,
            clientY: bounds.top + bounds.height * (position === "before" ? 0.25 : 0.75),
          }));
        dispatch(from, "dragstart");
        return dispatch;
      };
      const preview = async (dispatch: ReturnType<typeof begin>, position: DropSide) => {
        assert.isFalse(dispatch(to, "dragover", position), "the target accepts the dragged shortcut");
        await waitFor(() => to.getAttribute("data-shortcut-drop") === position, {
          label: `${group} shows the ${position} insertion indicator`,
        });
        assert.deepEqual(Array.from(list.querySelectorAll("[data-shortcut-drop]")), [to]);
        assert.deepEqual(positions(), start, "dragover leaves the current order and row positions intact");
      };
      const waitForClear = () => waitFor(() => !list.querySelector("[data-shortcut-drop]"), {
        label: `${group} clears the insertion indicator`,
      });

      const cancel = begin();
      await preview(cancel, side === "before" ? "after" : "before");
      cancel(from, "dragend");
      await waitForClear();
      assert.deepEqual(positions(), start, "cancel keeps the original positions");

      const dispatch = begin();
      await preview(dispatch, side);
      assert.isFalse(dispatch(to, "drop"), "the target applies the new shortcut order");
      await waitForClear();
      dispatch(from, "dragend");
      const expected = start.map((row) => row.id).filter((id) => id !== moving);
      const index = expected.indexOf(target) + Number(side === "after");
      expected.splice(index, 0, moving);
      await waitFor(() => rows()[index]?.dataset.shortcutId === moving, { label: `${group} reorders on drop` });
      assert.deepEqual(rows().map((row) => row.dataset.shortcutId), expected);
    };
    await dragShortcut("nodeTypes", "Question", "Idea", "after");
    await dragShortcut("relations", "supports", "contains", "before");
    await waitFor(async () => {
      const saved = parseSettings(await app().handlers.getUiState({ key: "settings" }));
      return saved.quickShortcuts.menuCreate === "J" && saved.quickShortcuts.creationNext === "M" &&
        saved.quickShortcuts.dialogConfirm === "G" && saved.quickShortcuts.back === "B" &&
        saved.order.nodeTypes.indexOf("Idea") < saved.order.nodeTypes.indexOf("Question") &&
        saved.order.relations[0] === "supports";
    }, { label: "custom shortcuts saved" });

    await closeWorkbench();
    await openWorkbench();
    selectWorkbenchTab();
    await click("view-mode-edit");
    await waitNode(source);
    await contextMenuOn(pane());
    assert.equal(byTestId("ctx-new-node").querySelector("kbd").textContent, "J");
    assert.isFalse(press("a"));
    assert.isTrue(press("j"));
    const idea = await waitTestId("ctx-new-node-Idea");
    const question = await waitTestId("ctx-new-node-Question");
    assert.equal(idea.querySelector("kbd").textContent, "1");
    assert.equal(frameDoc().activeElement, idea);
    assert.isTrue(press("m"));
    assert.equal(frameDoc().activeElement, question);
    assert.isFalse(press("s"));
    assert.isTrue(press("b"));
    await waitFor(() => !byTestId("ctx-new-node-Idea"));
    assert.equal(frameDoc().activeElement, byTestId("ctx-new-node"));
    assert.isTrue(press("b"));
    await waitFor(() => !byTestId("context-menu"));

    const confirm = await openEvidence("Back via B");
    assert.equal(confirm.getAttribute("aria-keyshortcuts"), "Enter G");
    assert.isTrue(press("b"));
    await waitFor(() => !byTestId("evidence-submit"));
    assert.isFalse((await graph()).nodes.some((node: any) => node.title === "Back via B"));
    await openEvidence("Confirmed via G");
    assert.isFalse(press("w"));
    assert.isTrue(press("g"));
    await waitFor(() => !byTestId("evidence-submit"));
    assert.isTrue((await graph()).nodes.some((node: any) => node.title === "Confirmed via G"));

    await click("open-settings");
    await click("settings-tab-usage");
    await click("settings-select-plugin-shortcut-tools");
    await click("quick-shortcuts-reset");
    await waitFor(() => byTestId("shortcut-menuCreate").textContent.trim() === "A");
    frameDoc().querySelector(".rg-modal-head button").click();
  });

  it("confirms evidence with Enter and respects the Quick actions switch", async () => {
    let confirm = await openEvidence("Confirmed by Enter");
    const description = byTestId("evidence-description");
    assert.isFalse(press("Enter", {}, description), "Enter can insert a line break");
    assert.isFalse(press("w", {}, description), "W can be typed in the description");
    assert.isFalse(press("s", {}, description), "S can be typed in the description");
    assert.isTrue(press("Enter"));
    await waitFor(() => !byTestId("evidence-submit"), { label: "Enter submitted evidence" });
    assert.isTrue((await graph()).nodes.some((node: any) => node.title === "Confirmed by Enter"));

    await click("open-settings");
    await click("settings-tab-usage");
    await click("settings-select-plugin-shortcut-tools");
    assert.isTrue(byTestId("feature-shortcut-tools").checked);
    await click("feature-shortcut-tools");
    frameDoc().querySelector(".rg-modal-head button").click();

    confirm = await openEvidence("Keyboard confirmation disabled");
    assert.isNull(confirm.getAttribute("aria-keyshortcuts"));
    const dialog = confirm.closest('[role="dialog"]');
    assert.isFalse(press("Enter", {}, dialog));
    assert.isFalse(press("w", {}, dialog));
    assert.isFalse(press("s", {}, dialog));
    assert.isOk(byTestId("evidence-submit"));
    await click("evidence-submit");
    await waitFor(() => !byTestId("evidence-submit"), { label: "confirm button still submits evidence" });
    assert.isTrue((await graph()).nodes.some((node: any) => node.title === "Keyboard confirmation disabled"));
  });
});
