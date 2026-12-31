import { assert } from "chai";
import { Z, createPaper, minimalPdf, waitFor, win } from "../_helpers";
import {
  app,
  frameDoc,
  nodeEl,
  openWorkbench,
  screenshot,
  selectWorkbenchTab,
  waitNode,
} from "../p1/_ui";

/* P2 验收：真实的 HTTP、真实的 Zotero 服务器，客户端是官方 MCP SDK。 */

const PATH = "/researchgraph/mcp";
const IOUtils = () => (globalThis as any).IOUtils;
const Services = () => (globalThis as any).Services;
const url = () => `http://127.0.0.1:${Z().Server.port}${PATH}`;

function repoRoot(): string {
  const dir = Services().dirsvc.get("CurWorkD", (globalThis as any).Ci.nsIFile).path;
  return dir;
}

const subprocess = () =>
  (globalThis as any).ChromeUtils.importESModule(
    "resource://gre/modules/Subprocess.sys.mjs",
  ).Subprocess;

/** 使用测试准备阶段记录的可执行文件，不依赖 Zotero 继承的 PATH。 */
async function nodeExecutable(): Promise<string> {
  const path = PathUtils.join(repoRoot(), ".scaffold", "cache", "test-node-path.json");
  if (await IOUtils().exists(path)) return JSON.parse(await IOUtils().readUTF8(path));
  return subprocess().pathSearch("node");
}

/** 启动 scripts/mcp-e2e-client.mjs，依次调用工具，返回它的输出。 */
async function runClient(
  mode: "http" | "stdio",
  token: string,
  calls: { name: string; arguments?: Record<string, unknown> }[],
  bridge = "",
): Promise<any> {
  const Subprocess = subprocess();
  const root = repoRoot();
  const proc = await Subprocess.call({
    command: await nodeExecutable(),
    arguments: [PathUtils.join(root, "scripts", "mcp-e2e-client.mjs")],
    workdir: root,
    environmentAppend: true,
    environment: {
      RG_MODE: mode,
      RG_URL: url(),
      RG_TOKEN: token,
      RG_BRIDGE: bridge,
      RG_CALLS: JSON.stringify(calls),
    },
  });
  let output = "";
  for (;;) {
    const chunk = await proc.stdout.readString();
    if (!chunk) break;
    output += chunk;
  }
  await proc.wait();
  // 解析失败时把原始输出带进错误信息。
  try {
    return JSON.parse(output);
  } catch {
    throw new Error(`Client output is not JSON: ${output}`);
  }
}

/** Zotero 内部的 fetch 带 Mozilla UA 会被当成浏览器，要用这个头表明不是网页。 */
function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Zotero-Allowed-Request": "1",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const PING = { jsonrpc: "2.0", id: 1, method: "ping" };

describe("P2 MCP", function () {
  this.timeout(120000);

  let token = "";
  let paper: any;
  let attachment: any;
  let annotation: any;
  const addon = () => Z().ResearchGraph;
  const mcp = () => addon().hooks.mcp;

  before(async function () {
    paper = await createPaper("MCP 验收文献 Risk Prediction");
    paper.setField("abstractNote", "摘要内容");
    await paper.saveTx();
    const path = PathUtils.join(PathUtils.tempDir, `rg-p2-${Date.now()}.pdf`);
    await IOUtils().write(path, minimalPdf(2));
    attachment = await Z().Attachments.importFromFile({
      file: path,
      parentItemID: paper.id,
    });
    annotation = new (Z().Item)("annotation");
    annotation.libraryID = attachment.libraryID;
    annotation.parentID = attachment.id;
    annotation.annotationType = "highlight";
    annotation.annotationColor = "#ffd400";
    annotation.annotationText = "Page 2 sample result";
    annotation.annotationComment = "批注";
    annotation.annotationPageLabel = "2";
    annotation.annotationSortIndex = "00001|000100|00100";
    annotation.annotationPosition = JSON.stringify({
      pageIndex: 1,
      rects: [[72, 700, 200, 724]],
    });
    await annotation.saveTx();
  });

  after(async function () {
    await mcp().disconnect();
  });

  describe("没有连接时", function () {
    it("默认没有令牌，所有请求都被拒绝", async function () {
      await mcp().disconnect();
      assert.equal(mcp().token(), "");
      for (const authorization of [undefined, "Bearer ", "Bearer undefined"]) {
        const response = await post(
          PING,
          authorization ? { Authorization: authorization } : {},
        );
        assert.equal(response.status, 401, String(authorization));
      }
    });

    it("网页发来的请求连响应都拿不到", async function () {
      let failed = false;
      try {
        await fetch(url(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(PING),
        });
      } catch {
        failed = true;
      }
      assert.isTrue(failed);
    });
  });

  describe("菜单", function () {
    const menuItem = (id: string): any =>
      id === "menu-open-workbench"
        ? Array.from(win().document.querySelectorAll("#menu_ToolsPopup menuitem") as any[]).find((item: any) => /ResearchGraph/.test(item.getAttribute("label") || ""))
        : win().document.querySelector(`menuitem[data-l10n-id="researchgraph-${id}"]`);

    /** MenuManager 在菜单打开前才生成菜单项（P0-S1）。 */
    const buildToolsMenu = () => {
      const popup = win().document.getElementById("menu_ToolsPopup");
      popup.dispatchEvent(new (win().Event)("popupshowing"));
    };

    it("工具菜单只有打开工作台；设置、连接和断开都不在工具菜单里", async function () {
      buildToolsMenu();
      const item = await waitFor(() => menuItem("menu-open-workbench"), {
        label: "open workbench",
      });
      await win().document.l10n.translateElements([item]);
      assert.include(item.getAttribute("label"), "ResearchGraph");
      assert.isNull(menuItem("menu-settings"));
      assert.isNull(menuItem("menu-connect-ai"));
      assert.isNull(menuItem("menu-disconnect-ai"));
    });

    /** 走真实的打开流程。先关再开，上一个用例用人工事件构建的菜单才会被清掉。 */
    const reopenToolsMenu = async (popup: any) => {
      /** 菜单事件迟迟不来时报出当时的窗口状态，而不是只有一个笼统的超时。 */
      const eventOrDiag = (type: string) =>
        new Promise<void>((resolve, reject) => {
          const timer = setTimeout(
            () =>
              reject(
                new Error(
                  `${type} never fired; popup.state=${popup.state} ` +
                    `visibility=${win().document.visibilityState} focus=${win().document.hasFocus()} ` +
                    `windowState=${win().windowState}`,
                ),
              ),
            20000,
          );
          popup.addEventListener(
            type,
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
      if (popup.state === "open") {
        const hidden = eventOrDiag("popuphidden");
        popup.hidePopup();
        await hidden;
        // Zotero 关闭菜单后要等空闲才移除这一轮的命令监听（menuManager.js:666）。
        // 不等的话监听会叠加，真实用户开关菜单没有这么快。
        await new Promise((resolve) => win().requestIdleCallback(resolve));
        await Z().Promise.delay(100);
      }
      const shown = eventOrDiag("popupshown");
      popup.openPopupAtScreen(200, 200, true);
      await shown;
    };

    it("从真实打开的工具菜单点“打开 ResearchGraph”，只打开一个工作台", async function () {
      const popup = win().document.getElementById("menu_ToolsPopup");
      await reopenToolsMenu(popup);
      await reopenToolsMenu(popup);
      await waitFor(() => menuItem("menu-open-workbench"), { label: "open item" });
      menuItem("menu-open-workbench").doCommand();
      await waitFor(() => frameDoc(), { label: "workbench" });
      // 多绑一次监听的话，第二次会紧跟着到来、开出第二个标签页。
      await Z().Promise.delay(500);
      const tabs = win().Zotero_Tabs._tabs.filter(
        (tab: any) => tab.type === "researchgraph",
      );
      assert.isAtMost(tabs.length, 1);
      popup.hidePopup();
    });
  });

  describe("连接后", function () {
    before(async function () {
      await mcp().connect();
      token = mcp().token();
      assert.match(token, /^[0-9a-f]{64}$/);
    });

    it("写出连接说明、桥接脚本和 Skill，说明里有令牌", async function () {
      const folder = PathUtils.join(Z().DataDirectory.dir, "researchgraph-ai");
      const guide: string = await IOUtils().readUTF8(
        PathUtils.join(folder, "CONNECT.md"),
      );
      assert.include(guide, token);
      assert.include(guide, url());
      assert.include(
        await IOUtils().readUTF8(PathUtils.join(folder, "researchgraph-mcp.mjs")),
        "RESEARCHGRAPH_TOKEN",
      );
      const skill: string = await IOUtils().readUTF8(
        PathUtils.join(folder, "skills", "researchgraph", "SKILL.md"),
      );
      assert.match(skill, /^---\r?\nname: researchgraph\r?\n/);
    });

    it("重复连接不换令牌，已配置好的客户端不会失效", async function () {
      await mcp().connect();
      assert.equal(mcp().token(), token);
    });

    it("令牌错误时拒绝，正确时通过", async function () {
      const wrong = await post(PING, { Authorization: "Bearer wrong" });
      assert.equal(wrong.status, 401);
      const right = await post(PING, { Authorization: `Bearer ${token}` });
      assert.equal(right.status, 200);
      assert.deepEqual(await right.json(), { jsonrpc: "2.0", id: 1, result: {} });
    });

    it("通知回 202，GET 回 405", async function () {
      const headers = { Authorization: `Bearer ${token}` };
      const note = await post(
        { jsonrpc: "2.0", method: "notifications/initialized" },
        headers,
      );
      assert.equal(note.status, 202);
      const get = await fetch(url(), {
        headers: { ...headers, "Zotero-Allowed-Request": "1" },
      });
      assert.equal(get.status, 405);
    });

    it("带正确令牌时，伪造 Host 和网页请求仍被拒绝", async function () {
      const Subprocess = subprocess();
      const root = repoRoot();
      const proc = await Subprocess.call({
        command: await nodeExecutable(),
        arguments: [PathUtils.join(root, "scripts", "mcp-e2e-probe.mjs")],
        workdir: root,
        environmentAppend: true,
        environment: { RG_URL: url(), RG_TOKEN: token },
      });
      let output = "";
      for (;;) {
        const chunk = await proc.stdout.readString();
        if (!chunk) break;
        output += chunk;
      }
      await proc.wait();
      const result = JSON.parse(output);
      assert.equal(result.plain.status, 200, output);
      assert.equal(result.evilHost.status, 400, output);
      // 对网页来说必须和 Zotero 没开一样：连接直接断开，拿不到任何响应。
      assert.isTrue(result.origin.dropped, output);
      assert.isTrue(result.browserAgent.dropped, output);
    });

    it("真实客户端走通：读文献、读原文、写入、实时显示、撤销（HTTP）", async function () {
      await openWorkbench();
      const key = { library: "u", itemKey: paper.key };

      const first = await runClient("http", token, [
        { name: "create_project", arguments: { title: "AI 建的项目" } },
        { name: "search_papers", arguments: { query: "Risk Prediction" } },
        { name: "get_paper", arguments: key },
        { name: "read_paper_text", arguments: { ...key, limit: 500 } },
      ]);
      assert.isUndefined(first.failure, first.failure);
      assert.equal(first.server.name, "researchgraph");
      assert.include(first.instructions, "take effect immediately");
      assert.includeMembers(first.tools, [
        "apply_changes",
        "get_project",
        "read_paper_text",
      ]);

      const [created, search, details, text] = first.calls;
      const projectId = created.value.projectId;
      assert.deepInclude(search.value[0], { itemKey: paper.key, library: "u" });
      assert.equal(details.value.abstract, "摘要内容");
      assert.equal(details.value.attachments[0].key, attachment.key);
      assert.deepInclude(details.value.annotations[0], {
        key: annotation.key,
        text: "Page 2 sample result",
        pageIndex: 1,
        pageLabel: "2",
      });
      assert.include(text.value.text, "sample result");
      assert.equal(text.value.attachmentKey, attachment.key);

      // 工作台停留在别的项目时，新项目也要出现在列表里。
      await waitFor(() => frameDoc().body.textContent.includes("AI 建的项目"), {
        label: "project appears in workbench",
      });

      // 相当于用户切到这个项目，之后不再操作界面。
      addon().hooks.dispatch({ type: "focusNode", projectId, nodeId: "" });
      const second = await runClient("http", token, [
        {
          name: "apply_changes",
          arguments: {
            projectId,
            reason: "用户要求整理风险预测",
            changes: [
              { op: "create_node", ref: "q", type: "Question", title: "如何预测风险？" },
              {
                op: "create_node",
                ref: "c",
                type: "Idea",
                title: "模型有效",
                parent: "q",
              },
              { op: "link_paper", node: "c", ...key },
              {
                op: "create_evidence",
                ref: "ev",
                node: "c",
                ...key,
                annotationKey: annotation.key,
                attachmentKey: attachment.key,
                pageIndex: 1,
                pageLabel: "2",
                quote: "Page 2 sample result",
                finding: "第二页的结果",
                relation: "supports",
              },
            ],
          },
        },
        { name: "get_project", arguments: { projectId } },
        { name: "check_sources", arguments: { projectId } },
        // 这些限制在真实链路上也要生效。
        {
          name: "apply_changes",
          arguments: {
            projectId,
            reason: "r",
            changes: [
              {
                op: "create_edge",
                source: "x",
                target: "y",
                relation: "informs",
                createdAt: "1",
              },
            ],
          },
        },
      ]);
      assert.isUndefined(second.failure, second.failure);
      const [applied, graph, sources, refused] = second.calls;
      assert.isUndefined(applied.error, applied.error);
      const claimId = applied.value.refs.c;
      assert.equal(graph.value.nodes.length, 3);
      assert.equal(graph.value.evidence[0].reviewStatus, "suggested");
      assert.equal(graph.value.evidence[0].extractedBy, "ai");
      assert.equal(sources.value.evidence[applied.value.refs.ev].status, "ok");
      assert.include(refused.error, "error-ai-input");

      // 不操作界面，工作台自己显示 AI 的修改。
      selectWorkbenchTab();
      await waitNode(claimId);
      assert.include(nodeEl(claimId).textContent, "模型有效");
      assert.include(nodeEl(claimId).textContent, "AI");
      await screenshot("p2-ai-changes");

      const { entries } = await app().mutation.history(projectId);
      assert.equal(entries[0].origin, "ai");
      assert.equal(entries[0].reason, "用户要求整理风险预测");

      const third = await runClient("http", token, [
        { name: "undo", arguments: { projectId } },
        { name: "get_project", arguments: { projectId } },
      ]);
      assert.isUndefined(third.calls[0].error, third.calls[0].error);
      assert.equal(third.calls[1].value.nodes.length, 0);
      await waitFor(() => !nodeEl(claimId), { label: "node removed after undo" });
    });

    it("真实客户端握手后记入连接过的客户端", function () {
      const client = mcp()
        .clients()
        .find((entry: any) => entry.name === "researchgraph-e2e");
      assert.isOk(client, JSON.stringify(mcp().clients()));
      assert.equal(client.version, "1");
      assert.isAbove(client.lastSeen, Date.now() - 600000);
    });

    it("真实客户端通过 stdio 桥接也能用，中文不损坏", async function () {
      const bridge = PathUtils.join(
        Z().DataDirectory.dir,
        "researchgraph-ai",
        "researchgraph-mcp.mjs",
      );
      const output = await runClient(
        "stdio",
        token,
        [
          { name: "create_project", arguments: { title: "桥接项目 中文" } },
          { name: "list_projects" },
        ],
        bridge,
      );
      assert.isUndefined(output.failure, output.failure);
      assert.include(
        output.calls[1].value.map((project: any) => project.title),
        "桥接项目 中文",
      );
    });

    it("断开后令牌立即失效，连接说明被删除", async function () {
      await mcp().disconnect();
      const response = await post(PING, { Authorization: `Bearer ${token}` });
      assert.equal(response.status, 401);
      assert.isFalse(
        await IOUtils().exists(
          PathUtils.join(Z().DataDirectory.dir, "researchgraph-ai", "CONNECT.md"),
        ),
      );
    });

    it("再次连接生成新令牌，旧令牌不能用", async function () {
      await mcp().connect();
      assert.notEqual(mcp().token(), token);
      const response = await post(PING, { Authorization: `Bearer ${token}` });
      assert.equal(response.status, 401);
    });
  });
});
