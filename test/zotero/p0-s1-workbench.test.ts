import { assert } from "chai";
import { Z, flushNotes, note, waitFor, win } from "./_helpers";
import { seedGraph } from "./p1/_ui";

/** P0-S1：工作台标签页 + iframe + React Flow，以及会话恢复安全性。 */
describe("P0-S1 工作台容器", function () {
  this.timeout(60000);

  const TAB_ID = "researchgraph-workbench-tab";
  const FRAME_ID = `${TAB_ID}-frame`;
  const addon = () => Z().ResearchGraph;

  function frameWindow(): any {
    return (win().document.getElementById(FRAME_ID) as any)?.contentWindow;
  }

  const nodeEl = (id: string) =>
    frameWindow().document.querySelector(`.react-flow__node[data-id="${id}"]`);
  const viewportTransform = () =>
    frameWindow().document.querySelector(".react-flow__viewport").style.transform;

  function mouse(type: string, x: number, y: number, buttons = 1) {
    const w = frameWindow();
    return new w.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: w,
      clientX: x,
      clientY: y,
      button: 0,
      buttons,
    });
  }

  before(async function () {
    await seedGraph(
      "s1-project",
      [
        { id: "q", type: "Question", title: "研究问题", x: 260, y: 40 },
        { id: "h", type: "Idea", title: "研究假设", x: 80, y: 180 },
        { id: "e", type: "Concept", title: "证据主题", x: 440, y: 180 },
      ],
      [
        { source: "q", target: "h", type: "contains" },
        { source: "e", target: "h", type: "supports" },
      ],
    );
  });

  after(async function () {
    addon().host.closeWorkbench(win());
    await flushNotes();
  });

  it("未处理时，未知类型的标签页会让 restoreState 抛错", async function () {
    let error: string | undefined;
    try {
      await win().Zotero_Tabs.restoreState([{ type: "researchgraph-unknown", title: "x" }]);
    } catch (e) {
      error = String(e);
    }
    note("s1.restoreUnknownType", { error });
    assert.match(error ?? "", /TypeError/);
  });

  it("能打开标签页并渲染 React Flow", async function () {
    addon().host.openWorkbench(win());
    addon().hooks.dispatch({ type: "focusNode", projectId: "s1-project", nodeId: "q" });
    // 连线要等节点测量完才渲染，比第一个节点晚。
    await waitFor(() => frameWindow()?.document?.querySelector(".react-flow__edge"), {
      label: "React Flow edges",
    });
    const doc = frameWindow().document;
    const frame = win().document.getElementById(FRAME_ID) as any;
    const rect = frame.getBoundingClientRect();
    const nodes = doc.querySelectorAll(".react-flow__node").length;
    const edges = doc.querySelectorAll(".react-flow__edge").length;
    const pane = doc.querySelector(".react-flow").getBoundingClientRect();
    note("s1.render", {
      nodes,
      edges,
      selectedType: win().Zotero_Tabs.selectedType,
      frame: [rect.width, rect.height],
      pane: [pane.width, pane.height],
    });
    assert.strictEqual(nodes, 3);
    assert.strictEqual(edges, 2);
    assert.isAbove(pane.width, 300);
    assert.isAbove(pane.height, 200);
  });

  it("节点文字在当前主题下清晰可读", function () {
    const w = frameWindow();
    const node = nodeEl("q").querySelector(".rg-node");
    const color = w.getComputedStyle(node).color;
    const background = w.getComputedStyle(node).backgroundColor;
    const dark = w.matchMedia("(prefers-color-scheme: dark)").matches;

    const luminance = (css: string) => {
      const parts = css.match(/[\d.]+/g)!.map(Number);
      const channel = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return (
        0.2126 * channel(parts[0]!) +
        0.7152 * channel(parts[1]!) +
        0.0722 * channel(parts[2]!)
      );
    };
    const [hi, lo] = [luminance(color), luminance(background)].sort((a, b) => b - a);
    const contrast = (hi! + 0.05) / (lo! + 0.05);
    note("s1.contrast", { dark, color, background, contrast });
    assert.isAtLeast(contrast, 4.5);
  });

  it("工具菜单项有文字，点击能打开工作台", async function () {
    addon().host.closeWorkbench(win());
    await waitFor(() => !win().document.getElementById(FRAME_ID), {
      label: "frame removed",
    });
    const doc = win().document;
    const popup = doc.getElementById("menu_ToolsPopup");
    popup.dispatchEvent(new (win().Event)("popupshowing"));
    const item = await waitFor(
      () => Array.from(doc.querySelectorAll("#menu_ToolsPopup menuitem") as any[]).find((item: any) => /ResearchGraph/.test(item.getAttribute("label") || "")),
      { label: "tools menu item" },
    );
    await doc.l10n.translateElements([item]);
    note("s1.menu", { label: item.getAttribute("label") });
    assert.isNotEmpty(item.getAttribute("label"));

    item.doCommand();
    await waitFor(() => frameWindow()?.document?.querySelector(".react-flow__node"), {
      label: "workbench opened from menu",
    });
  });

  it("会话状态不包含工作台标签页", function () {
    const types = win().Zotero_Tabs.getState().map((t: any) => t.type);
    const paneTypes = win().ZoteroPane.getState().tabs.map((t: any) => t.type);
    note("s1.sessionState", { types, paneTypes });
    assert.notInclude(types, "researchgraph");
    assert.notInclude(paneTypes, "researchgraph");
    assert.include(types, "library");
  });

  it("滚轮可以缩放画布", async function () {
    const w = frameWindow();
    const pane = w.document.querySelector(".react-flow__pane");
    const before = viewportTransform();
    const r = pane.getBoundingClientRect();
    pane.dispatchEvent(
      new w.WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        view: w,
        deltaY: -300,
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
      }),
    );
    const after = await waitFor(
      () => (viewportTransform() !== before ? viewportTransform() : null),
      { label: "zoom change" },
    );
    note("s1.zoom", { before, after });
    assert.notStrictEqual(after, before);
  });

  it("可以拖动节点", async function () {
    const w = frameWindow();
    const node = nodeEl("q");
    const before = node.style.transform;
    const r = node.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    node.dispatchEvent(mouse("mousedown", x, y));
    for (let i = 1; i <= 5; i++) {
      w.dispatchEvent(mouse("mousemove", x + i * 20, y + i * 10));
      await Z().Promise.delay(30);
    }
    w.dispatchEvent(mouse("mouseup", x + 100, y + 50, 0));
    const after = await waitFor(
      () => (nodeEl("q").style.transform !== before ? nodeEl("q").style.transform : null),
      { label: "node moved", timeout: 5000 },
    );
    note("s1.drag", { before, after });
    assert.notStrictEqual(after, before);
  });

  it("切换标签页后界面状态不丢失", async function () {
    const moved = nodeEl("q").style.transform;
    const zoom = viewportTransform();
    const windowBefore = frameWindow();
    win().Zotero_Tabs.select("zotero-pane");
    await Z().Promise.delay(300);
    win().Zotero_Tabs.select(TAB_ID);
    await Z().Promise.delay(300);
    note("s1.tabSwitch", {
      sameWindow: frameWindow() === windowBefore,
      kept: nodeEl("q").style.transform === moved && viewportTransform() === zoom,
    });
    assert.strictEqual(frameWindow(), windowBefore);
    assert.strictEqual(nodeEl("q").style.transform, moved);
    assert.strictEqual(viewportTransform(), zoom);
  });

  it("截图留档", async function () {
    const w = frameWindow();
    const width = Math.ceil(w.innerWidth);
    const height = Math.ceil(w.innerHeight);
    const canvas = w.document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawWindow(w, 0, 0, width, height, "white");
    const base64 = canvas.toDataURL("image/png").split(",")[1];
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const path = PathUtils.join(Z().DataDirectory.dir, "p0-s1-workbench.png");
    await (globalThis as any).IOUtils.write(path, bytes);
    note("s1.screenshot", { path, width, height });
    assert.isAbove(bytes.length, 1000);
  });

  it("重复打开不会新建第二个标签页，关闭后干净移除", async function () {
    const count = () =>
      win().Zotero_Tabs._tabs.filter((t: any) => t.id === TAB_ID).length;
    addon().host.openWorkbench(win());
    assert.strictEqual(count(), 1);
    addon().host.closeWorkbench(win());
    assert.strictEqual(count(), 0);
    // Zotero_Tabs.close 用 setTimeout 延迟移除容器。
    await waitFor(() => !win().document.getElementById(FRAME_ID), {
      label: "frame removed",
    });
    // 关闭后再次打开，会话过滤依然有效。
    addon().host.openWorkbench(win());
    assert.notInclude(
      win().Zotero_Tabs.getState().map((t: any) => t.type),
      "researchgraph",
    );
    addon().host.closeWorkbench(win());
    await waitFor(() => !win().document.getElementById(FRAME_ID), {
      label: "frame removed",
    });
  });

  it("关闭后立刻重新打开，新标签页不会被延迟清理误删", async function () {
    addon().host.openWorkbench(win());
    addon().host.closeWorkbench(win());
    addon().host.openWorkbench(win());
    await Z().Promise.delay(500);
    const frames = win().document.querySelectorAll(`[id="${FRAME_ID}"]`).length;
    const rendered = await waitFor(
      () => frameWindow()?.document?.querySelector(".react-flow__node"),
      { label: "reopened workbench", timeout: 5000 },
    ).catch(() => null);
    note("s1.fastReopen", { frames, rendered: !!rendered });
    assert.strictEqual(frames, 1);
    assert.isOk(rendered);
  });
});
