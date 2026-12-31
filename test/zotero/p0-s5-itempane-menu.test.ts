import { assert } from "chai";
import { config } from "../../package.json";
import { Z, createPaper, flushNotes, minimalPdf, note, waitFor, win } from "./_helpers";

/**
 * P0-S5：文献侧栏与右键菜单。
 * 最后一组用例会真的停用再启用插件，确认注册内容完全消失、之后能恢复。
 * 探针用插件自己的 ID 注册，所以由 Zotero 按插件 ID 自动清理的行为也一并验证。
 */
describe("P0-S5 文献侧栏与右键菜单", function () {
  this.timeout(90000);

  const L10N_ID = `${config.addonRef}-menu-open-workbench`;
  const ICON = "chrome://zotero/skin/16/universal/note.svg";

  let paperA: any;
  let paperB: any;
  let note1: any;
  let attachment: any;
  let paneKey: string | false;
  let menuID: string | false;

  const renders: { title: string; tabType: string }[] = [];
  let sectionBody: any;
  let enabledFor: Record<string, boolean> = {};
  const menuContexts: { itemIDs: number[]; tabType: string }[] = [];
  const menuCommands: number[][] = [];

  const doc = () => win().document;
  // paneID 带有 CSS 转义（如 "\@"），按属性值比较，不拼进选择器。
  const section = () =>
    Array.from(doc().querySelectorAll("[data-pane]") as any[]).find(
      (element: any) => element.getAttribute("data-pane") === paneKey,
    ) as any;

  function selectLibraryTab() {
    win().Zotero_Tabs.select("zotero-pane");
  }

  async function select(ids: number[]) {
    selectLibraryTab();
    await win().ZoteroPane.selectItems(ids);
  }

  /** 打开真实的条目右键菜单，返回其中的探针菜单项。调用方负责关闭。 */
  async function openItemMenu() {
    const popup = doc().getElementById("zotero-itemmenu");
    // Zotero 在打开菜单前调用它构建菜单，这里走同样的顺序。
    await win().ZoteroPane.buildItemContextMenu();
    const shown = new Promise((resolve) =>
      popup.addEventListener("popupshown", resolve, { once: true }),
    );
    popup.openPopupAtScreen(200, 200, true);
    await shown;
    const menuItem = await waitFor(
      () => popup.querySelector(`menuitem[data-l10n-id="${L10N_ID}"]`),
      { timeout: 3000, label: "item menu entry" },
    ).catch(() => null);
    return { popup, menuItem };
  }

  async function closeMenu(popup: any) {
    // doCommand() 执行后菜单已自行关闭，不会再有 popuphidden。
    if (popup.state === "closed") return;
    const hidden = new Promise((resolve) =>
      popup.addEventListener("popuphidden", resolve, { once: true }),
    );
    popup.hidePopup();
    await hidden;
  }

  before(async function () {
    paperA = await createPaper("S5 paper A");
    paperB = await createPaper("S5 paper B");
    note1 = new (Z().Item)("note");
    note1.parentID = paperA.id;
    note1.setNote("S5 child note");
    await note1.saveTx();
    const path = PathUtils.join(Z().getTempDirectory().path, "p0-s5.pdf");
    await (globalThis as any).IOUtils.write(path, minimalPdf(1));
    attachment = await Z().Attachments.importFromFile({
      file: path,
      parentItemID: paperA.id,
    });

    paneKey = Z().ItemPaneManager.registerSection({
      paneID: "probe",
      pluginID: config.addonID,
      header: { l10nID: L10N_ID, icon: ICON },
      sidenav: { l10nID: L10N_ID, icon: ICON },
      onItemChange: ({ item, setEnabled }: any) => {
        const enabled = item.isRegularItem();
        enabledFor[item.key] = enabled;
        setEnabled(enabled);
        return true;
      },
      onRender: ({ body, item, tabType }: any) => {
        sectionBody = body;
        const title = item.getField("title");
        body.textContent = `RG:${title}`;
        renders.push({ title, tabType });
      },
    });

    menuID = Z().MenuManager.registerMenu({
      menuID: "probe-item-menu",
      pluginID: config.addonID,
      target: "main/library/item",
      menus: [
        {
          menuType: "menuitem",
          l10nID: L10N_ID,
          onShowing: (_event: any, context: any) => {
            menuContexts.push({
              itemIDs: context.items.map((i: any) => i.id),
              tabType: context.tabType,
            });
          },
          onCommand: (_event: any, context: any) => {
            menuCommands.push(context.items.map((i: any) => i.id));
          },
        },
      ],
    });
    note("s5.register", { paneKey, menuID });
  });

  after(async function () {
    await flushNotes();
  });

  describe("文献侧栏", function () {
    it("注册成功，并显示当前文献的内容", async function () {
      assert.isString(paneKey);
      await select([paperA.id]);
      await waitFor(() => sectionBody?.textContent === "RG:S5 paper A", {
        label: "section rendered",
      });
      const state = {
        connected: sectionBody.isConnected,
        hidden: section()?.hidden,
        tabType: renders[renders.length - 1].tabType,
      };
      note("s5.section", state);
      assert.isTrue(state.connected);
      assert.isNotOk(state.hidden);
      assert.strictEqual(state.tabType, "library");
    });

    it("切换文献时内容跟着变", async function () {
      await select([paperB.id]);
      await waitFor(() => sectionBody?.textContent === "RG:S5 paper B", {
        label: "section re-rendered",
      });
    });

    it("可以对附件隐藏", async function () {
      await select([attachment.id]);
      await waitFor(() => enabledFor[attachment.key] === false, { label: "onItemChange" });
      const pane = section();
      const state = { exists: !!pane, hidden: pane?.hidden };
      note("s5.sectionOnAttachment", state);
      assert.isTrue(!pane || pane.hidden);
    });

    it("选中笔记时使用笔记编辑器，分区不显示", async function () {
      await select([note1.id]);
      await Z().Promise.delay(300);
      const pane = section();
      const state = {
        onItemChangeCalled: note1.key in enabledFor,
        visible: !!pane && !pane.hidden && !!pane.getClientRects().length,
      };
      note("s5.sectionOnNote", state);
      assert.isFalse(state.visible);
    });
  });

  describe("文献库右键菜单", function () {
    it("菜单项有文字，能拿到选中文献", async function () {
      await select([paperA.id]);
      const { popup, menuItem } = await openItemMenu();
      assert.isOk(menuItem, "右键菜单中应有探针菜单项");
      const label = await waitFor(() => menuItem.label || menuItem.getAttribute("label"), {
        label: "menu label",
      });
      const commandsBefore = menuCommands.length;
      menuItem.doCommand();
      await waitFor(() => menuCommands.length > commandsBefore, { label: "menu command" });
      await closeMenu(popup);
      note("s5.itemMenu", { label, context: menuContexts[menuContexts.length - 1] });
      assert.isNotEmpty(label);
      assert.deepEqual(menuCommands[menuCommands.length - 1], [paperA.id]);
    });

    it("多选时能拿到全部文献", async function () {
      await select([paperA.id, paperB.id]);
      const { popup, menuItem } = await openItemMenu();
      assert.isOk(menuItem);
      const commandsBefore = menuCommands.length;
      menuItem.doCommand();
      await waitFor(() => menuCommands.length > commandsBefore, { label: "menu command" });
      await closeMenu(popup);
      assert.sameMembers(menuCommands[menuCommands.length - 1], [paperA.id, paperB.id]);
    });
  });

  describe("停用与重新启用插件", function () {
    let addon: any;
    let sectionWhileEnabled: any;
    const getAddon = async () => {
      const { AddonManager } = ChromeUtils.importESModule(
        "resource://gre/modules/AddonManager.sys.mjs",
      ) as any;
      return AddonManager.getAddonByID(config.addonID);
    };

    before(async function () {
      addon = await getAddon();
      assert.isOk(addon, "应能通过 AddonManager 找到插件");
      await select([paperA.id]);
      await waitFor(() => section(), { label: "section before disable" });
      sectionWhileEnabled = section();

      const hostOpen = Z().ResearchGraph.host.openWorkbench;
      hostOpen(win());
      await waitFor(() => doc().getElementById("researchgraph-workbench-tab-frame"), {
        label: "workbench open before disable",
      });
      selectLibraryTab();
      Z().Reader.registerEventListener(
        "createViewContextMenu",
        () => undefined,
        config.addonID,
      );
    });

    after(async function () {
      // 无论前面的断言结果如何，都要把插件恢复，避免影响后续用例。
      const current = await getAddon();
      if (current && !current.isActive) await current.enable();
      await waitFor(() => Z().ResearchGraph?.data.initialized, {
        timeout: 30000,
        label: "plugin back",
      });
    });

    it("停用后界面和注册内容全部消失", async function () {
      await addon.disable();
      await waitFor(() => !Z().ResearchGraph, { label: "plugin instance removed" });
      await waitFor(() => !doc().getElementById("researchgraph-workbench-tab-frame"), {
        label: "workbench removed",
      });

      await select([paperB.id]);
      await Z().Promise.delay(500);

      const { popup, menuItem } = await openItemMenu();
      await closeMenu(popup);

      const listeners = (Z().Reader._registeredListeners as any[]).filter(
        (l) => l.pluginID === config.addonID,
      );
      const state = {
        section: !!section(),
        oldSectionConnected: !!sectionWhileEnabled?.isConnected,
        itemMenu: !!menuItem,
        readerListeners: listeners.length,
        tab: win().Zotero_Tabs._tabs.some(
          (t: any) => t.id === "researchgraph-workbench-tab",
        ),
        getStateRestored: !String(win().Zotero_Tabs.getState).includes("filter"),
      };
      note("s5.afterDisable", state);
      assert.isFalse(state.section, "侧栏分区应消失");
      assert.isFalse(state.oldSectionConnected, "旧分区元素应从文档移除");
      assert.isFalse(state.itemMenu, "右键菜单项应消失");
      assert.strictEqual(state.readerListeners, 0, "阅读器监听应被清除");
      assert.isFalse(state.tab, "工作台标签页应关闭");
      assert.isTrue(state.getStateRestored, "getState 应还原");
    });

    it("重新启用后工具菜单和工作台恢复", async function () {
      await addon.enable();
      await waitFor(() => Z().ResearchGraph?.data.initialized, {
        timeout: 30000,
        label: "plugin re-enabled",
      });

      Z().ResearchGraph.host.openWorkbench(win());
      const frame = await waitFor(
        () => doc().getElementById("researchgraph-workbench-tab-frame"),
        { label: "workbench reopen" },
      );
      await waitFor(() => frame.contentDocument?.querySelector(".react-flow__node"), {
        label: "workbench rendered after re-enable",
      });
      Z().ResearchGraph.host.closeWorkbench(win());
      selectLibraryTab();

      const options = Z().MenuManager._menuManager?.getCustomMenuOptions?.(
        "main/menubar/tools",
      );
      note("s5.afterEnable", { toolsMenuEntries: options?.length });
      assert.strictEqual(options?.length, 1, "工具菜单项应重新注册，且只有一项");
    });
  });
});
