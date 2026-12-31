import { config } from "../../package.json";

/**
 * 工作台容器：Zotero 主窗口里的自定义标签页 + iframe。
 *
 * Zotero 没有公开的自定义标签页接口，这里只依赖 Zotero_Tabs.add/select/close/getState。
 * 有一个必须处理的坑：Zotero_Tabs.restoreState() 对未知类型的标签页会抛 TypeError，
 * 中断后续标签页的恢复。所以工作台标签页不能进入会话状态，见 excludeFromSession()。
 */

export const TAB_TYPE = config.addonRef;
export const TAB_ID = `${config.addonRef}-workbench-tab`;
export const WORKBENCH_URL = `chrome://${config.addonRef}/content/workbench.html`;

const XHTML_NS = "http://www.w3.org/1999/xhtml";

interface TabState {
  type: string;
}

interface ZoteroTabs {
  add(options: {
    id: string;
    type: string;
    title: string;
    data: Record<string, unknown>;
    select: boolean;
  }): { id: string; container: Element };
  select(id: string): void;
  close(id: string): void;
  getState(): TabState[];
  _tabs: { id: string }[];
}

type MainWindow = Window & { Zotero_Tabs: ZoteroTabs };

const originalGetState = new WeakMap<ZoteroTabs, ZoteroTabs["getState"]>();

/** 让会话状态不包含工作台标签页。每个主窗口调用一次。 */
export function excludeFromSession(window: Window): void {
  const tabs = (window as MainWindow).Zotero_Tabs;
  if (originalGetState.has(tabs)) return;
  const original = tabs.getState;
  originalGetState.set(tabs, original);
  tabs.getState = function (this: ZoteroTabs) {
    return original.call(this).filter((tab) => tab.type !== TAB_TYPE);
  };
}

export function openWorkbench(window: Window): Element {
  const tabs = (window as MainWindow).Zotero_Tabs;
  if (tabs._tabs.some((tab) => tab.id === TAB_ID)) {
    tabs.select(TAB_ID);
    return window.document.getElementById(`${TAB_ID}-frame`)!;
  }

  const { container } = tabs.add({
    id: TAB_ID,
    type: TAB_TYPE,
    title: "ResearchGraph",
    // 必须传 data：标签栏渲染时会读取 tab.data.icon，缺失会报错并连累之后打开的标签页。
    data: {},
    select: true,
  });
  const frame = window.document.createElementNS(XHTML_NS, "iframe") as HTMLIFrameElement;
  frame.id = `${TAB_ID}-frame`;
  frame.setAttribute("src", WORKBENCH_URL);
  frame.setAttribute("style", "flex: 1; width: 100%; height: 100%; border: 0;");
  container.appendChild(frame);
  return frame;
}

/** 悬停多久切换到工作台。太短会在拖过标签栏时误切。 */
const TAB_HOVER_MS = 400;
const tabDragCleanups = new WeakMap<Window, () => void>();

/** 拖着选区、条目或文件停在工作台标签上，自动切过去，松手前就能选落点。 */
export function attachTabDragSwitch(window: Window): void {
  if (tabDragCleanups.has(window)) return;
  const document = window.document;
  let timer: number | null = null;
  const clear = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
  };
  const onDragOver = (event: Event) => {
    const drag = event as DragEvent;
    const types = Array.from(drag.dataTransfer?.types ?? []);
    const overTab = (drag.target as Element | null)?.closest?.(`[data-id="${TAB_ID}"]`);
    if (!overTab || !["zotero/annotation", "zotero/item", "Files"].some((type) => types.includes(type))) {
      clear();
      return;
    }
    if (timer === null) {
      timer = window.setTimeout(() => {
        timer = null;
        (window as MainWindow).Zotero_Tabs.select(TAB_ID);
      }, TAB_HOVER_MS);
    }
  };
  document.addEventListener("dragover", onDragOver, true);
  document.addEventListener("dragend", clear, true);
  document.addEventListener("drop", clear, true);
  tabDragCleanups.set(window, () => {
    clear();
    document.removeEventListener("dragover", onDragOver, true);
    document.removeEventListener("dragend", clear, true);
    document.removeEventListener("drop", clear, true);
    tabDragCleanups.delete(window);
  });
}

export function detachTabDragSwitch(window: Window): void {
  tabDragCleanups.get(window)?.();
}

export function closeWorkbench(window: Window): void {
  const tabs = (window as MainWindow).Zotero_Tabs;
  if (tabs._tabs.some((tab) => tab.id === TAB_ID)) {
    tabs.close(TAB_ID);
  }
}

/** 停用插件时调用：关闭标签页并还原 getState。 */
export function removeWorkbench(window: Window): void {
  closeWorkbench(window);
  const tabs = (window as MainWindow).Zotero_Tabs;
  const original = originalGetState.get(tabs);
  if (original) {
    tabs.getState = original;
    originalGetState.delete(tabs);
  }
}
