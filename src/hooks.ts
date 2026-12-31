import { config } from "../package.json";
import type { Addon } from "./addon";
import { createApp } from "./host/app";
import { Bridge } from "./host/bridge";
import { localizedAttribute, resetLocalizer } from "./host/l10n";
import {
  connectAi,
  disconnectAi,
  getMcpToken,
  listAiClients,
  registerMcpEndpoint,
} from "./host/mcpServer";
import { attachTabDragSwitch, detachTabDragSwitch, excludeFromSession, openWorkbench, removeWorkbench } from "./host/workbenchTab";
import type { PendingAction } from "./shared/api";
import { registerEntries } from "./zotero/entries";

const MENU_ID = `${config.addonRef}-open-workbench`;

/** Zotero 10 已提供、但 zotero-types 尚未完整声明的插件接口。 */
interface MenuManagerApi {
  registerMenu(options: unknown): string | false;
}

interface MozXulElementApi {
  insertFTLIfNeeded(fileName: string): void;
}

function menuManager(): MenuManagerApi {
  return (Zotero as unknown as { MenuManager: MenuManagerApi }).MenuManager;
}

const mainWindows = () => Zotero.getMainWindows() as unknown as Window[];

export function createHooks(addon: Addon) {
  let cleanupEntries: (() => void) | null = null;
  let cleanupMcp: (() => void) | null = null;

  const bridge = new Bridge(
    () => (addon.app?.handlers as never) ?? null,
    () => addon.data.startupError,
  );

  const pushToWorkbench = (event: "changed" | "sources" | "action") => {
    for (const window of mainWindows()) bridge.pushEvent(window, event);
  };

  /** 打开工作台并交给它一个动作。工作台还没加载时，由它加载后主动来取。 */
  const dispatch = (action: PendingAction) => {
    addon.app?.pushAction(action);
    openWorkbench(Zotero.getMainWindow() as unknown as Window);
    pushToWorkbench("action");
  };

  return {
    dispatch,

    /** 菜单命令的实际逻辑。不弹文件夹，所以测试可以直接调用。 */
    mcp: { connect: connectAi, disconnect: disconnectAi, token: getMcpToken, clients: listAiClients },

    /** 工具菜单和 Zotero 设置页里的入口。设置窗口可能挡在前面，要把主窗口切到前台。 */
    openSettings(): void {
      (Zotero.getMainWindow() as unknown as Window).focus();
      dispatch({ type: "openSettings" });
    },

    async onStartup(): Promise<void> {
      await Promise.all([
        Zotero.initializationPromise,
        Zotero.unlockPromise,
        Zotero.uiReadyPromise,
      ]);

      try {
        addon.app = await createApp();
      } catch (error) {
        // 数据库不可用（比如比插件新）时不写入任何数据，工作台显示原因。
        Zotero.logError(error as Error);
        addon.data.startupError = String(error);
      }

      menuManager().registerMenu({
        menuID: MENU_ID,
        pluginID: config.addonID,
        target: "main/menubar/tools",
        menus: [
          {
            menuType: "menuitem",
            l10nID: `${config.addonRef}-menu-open-workbench`,
            onShowing: (_event: unknown, context: { menuElem?: Element }) => {
              context.menuElem?.removeAttribute("data-l10n-id");
              context.menuElem?.setAttribute("label", localizedAttribute("menu-open-workbench"));
            },
            onCommand: () => {
              openWorkbench(Zotero.getMainWindow() as unknown as Window);
            },
          },
          // 设置从工作台左下角或 Zotero 设置窗口的 ResearchGraph 页打开，工具菜单不再重复放一个入口。
        ],
      });

      // 插件关闭时 Zotero 会自动移除这个设置页（preferencePanes.js）。
      await (Zotero as any).PreferencePanes.register({
        pluginID: config.addonID,
        src: "content/preferences.xhtml",
        label: "ResearchGraph",
        image: "content/icons/graph.svg",
      });

      cleanupMcp = registerMcpEndpoint(() => addon.app);

      // 插件启用时主窗口可能已经打开，此时不会再收到 onMainWindowLoad。
      await Promise.all(mainWindows().map((window) => this.onMainWindowLoad(window)));

      if (addon.app) {
        addon.app.mutation.onChange(() => pushToWorkbench("changed"));
        cleanupEntries = registerEntries({
          app: addon.app,
          dispatch,
          onSourcesChanged: () => pushToWorkbench("sources"),
        });
      }

      addon.data.initialized = true;
    },

    async onMainWindowLoad(window: Window): Promise<void> {
      const xul = (window as unknown as { MozXULElement: MozXulElementApi }).MozXULElement;
      xul.insertFTLIfNeeded(`${config.addonRef}-addon.ftl`);
      excludeFromSession(window);
      attachTabDragSwitch(window);
      bridge.attach(window);
    },

    async onMainWindowUnload(window: Window): Promise<void> {
      detachTabDragSwitch(window);
      bridge.detach(window);
    },

    /** Zotero 退出：只停止监听并关闭数据库，界面由 Zotero 自己销毁。 */
    async onAppQuit(): Promise<void> {
      const app = addon.app;
      addon.app = null;
      cleanupMcp?.();
      cleanupMcp = null;
      try {
        cleanupEntries?.();
      } finally {
        cleanupEntries = null;
        await app?.close();
      }
    },

    async onShutdown(): Promise<void> {
      for (const window of mainWindows()) {
        removeWorkbench(window);
        detachTabDragSwitch(window);
        bridge.detach(window);
      }
      resetLocalizer();
      await this.onAppQuit();
      addon.data.initialized = false;
      delete (Zotero as unknown as Record<string, unknown>)[config.addonInstance];
    },
  };
}
