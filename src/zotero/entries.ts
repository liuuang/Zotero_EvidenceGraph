import { parseSettings } from "../domain/settings";
import { sourceTypeEnabled } from "../domain/nodeTypes";
import { config } from "../../package.json";
import type { PaperKey } from "../domain/model";
import { localizedAttribute, t } from "../host/l10n";
import type { App } from "../host/app";
import type { PendingAction } from "../shared/api";
import type { ZoteroAdapterImpl } from "./ZoteroAdapterImpl";

/** Zotero 内的辅助入口：文献右键菜单、文献侧栏、阅读器动作、来源变化监听。 */

const Z = () => Zotero as unknown as Record<string, any>;
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const ICON = `chrome://${config.addonRef}/content/icons/graph.svg`;

export interface EntryDeps {
  app: App;
  /** 打开工作台并把动作交给它。 */
  dispatch: (action: PendingAction) => void;
  /** Zotero 中的文献发生变化。 */
  onSourcesChanged: () => void;
}

const typeEnabled = (type: string) => sourceTypeEnabled(parseSettings(String(Z().Prefs.get(`${config.prefsPrefix}.ui.settings`, true) || "")), type);

function notifyError(message: string): void {
  const progress = new (Z().ProgressWindow)({ closeOnClick: true });
  progress.changeHeadline("ResearchGraph");
  progress.addDescription(message);
  progress.show();
  progress.startCloseTimer(5000);
}

export function registerEntries({ app, dispatch, onSourcesChanged }: EntryDeps): () => void {
  const send = dispatch;
  dispatch = (action) => {
    const type = action.type === "createEvidence" ? "EvidenceRecord" : action.type === "linkPapers" ? "Paper" : null;
    if (type && !typeEnabled(type)) { notifyError(t("error-type-disabled")); return; }
    send(action);
  };
  const cleanups: (() => void)[] = [];
  const adapter = app.adapter as ZoteroAdapterImpl;

  cleanups.push(registerItemMenu(app, adapter, dispatch));
  cleanups.push(registerItemPane(app, adapter, dispatch));
  cleanups.push(registerReader(adapter, dispatch));
  cleanups.push(registerNotifier(onSourcesChanged));
  return () => {
    for (const cleanup of cleanups.reverse()) {
      try {
        cleanup();
      } catch (error) {
        Zotero.logError(error as Error);
      }
    }
  };
}

function registerItemMenu(
  app: App,
  adapter: ZoteroAdapterImpl,
  dispatch: EntryDeps["dispatch"],
): () => void {
  const menuID = `${config.addonRef}-link-papers`;
  Z().MenuManager.registerMenu({
    menuID,
    pluginID: config.addonID,
    target: "main/library/item",
    menus: [
      {
        menuType: "menuitem",
        l10nID: `${config.addonRef}-menu-link-papers`,
        // 文献功能关掉时菜单项不出现。
        onShowing: (_event: unknown, context: { setVisible?: (v: boolean) => void; menuElem?: Element }) => {
          context.menuElem?.removeAttribute("data-l10n-id");
          context.menuElem?.setAttribute("label", localizedAttribute("menu-link-papers"));
          context.setVisible?.(typeEnabled("Paper"));
        },
        // onCommand 不一定在 doCommand 返回前执行（P0-S5），不依赖同步结果。
        onCommand: (_event: unknown, context: { items?: unknown[] }) => {
          void (async () => {
            const papers = adapter.papersFromItems(context.items ?? []);
            if (papers.length === 0) {
              notifyError(t("notice-no-papers-selected"));
              return;
            }
            const refs = await app.handlers.paperRefs({ papers });
            dispatch({ type: "linkPapers", papers: refs });
          })().catch((error) => Zotero.logError(error));
        },
      },
    ],
  });
  // 注册时传了 pluginID，停用时 Zotero 自动清理（P0-S5）；再手动注销只会报错。
  return () => undefined;
}

function registerItemPane(
  app: App,
  adapter: ZoteroAdapterImpl,
  dispatch: EntryDeps["dispatch"],
): () => void {
  let rendered: { body: HTMLElement; paper: PaperKey } | null = null;

  async function render(body: HTMLElement, paper: PaperKey): Promise<void> {
    const usage = await app.repository.getPaperUsage(paper);
    const doc = body.ownerDocument!;
    const element = (tag: string, text?: string) => {
      const node = doc.createElementNS(XHTML_NS, tag) as HTMLElement;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    // 切换文献时旧的查询可能晚于新的返回。
    if (rendered?.body === body && rendered.paper.itemKey !== paper.itemKey) return;
    body.replaceChildren();
    body.setAttribute("data-researchgraph-usage", paper.itemKey);

    const nodeLink = (projectId: string, nodeId: string, label: string) => {
      const button = element("button", label);
      button.setAttribute("data-researchgraph-node", nodeId);
      button.setAttribute(
        "style",
        "display:block;width:100%;text-align:start;margin:2px 0;padding:3px 6px;cursor:pointer;white-space:normal;",
      );
      button.addEventListener("click", () => {
        dispatch({ type: "focusNode", projectId, nodeId });
      });
      return button;
    };

    const paperOn = typeEnabled("Paper"), evidenceOn = typeEnabled("EvidenceRecord");
    const links = paperOn ? usage.links : [], evidenceRows = evidenceOn ? usage.evidence : [];
    if (links.length === 0 && evidenceRows.length === 0) {
      body.append(element("div", t("pane-empty")));
    }
    if (links.length > 0) {
      const heading = element("div", t("pane-linked-nodes"));
      heading.setAttribute("style", "font-weight:600;margin:4px 0;");
      body.append(heading);
      for (const link of links) {
        body.append(
          nodeLink(
            link.projectId,
            link.nodeId,
            `${link.projectTitle} › ${link.nodeTitle} · ${t(`relation-${link.relation}`)}`,
          ),
        );
      }
    }
    if (evidenceRows.length > 0) {
      const heading = element("div", t("pane-evidence"));
      heading.setAttribute("style", "font-weight:600;margin:8px 0 4px;");
      body.append(heading);
      for (const { evidence, nodes } of evidenceRows) {
        const card = element("div");
        card.setAttribute(
          "style",
          "margin:4px 0;padding:4px 6px;border-inline-start:3px solid #ffd400;",
        );
        card.append(element("div", evidence.finding || evidence.quote));
        for (const node of nodes) {
          card.append(
            nodeLink(node.projectId, node.nodeId, `${node.projectTitle} › ${node.nodeTitle}`),
          );
        }
        body.append(card);
      }
    }
    if (!paperOn) return;
    const add = element("button", t("pane-link-this"));
    add.setAttribute("style", "margin-top:8px;cursor:pointer;");
    add.addEventListener("click", () => {
      void Promise.resolve(app.handlers.paperRefs({ papers: [paper] })).then((refs) => {
        dispatch({ type: "linkPapers", papers: refs });
      });
    });
    body.append(add);
  }

  const paneKey = Z().ItemPaneManager.registerSection({
    paneID: "usage",
    pluginID: config.addonID,
    header: { l10nID: `${config.addonRef}-pane-header`, icon: ICON },
    sidenav: { l10nID: `${config.addonRef}-pane-sidenav`, icon: ICON },
    onItemChange: ({ item, setEnabled }: any) => {
      // 文献和证据都关掉时，整个分区不出现。
      setEnabled(!!item?.isRegularItem?.() && (typeEnabled("Paper") || typeEnabled("EvidenceRecord")));
      return true;
    },
    // 不用 onAsyncRender：Zotero 会推迟到分区滚入视口才调用，而这里查询很快，
    // 直接在 onRender 里发起即可，内容总是最新的。
    onRender: ({ body, item }: any) => {
      const [paper] = adapter.papersFromItems([item]);
      if (!paper) return;
      rendered = { body, paper };
      void render(body, paper).catch((error) => Zotero.logError(error));
    },
  });

  const unlisten = app.mutation.onChange(() => {
    if (rendered?.body?.isConnected) {
      void render(rendered.body, rendered.paper).catch((error) => Zotero.logError(error));
    }
  });

  return () => {
    unlisten();
    if (paneKey) Z().ItemPaneManager.unregisterSection(paneKey);
  };
}

function registerReader(
  adapter: ZoteroAdapterImpl,
  dispatch: EntryDeps["dispatch"],
): () => void {
  // 右键时用：选区消失后工具条会被移除，按钮不在文档里就说明这段选区已经失效。
  let active: { readerID: number; button: Element; create: () => void } | null = null;
  const onViewMenu = (event: any) => {
    if (!typeEnabled("EvidenceRecord")) return;
    const { reader, append } = event;
    if (!active || active.readerID !== reader.itemID || !active.button.isConnected) return;
    const create = active.create;
    append({ label: t("reader-create-evidence"), onCommand: create });
  };

  const onSelectionPopup = (event: any) => {
    if (!typeEnabled("EvidenceRecord")) return;
    // append 必须同步调用（P0-S4）。
    const { reader, doc, params, append } = event;
    const selection = params.annotation;
    const text: string = selection?.text ?? "";
    if (!selection || !text) return;
    const editable = adapter.isEditable(reader.itemID);
    // 只有 pageIndex 等定位数据完整时才能创建真实高亮。
    const data = {
      text,
      color: "#ffd400",
      pageLabel: selection.pageLabel,
      sortIndex: selection.sortIndex,
      position: JSON.parse(JSON.stringify(selection.position)),
    };
    const button = doc.createElement("button");
    button.className = "toolbar-button wide-button";
    button.setAttribute("data-researchgraph-action", "create-evidence");
    button.textContent = t("reader-create-evidence");
    const create = () => {
      // 只读库建不了高亮。按钮照常显示，点了说明原因，而不是让入口无声消失。
      if (!editable) {
        notifyError(t("notice-readonly-library"));
        return;
      }
      void adapter
        .highlightFromSelection(reader.itemID, data)
        .then((draft) => {
          if (draft) dispatch({ type: "createEvidence", drafts: [draft] });
          else notifyError(t("notice-evidence-failed"));
        })
        .catch((error) => {
          Zotero.logError(error);
          notifyError(t("notice-evidence-failed"));
        });
    };
    button.addEventListener("click", create);
    active = { readerID: reader.itemID, button, create };
    append(button);
  };

  const onAnnotationMenu = (event: any) => {
    if (!typeEnabled("EvidenceRecord")) return;
    const { reader, params, append } = event;
    const keys = Array.from(params.ids as string[]);
    append({
      label: t("reader-create-evidence"),
      onCommand: () => {
        void (async () => {
          const libraryID = Z().Items.get(reader.itemID).libraryID;
          const drafts = [];
          for (const key of keys) {
            const draft = await adapter.draftFromAnnotation(libraryID, key);
            if (draft) drafts.push(draft);
          }
          if (drafts.length > 0) dispatch({ type: "createEvidence", drafts });
          else notifyError(t("notice-evidence-failed"));
        })().catch((error) => {
          Zotero.logError(error);
          notifyError(t("notice-evidence-failed"));
        });
      },
    });
  };

  Z().Reader.registerEventListener("renderTextSelectionPopup", onSelectionPopup, config.addonID);
  Z().Reader.registerEventListener("createAnnotationContextMenu", onAnnotationMenu, config.addonID);
  Z().Reader.registerEventListener("createViewContextMenu", onViewMenu, config.addonID);
  return () => {
    Z().Reader.unregisterEventListener("createViewContextMenu", onViewMenu);
    Z().Reader.unregisterEventListener("renderTextSelectionPopup", onSelectionPopup);
    Z().Reader.unregisterEventListener("createAnnotationContextMenu", onAnnotationMenu);
  };
}

/** Notifier 只用于及时刷新，不作为唯一依据（P0-S7）：打开项目时还要全量校验。 */
function registerNotifier(onSourcesChanged: () => void): () => void {
  let timer: number | null = null;
  const window = () => Zotero.getMainWindow() as unknown as Window;
  const observerID = Z().Notifier.registerObserver(
    {
      notify() {
        if (timer !== null) return;
        // 批量操作合并成一次刷新。
        timer = window().setTimeout(() => {
          timer = null;
          onSourcesChanged();
        }, 500);
      },
    },
    ["item", "group"],
    config.addonRef,
  );
  return () => {
    Z().Notifier.unregisterObserver(observerID);
    if (timer !== null) window().clearTimeout(timer);
  };
}
