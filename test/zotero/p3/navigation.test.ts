import { assert } from "chai";
import { Z, waitFor } from "../_helpers";
import { click, frameDoc, nodeEl, openWorkbench, seedGraph, waitNode } from "../p1/_ui";

describe("方向键预选手势", function () {
  this.timeout(90000);
  const projectId = `navigation-${Date.now()}`;
  const id = (name: string) => `${projectId}-${name}`;
  const canvas = () => frameDoc().querySelector('[data-keyboard-region="canvas"]');
  const selected = (name: string) => !!nodeEl(id(name))?.classList.contains("selected");
  const preview = (name: string) => !!nodeEl(id(name))?.querySelector(".is-preselected");
  async function key(type: string, key: string, repeat = false) {
    canvas().dispatchEvent(new (frameDoc().defaultView.KeyboardEvent)(type, { key, repeat, bubbles: true, cancelable: true }));
    await new Promise(resolve => setTimeout(resolve, 180));
  }
  before(async () => {
    await seedGraph(projectId, [
      { id: id("hub"), type: "Question", title: "中心", x: 0, y: 0 },
      { id: id("up"), type: "Idea", title: "上", x: 0, y: -300 },
      { id: id("right"), type: "Idea", title: "右", x: 400, y: 0 },
      { id: id("down"), type: "Idea", title: "下", x: 0, y: 300 },
      { id: id("left"), type: "Idea", title: "左", x: -400, y: 0 },
      { id: id("free"), type: "Idea", title: "无连线", x: 250, y: 0 },
    ], ["up", "right", "down", "left"].map(name => ({ source: id("hub"), target: id(name), type: "supports" })));
    await openWorkbench();
  });
  afterEach(async () => { await key("keydown", "Escape"); });
  beforeEach(async () => {
    await click("view-mode-read");
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: id("hub") });
    await waitNode(id("hub"));
    await waitFor(() => selected("hub"), { label: "hub selected" });
    // 工作台初次打开会恢复焦点；等初始化动画和焦点恢复完成再开始手势。
    await new Promise(resolve => setTimeout(resolve, 700));
    canvas().focus();
  });
  it("连续顺时针切换以预选为起点，最后一键松开才移动", async () => {
    await key("keydown", "ArrowUp");
    assert.isTrue(preview("up"), "preview up at line 36");
    assert.isTrue(selected("hub"), "selected hub at line 37");
    await key("keydown", "ArrowRight");
    assert.isTrue(preview("right"), "preview right at line 39");
    await key("keyup", "ArrowRight");
    assert.isTrue(selected("hub"), "selected hub at line 41");
    await key("keydown", "ArrowRight");
    assert.isTrue(preview("down"), "preview down; actual=" + [...frameDoc().querySelectorAll(".is-preselected")].map((el: any) => el.textContent).join(","));
    await key("keyup", "ArrowUp");
    assert.isTrue(selected("hub"), "selected hub at line 45");
    await key("keyup", "ArrowRight");
    assert.isTrue(selected("down"), "selected down at line 47");
    await key("keydown", "ArrowUp");
    assert.isTrue(preview("hub"), "preview hub at line 49");
    await key("keyup", "ArrowUp");
    assert.isTrue(selected("hub"), "selected hub at line 51");
  });
  it("逆时针、自动重复和反向键不破坏预选", async () => {
    await key("keydown", "ArrowUp");
    await key("keydown", "ArrowLeft");
    assert.isTrue(preview("left"), "preview left at line 56");
    await key("keydown", "ArrowLeft", true);
    assert.isTrue(preview("left"), "preview left at line 58");
    await key("keyup", "ArrowLeft");
    await key("keydown", "ArrowDown");
    assert.isTrue(preview("left"), "preview left at line 61");
    await key("keyup", "ArrowDown");
    await key("keyup", "ArrowUp");
    assert.isTrue(selected("left"), "selected left at line 64");
  });
  it("阅览跳过未连线节点，编辑可以选中它", async () => {
    await key("keydown", "ArrowRight");
    assert.isTrue(preview("right"), "preview right at line 68");
    await key("keydown", "Escape");
    await key("keyup", "ArrowRight");
    await click("view-mode-edit");
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: id("hub") });
    await waitFor(() => selected("hub"), { label: "hub selected" });
    canvas().focus();
    await key("keydown", "ArrowRight");
    assert.isTrue(preview("free"), "preview free at line 76");
    await key("keyup", "ArrowRight");
    assert.isTrue(selected("free"), "selected free at line 78");
  });
  it("失焦取消预选，迟到的松键不提交", async () => {
    await key("keydown", "ArrowUp");
    canvas().dispatchEvent(new (frameDoc().defaultView.FocusEvent)("focusout", { bubbles: true }));
    await key("keyup", "ArrowUp");
    assert.isTrue(selected("hub"), "selected hub at line 84");
    assert.isFalse(preview("up"));
  });
});
