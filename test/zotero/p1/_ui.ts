import { Z, waitFor, win } from "../_helpers";

/* 工作台界面的操作工具：走真实 DOM 和真实消息桥，不绕过界面。 */

export const TAB_ID = "researchgraph-workbench-tab";
export const FRAME_ID = `${TAB_ID}-frame`;
export const addon = () => Z().ResearchGraph;
export const app = () => addon().app;

export const frameWindow = (): any =>
  (win().document.getElementById(FRAME_ID) as any)?.contentWindow;
export const frameDoc = (): any => frameWindow()?.document;

export const byTestId = (id: string): any =>
  frameDoc()?.querySelector(`[data-testid="${id}"]`) ?? null;

export const waitTestId = (id: string, timeout = 15000): Promise<any> =>
  waitFor(() => byTestId(id), { label: `testid ${id}`, timeout }).catch((error) => {
    // 把界面上的提示带进错误信息，否则超时看不出原因。
    throw new Error(`${error.message}; notice=${byTestId("notice")?.textContent ?? "none"}`);
  });

export const nodeEl = (id: string): any =>
  frameDoc()?.querySelector(`.react-flow__node[data-id="${id}"]`) ?? null;

export const waitNode = (id: string): Promise<any> =>
  waitFor(() => nodeEl(id), { label: `node ${id}` });

export async function click(id: string): Promise<void> {
  await waitTestId(id);
  // 像用户一样等按钮可用再点（例如对话框还在读取目标项目时）。
  const el: any = await waitFor(() => (byTestId(id)?.disabled ? null : byTestId(id)), {
    label: `${id} enabled`,
  });
  el.click();
  await Z().Promise.delay(20);
}

/** 按 React 受控组件要求的方式改值：调用原生 setter，再派发事件。 */
export function setValue(element: any, value: string): void {
  const w = frameWindow();
  const proto =
    element.tagName === "TEXTAREA"
      ? w.HTMLTextAreaElement.prototype
      : element.tagName === "SELECT"
        ? w.HTMLSelectElement.prototype
        : w.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
  const type = element.tagName === "SELECT" ? "change" : "input";
  element.dispatchEvent(new w.Event(type, { bubbles: true }));
}

export async function fill(id: string, value: string): Promise<void> {
  setValue(await waitTestId(id), value);
}

/** TextField 在失去焦点时提交。 */
export async function fillAndCommit(id: string, value: string): Promise<void> {
  const element = await waitTestId(id);
  const w = frameWindow();
  element.focus();
  setValue(element, value);
  await Z().Promise.delay(20);
  // React 17+ 用 focusout 实现 onBlur。
  element.dispatchEvent(new w.FocusEvent("focusout", { bubbles: true }));
}

export function selectNode(id: string): void {
  const w = frameWindow();
  const node = nodeEl(id);
  const rect = node.getBoundingClientRect();
  const init = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: w,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
    button: 0,
  };
  node.dispatchEvent(new w.MouseEvent("mousedown", { ...init, buttons: 1 }));
  node.dispatchEvent(new w.MouseEvent("mouseup", { ...init, buttons: 0 }));
  node.dispatchEvent(new w.MouseEvent("click", { ...init, buttons: 0 }));
}

/** 目录按钮和画布选中走同一条路，比合成拖动事件稳定。 */
export async function openNodeFromDirectory(title: string): Promise<void> {
  const button = await waitFor(
    () =>
      Array.from(
        frameDoc().querySelectorAll('[data-testid="node-directory"] button') as any[],
      ).find((b: any) => b.textContent.trim() === title),
    { label: `directory entry ${title}` },
  );
  (button as any).click();
  await waitFor(
    () => byTestId("node-title")?.value === title,
    { label: `panel shows ${title}` },
  );
  // 关联文献、关联证据默认收起；展开后切换节点时保持展开。
  openPanelSections();
}

/** 展开详情面板里收起的分区（关联文献、关联证据）。已展开的不动。 */
export function openPanelSections(): void {
  for (const name of ["papers", "evidence"]) {
    const toggle = byTestId(`section-toggle-${name}`);
    if (toggle && toggle.getAttribute("aria-expanded") !== "true") toggle.click();
  }
}

export async function closeWorkbench(): Promise<void> {
  addon().host.closeWorkbench(win());
  await waitFor(() => !win().document.getElementById(FRAME_ID), { label: "frame removed" });
}

export async function openWorkbench(): Promise<void> {
  addon().host.openWorkbench(win());
  await waitFor(() => frameDoc()?.querySelector(".rg-app"), { label: "workbench rendered" });
  if ((await app().repository.listProjects()).length)
    await waitFor(() => byTestId("project-title"), { label: "initial project loaded" });
}

export function selectWorkbenchTab(): void {
  win().Zotero_Tabs.select(TAB_ID);
}

export function selectLibraryTab(): void {
  win().Zotero_Tabs.select("zotero-pane");
}

/** 把当前工作台存成 PNG，供人检查布局。文件放在系统临时目录，测试结束后还在。 */
export async function screenshot(name: string): Promise<string> {
  const w = frameWindow();
  const canvas = w.document.createElement("canvas");
  canvas.width = Math.ceil(w.innerWidth);
  canvas.height = Math.ceil(w.innerHeight);
  canvas
    .getContext("2d")
    .drawWindow(w, 0, 0, canvas.width, canvas.height, "white");
  const base64 = canvas.toDataURL("image/png").split(",")[1];
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const dir = PathUtils.join(PathUtils.tempDir, "researchgraph-screens");
  await (globalThis as any).IOUtils.makeDirectory(dir, { ignoreExisting: true });
  const path = PathUtils.join(dir, `${name}.png`);
  await (globalThis as any).IOUtils.write(path, bytes);
  return path;
}

/** 在元素中间点右键，等菜单出现。 */
export async function contextMenuOn(element: any): Promise<any> {
  const view = frameWindow();
  const rect = element.getBoundingClientRect();
  element.dispatchEvent(
    new view.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }),
  );
  return waitTestId("context-menu");
}

/** 依次点菜单项，前面的是打开子菜单的项。点完后菜单关闭。 */
export async function menuSelect(...ids: string[]): Promise<void> {
  for (const id of ids) await click(`ctx-${id}`);
  await waitFor(() => !byTestId("context-menu"), { label: "menu closed" });
}

/**
 * 等连线画出来。窗口被其他窗口完全挡住时，浏览器大幅降低尺寸回调频率，
 * React Flow 要很久才画连线（2026-11-05 实测），调用方要把用例超时放宽到 150 秒。
 */
export function waitEdge(selector: string): Promise<any> {
  const hidden = frameDoc().visibilityState === "hidden";
  return waitFor(() => frameDoc().querySelector(selector), {
    label: `edge ${selector} (hidden=${hidden})`,
    timeout: hidden ? 120000 : 15000,
  });
}

/** 建一个项目和若干节点，绕过界面，用于和创建流程无关的用例。 */
export async function seedGraph(
  projectId: string,
  nodes: { id: string; type: string; title: string; x: number; y: number }[],
  edges: { source: string; target: string; type: string }[] = [],
): Promise<void> {
  // 每个图谱夹具使用新工作台，避免上一组的视口、设置和项目选择渗入本组。
  await closeWorkbench();
  const settingsKey = "extensions.zotero.researchgraph.ui.settings";
  const settings = JSON.parse(Z().Prefs.get(settingsKey, true) || "{}");
  Z().Prefs.set(settingsKey, JSON.stringify({
    ...settings,
    canvas: { ...settings.canvas, showHierarchyEdges: true },
  }), true);
  await app().mutation.apply(
    [
      { kind: "project.create", value: { id: projectId, title: projectId } },
      ...nodes.map((n) => ({
        kind: "node.create",
        value: { id: n.id, projectId, type: n.type, title: n.title },
      })),
      ...edges.map((e) => ({
        kind: "edge.create",
        value: { projectId, sourceId: e.source, targetId: e.target, type: e.type },
      })),
    ],
    { projectId },
  );
  await app().repository.setLayout(
    projectId,
    nodes.map((n) => ({ nodeId: n.id, x: n.x, y: n.y })),
  );
}
