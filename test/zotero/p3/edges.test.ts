import { assert } from "chai";
import { Z, waitFor } from "../_helpers";
import {
  app,
  byTestId,
  click,
  fill,
  frameDoc,
  menuSelect,
  nodeEl,
  openWorkbench,
  screenshot,
  seedGraph,
  waitEdge,
  waitNode,
  waitTestId,
} from "../p1/_ui";

/* 连线走向：真实画布上检查四面连接、分段颜色和排版方向。 */

describe("连线走向", function () {
  this.timeout(90000);

  const projectId = `edges-${Date.now()}`;
  const id = (name: string) => `${projectId}-${name}`;

  const sideSegments = (nodeId: string, side: string): string[] =>
    [...(nodeEl(nodeId)?.querySelectorAll(`[data-side="${side}"] .rg-side-segment`) ?? [])].map(
      (el: any) => el.dataset.relation,
    );

  /** 取连线路径的起点，判断几条线是否真的分开了。 */
  const edgeStarts = (): string[] =>
    [...frameDoc().querySelectorAll(".react-flow__edge path.react-flow__edge-path")].map(
      (path: any) => path.getAttribute("d").split("C")[0].trim(),
    );

  before(async function () {
    await seedGraph(
      projectId,
      [
        { id: id("hub"), type: "Question", title: "中心问题", x: 0, y: 200 },
        { id: id("a"), type: "Idea", title: "支持它的判断", x: 500, y: 0 },
        { id: id("b"), type: "Idea", title: "反对它的判断", x: 500, y: 200 },
        { id: id("c"), type: "Method", title: "相关方法", x: 500, y: 400 },
        { id: id("under"), type: "Method", title: "下方任务", x: 0, y: 500 },
      ],
      [
        { source: id("hub"), target: id("a"), type: "supports" },
        { source: id("hub"), target: id("b"), type: "contradicts" },
        { source: id("hub"), target: id("c"), type: "informs" },
        { source: id("hub"), target: id("under"), type: "depends_on" },
      ],
    );
    await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: id("hub") });
    await waitNode(id("hub"));
    await waitFor(() => frameDoc().querySelectorAll(".react-flow__edge").length === 4, {
      label: "edges drawn",
    });
  });

  it("每个节点四面都有连接点", function () {
    const handles = nodeEl(id("hub")).querySelectorAll(".react-flow__handle");
    assert.equal(handles.length, 4);
  });

  it("右侧的三种关系把这一面均分成三段，顺序对应对端位置", async function () {
    await waitFor(() => sideSegments(id("hub"), "right").length === 3, { label: "segments" });
    assert.deepEqual(sideSegments(id("hub"), "right"), ["supports", "contradicts", "informs"]);
    const heights = [...nodeEl(id("hub")).querySelectorAll('[data-side="right"] .rg-side-segment')].map(
      (el: any) => Math.round(el.getBoundingClientRect().height),
    );
    assert.equal(new Set(heights).size, 1, `segment heights ${heights}`);
  });

  it("下方节点走下面这一面，对端落在它的上面", function () {
    assert.deepEqual(sideSegments(id("hub"), "bottom"), ["depends_on"]);
    assert.deepEqual(sideSegments(id("under"), "top"), ["depends_on"]);
    assert.deepEqual(sideSegments(id("b"), "left"), ["contradicts"]);
  });

  it("同一节点出发的线起点互不重合", function () {
    const starts = edgeStarts();
    assert.equal(new Set(starts).size, 4, starts.join(" | "));
  });

  it("颜色段和连线颜色一致，颜色只来自关系", function () {
    const segment = nodeEl(id("hub")).querySelector('[data-relation="contradicts"]');
    const path = frameDoc().querySelector(".rg-edge-contradicts path.react-flow__edge-path");
    assert.equal(segment.style.background, path.style.stroke);
  });

  describe("手动固定连接面", function () {
    const anchors = async () => (await app().repository.getGraph(projectId)).anchors;
    const handleOf = (nodeId: string, side: string) =>
      nodeEl(nodeId).querySelector(`.react-flow__handle-${side}`);

    it("新建连线默认自由，主动设置后记住固定连接面", async function () {
      const view = frameDoc().defaultView;
      // 从上面拖出仍默认自由；随后通过关系面板主动固定到这两面。
      const start = handleOf(id("a"), "top").getBoundingClientRect();
      const end = handleOf(id("under"), "right").getBoundingClientRect();
      const point = (rect: any) => ({
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
      });
      const options = (rect: any) => ({ bubbles: true, cancelable: true, button: 0, ...point(rect) });
      handleOf(id("a"), "top").dispatchEvent(new view.MouseEvent("mousedown", options(start)));
      frameDoc().dispatchEvent(new view.MouseEvent("mousemove", options(end)));
      frameDoc().dispatchEvent(new view.MouseEvent("mousemove", options(end)));
      await new Promise((resolve) => setTimeout(resolve, 100));
      frameDoc().dispatchEvent(new view.MouseEvent("mouseup", options(end)));

      const contains = await waitFor(() => Array.from(frameDoc().querySelectorAll(".rg-relation-choice")).find((button: any) => button.querySelector("span")?.textContent.trim() === "包含"), { label: "contains relation choice" });
      (contains as any).click();
      await waitFor(async () => (await app().repository.getGraph(projectId)).edges.some((edge: any) => edge.sourceId === id("a") && edge.targetId === id("under") && edge.type === "contains"), { label: "free connection created" });
      assert.lengthOf(await anchors(), 0, "new connections remain free");
      const path = await waitEdge(".react-flow__edge.rg-edge-contains");
      path.dispatchEvent(new view.MouseEvent("click", { bubbles: true }));
      await fill("edge-source-side", "top");
      await waitFor(() => byTestId("edge-source-side")?.value === "top", { label: "source side fixed" });
      await fill("edge-target-side", "right");
      await waitFor(async () => (await anchors()).some((anchor: any) => anchor.sourceSide === "top" && anchor.targetSide === "right"), { label: "anchor saved" });
      const [anchor] = await anchors();
      assert.equal(anchor.sourceSide, "top");
      assert.equal(anchor.targetSide, "right");
      const graph = await app().repository.getGraph(projectId);
      const edge = graph.edges.find((e: any) => `edge:${e.id}` === anchor.edgeKey);
      assert.equal(edge.sourceId, id("a"));
      assert.equal(edge.targetId, id("under"));
      await waitFor(() => sideSegments(id("a"), "top").includes("contains"), {
        label: "side shows pinned edge",
      });
      await screenshot("edges-pinned");
    });

    it("重新加载工作台后，固定的连接面还在", async function () {
      const before = frameDoc();
      before.defaultView.location.reload();
      await waitFor(() => frameDoc() !== before && nodeEl(id("a")), { label: "reloaded" });
      await waitFor(() => sideSegments(id("a"), "top").includes("contains"), {
        label: "pin restored",
        timeout: frameDoc().hasFocus() ? 15000 : 60000,
      });
    });

    it("固定连接面不进操作历史", async function () {
      const { entries } = await app().mutation.history(projectId);
      assert.isFalse(JSON.stringify(entries).includes("edge_anchor"));
      assert.isFalse(JSON.stringify(entries).includes("sourceSide"));
    });

    it("在关系面板里改成自动后，不再固定", async function () {
      this.timeout(150000);
      // 这个项目里只有刚拖出来的这一条是“包含”关系。刚重新加载过，连线可能还没画出来。
      const path = await waitEdge(".react-flow__edge.rg-edge-contains");
      path.dispatchEvent(new (frameDoc().defaultView.MouseEvent)("click", { bubbles: true }));
      const source = await waitTestId("edge-source-side");
      assert.equal(source.value, "top");
      for (const testId of ["edge-source-side", "edge-target-side"]) {
        const select = byTestId(testId);
        const setter = Object.getOwnPropertyDescriptor(
          frameDoc().defaultView.HTMLSelectElement.prototype,
          "value",
        ).set;
        setter.call(select, "auto");
        select.dispatchEvent(new (frameDoc().defaultView.Event)("change", { bubbles: true }));
        await waitFor(() => byTestId(testId)?.value === "auto", { label: `${testId} reset` });
      }
      await waitFor(async () => (await anchors()).length === 0, { label: "anchor removed" });
    });

    after(async function () {
      // 后面的用例要从干净的选中状态开始。
      Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: id("hub") });
      await waitNode(id("hub"));
    });
  });

  it("上下排版后走上下面，左右排版后走左右面", async function () {
    await screenshot("edges-before");
    // 排版按钮右侧的小箭头选方式，选了就排。
    await click("layout-mode");
    await menuSelect("layout-horizontal");
    await waitFor(() => sideSegments(id("hub"), "right").length === 4, { label: "horizontal" });
    const horizontal = await app().repository.getGraph(projectId);
    const at = (g: any, nodeId: string) => g.layout.find((p: any) => p.nodeId === nodeId);
    assert.isBelow(at(horizontal, id("hub")).x, at(horizontal, id("a")).x);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await screenshot("edges-horizontal");

    await click("layout-mode");
    await menuSelect("layout-vertical");
    await waitFor(() => sideSegments(id("hub"), "bottom").length === 4, { label: "vertical" });
    // 主按钮记住了上次选的方式。
    assert.include(byTestId("auto-layout").getAttribute("title"), "上下");
    await new Promise((resolve) => setTimeout(resolve, 600));
    await screenshot("edges-vertical");
    // 恢复默认的线性排版，不影响后面的用例。
    await click("layout-mode");
    await menuSelect("layout-linear");
    assert.include(byTestId("auto-layout").getAttribute("title"), "线性");
  });
});
