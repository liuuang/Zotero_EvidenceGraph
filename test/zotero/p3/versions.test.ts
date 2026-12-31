import { assert } from "chai";
import { Z, waitFor } from "../_helpers";
import {
  app,
  byTestId,
  click,
  fill,
  frameDoc,
  nodeEl,
  openWorkbench,
  screenshot,
  seedGraph,
  waitNode,
  waitTestId,
} from "../p1/_ui";

/* P3 验收：通过真实界面保存版本、查看差异、恢复。 */

describe("P3 版本管理", function () {
  this.timeout(90000);

  const projectId = `p3-${Date.now()}`;
  const titles = async () =>
    (await app().repository.getGraph(projectId)).nodes.map((node: any) => node.title).sort();

  const openLatestVersion = async (index: number) => {
    const buttons = await waitFor(
      () => {
        const found = frameDoc().querySelectorAll('[data-testid="version-open"]');
        return found.length > index ? found : null;
      },
      { label: "version buttons" },
    );
    buttons[index].click();
    return waitTestId("version-detail");
  };

  before(async function () {
    await seedGraph(projectId, [
      { id: `${projectId}-a`, type: "Question", title: "原问题", x: 0, y: 0 },
    ]);
    await openWorkbench();
    Z().ResearchGraph.hooks.dispatch({
      type: "focusNode",
      projectId,
      nodeId: `${projectId}-a`,
    });
    await waitNode(`${projectId}-a`);
    await click("tab-history");
  });

  it("保存版本后出现在历史里，说明和冻结标记都显示", async function () {
    await fill("commit-message", "方案第一版");
    (await waitTestId("commit-frozen")).click();
    await click("commit-submit");
    const commit = await waitTestId("version-commit");
    assert.include(commit.textContent, "方案第一版");
    assert.isOk(commit.querySelector(".rg-tag"));
    const [row] = await app().versions.listCommits(projectId);
    assert.equal(row.message, "方案第一版");
    assert.isTrue(row.frozen);
    assert.equal(row.author, "human");
    await waitFor(() => byTestId("commit-message").value === "", { label: "form cleared" });
  });

  it("查看旧版本：显示差异和当时的节点，恢复前不改内容", async function () {
    const id = `${projectId}-a`;
    await app().mutation.apply([{ kind: "node.update", id, patch: { title: "新问题" } }], {
      projectId,
    });
    await waitFor(() => nodeEl(id)?.textContent.includes("新问题"), { label: "node updated" });
    // 第 0 项是刚才的修改，第 1 项是保存过的版本。
    const detail = await openLatestVersion(1);
    const preview = detail.querySelector('[data-testid="version-preview"]');
    assert.include(preview.textContent, "原问题");
    // 方向要对：恢复是从现在的内容回到旧内容。
    assert.include(detail.textContent, "新问题 → 原问题");
    // 字段名显示中文，不是内部的 title。
    assert.include(detail.textContent, "标题：");
    assert.notInclude(detail.textContent, "title：");
    assert.deepEqual(await titles(), ["新问题"]);
    await screenshot("p3-version-detail");
  });

  it("恢复要点两次，恢复后图上和数据都回到旧版本", async function () {
    const id = `${projectId}-a`;
    const button = await waitTestId("version-restore");
    button.click();
    await waitFor(() => button.textContent !== "" && byTestId("version-restore"), {
      label: "confirm state",
    });
    assert.deepEqual(await titles(), ["新问题"], "第一次点击不应恢复");
    byTestId("version-restore").click();
    await waitFor(async () => (await titles())[0] === "原问题", { label: "restored" });
    await waitFor(() => nodeEl(id)?.textContent.includes("原问题"), { label: "canvas restored" });
    await waitFor(() => byTestId("notice"), { label: "notice" });
  });

  it("恢复可以撤销", async function () {
    await click("undo");
    await waitFor(async () => (await titles())[0] === "新问题", { label: "undo restore" });
  });

  it("只看选中节点的历史", async function () {
    await seedExtra();
    const all = await waitFor(
      () => {
        const count = frameDoc().querySelectorAll('[data-testid="history-entry"]').length;
        return count >= 3 ? count : 0;
      },
      { label: "entries" },
    );
    Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: `${projectId}-b` });
    // 焦点动作会异步切到详情页，等它切完再回历史页。
    await waitFor(() => byTestId("node-title")?.value === "另一个节点", { label: "node selected" });
    await click("tab-history");
    (await waitTestId("history-only-node")).click();
    await waitFor(
      () => frameDoc().querySelectorAll('[data-testid="history-entry"]').length < all,
      { label: "filtered" },
    );
    (await waitTestId("history-only-node")).click();
  });

  async function seedExtra() {
    await app().mutation.apply(
      [
        {
          kind: "node.create",
          value: { id: `${projectId}-b`, projectId, type: "Method", title: "另一个节点" },
        },
      ],
      { projectId },
    );
  }

  it("导出的历史写到文件后，中文不损坏", async function () {
    const dir = PathUtils.join(PathUtils.tempDir, `rg-p3-${Date.now()}`);
    await (globalThis as any).IOUtils.makeDirectory(dir);
    const data = await app().versions.exportHistory(projectId);
    const path = PathUtils.join(dir, "h.json");
    await Z().File.putContentsAsync(path, JSON.stringify(data));
    const back = JSON.parse(await Z().File.getContentsAsync(path));
    assert.equal(back.commits.at(-1).message, "方案第一版");
  });

  it("删除的项目出现在已删除列表，点一下就恢复", async function () {
    const doomed = `${projectId}-doomed`;
    await seedGraph(doomed, [{ id: `${doomed}-n`, type: "Idea", title: "会被删的", x: 0, y: 0 }]);
    await app().mutation.apply([{ kind: "project.delete", id: doomed }], {
      projectId: doomed,
      origin: "ai",
      reason: "用户要求",
    });
    await openWorkbench();
    await waitTestId("deleted-projects");
    (await waitTestId(`restore-project-${doomed}`)).click();
    await waitNode(`${doomed}-n`);
    assert.isOk(await app().repository.getGraph(doomed));
    await waitFor(() => !byTestId(`restore-project-${doomed}`), { label: "left deleted list" });
  });
});
