import { assert } from "chai";

/**
 * 接口回归测试：Zotero 升级后先跑这里，快速发现本插件依赖的接口是否变化。
 * 运行在临时配置文件的真实 Zotero 中。
 */
describe("Zotero API surface", function () {
  const z = Zotero as unknown as Record<string, any>;

  it("插件已完成初始化", function () {
    assert.isTrue(z.ResearchGraph.data.initialized);
  });

  it("运行在 Zotero 10 上", function () {
    assert.match(Zotero.version, /^10\./);
  });

  it("插件注册接口存在", function () {
    assert.isFunction(z.MenuManager.registerMenu);
    assert.isFunction(z.ItemPaneManager.registerSection);
    assert.isFunction(z.Reader.registerEventListener);
    assert.isFunction(z.Reader.open);
  });

  it("独立数据库接口存在", function () {
    assert.isFunction(z.DBConnection);
    assert.isFunction(z.DBConnection.prototype.executeTransaction);
    assert.isFunction(z.DBConnection.prototype.queryAsync);
  });

  it("主窗口定位接口符合预期", function () {
    const win = Zotero.getMainWindow() as unknown as Record<string, any>;
    assert.isFunction(win.ZoteroPane.selectItems);
    assert.isFunction(win.ZoteroPane.getSelectedLibraryIDs);
    assert.isFunction(win.Zotero_Tabs.add);
    // 插件依赖复数接口；单数兼容接口是否抛错不属于插件契约。
    const libraryIDs = win.ZoteroPane.getSelectedLibraryIDs();
    assert.isArray(libraryIDs);
    for (const libraryID of libraryIDs) assert.isNumber(libraryID);
  });
});
