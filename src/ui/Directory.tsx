import { NODE_LAYER_DRAG } from "./nodeLayerDrag";
import { canvasEdges } from "../domain/graph";
import { RELATION_TYPES, type RelationType } from "../domain/vocabulary";
import { hierarchyRelation } from "../domain/structure";
import { isSourceNodeType } from "../domain/vocabulary";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  addFolder,
  reparentDirectory,
  addSeparator,
  directoryRows,
  moveEntry,
  moveToFolder,
  normalizeDirectory,
  removeEntry,
  renameFolder,
  toggleFolder,
  toggleNode,
  type DirectoryLayout,
  type DirectoryRow,
} from "../domain/directory";
import type { GraphNode } from "../domain/model";
import type { ShortcutAction } from "../domain/shortcuts";
import type { ProjectGraph } from "../shared/api";
import { ContextMenu, type MenuFocus, type MenuItem } from "./ContextMenu";
import { Caret } from "./common";
import { t } from "./l10n";
import { ProjectNameInput } from "./ProjectNameInput";
import { Select } from "./Select";
import { Hint, typeColorStyle, useFeatures } from "./settings";
import { layersFor } from "../domain/layers";

const FILTER_PIERCED = "@pierced";
import { handleItemRegionKeyDown } from "./itemKeyboard";

const newEntryId = (prefix: string) =>
  `${prefix}${Math.random().toString(36).slice(2, 10)}`;
const INDENT = 14;

/**
 * 左侧图谱目录：按“包含”排成树，可以展开收起；有搜索词或类型筛选时改成平铺的匹配结果。
 * 文件夹和分隔线只整理目录，不改图谱。右键节点时先是和画布一样的节点菜单，再加目录整理的项。
 */
export function Directory(props: {
  graph: ProjectGraph;
  layersOn?: boolean;
  selectedNodes: readonly string[];
  visibleIds?: readonly string[];
  /** graph 是多个图层的合集（Ctrl/Shift 多选或点了“全部”）。 */
  multiLayer?: boolean;
  layout: DirectoryLayout;
  /** “层级”插件开着：可以选按某种关系自动排层级。 */
  byRelationAllowed?: boolean;
  onLayout: (layout: DirectoryLayout) => void;
  onReparent: (nodeId: string, parentId: string | null, relation:RelationType) => Promise<boolean>;
  relations: {label:(id:RelationType)=>string;listed?:readonly RelationType[]};
  types: {
    label: (type: string) => string;
    color: (type: string) => string;
    listed: readonly string[];
  };
  onOpen: (nodeId: string) => void;
  onRenameNode: (nodeId: string, title: string) => void;
  renameShortcuts?: Record<ShortcutAction, string>;
  /** 项目或图层切换后结束当前行的编辑，不重置目录筛选。 */
  renameScope?: string;
  /** 只在目录中改变选中，不切换画布或详情页。 */
  onSelectNodes: (nodeIds: string[]) => void;
  /** 右键节点：选中它，返回画布上同一个节点菜单的项。 */
  nodeMenu: (nodeId: string) => MenuItem[];
}): ReactNode {
  const { selectedNodes, types, onOpen } = props;
  const layersOn = useFeatures().layers;
  // 同时看多个图层时，目录列出这些图层的节点；节点可能不在当前图层，不能拖动改层级。
  const wholeProject = Boolean(props.multiLayer);
  const graph = props.graph;
  const visibleIds = wholeProject ? undefined : props.visibleIds;
  const dragged = useRef<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [isTopDropActive, setTopDropActive] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const renameScope = props.renameScope ?? graph.project.id;
  const renameScopeRef = useRef(renameScope);
  renameScopeRef.current = renameScope;
  const [renaming, setRenaming] = useState<{
    kind: "folder" | "node";
    id: string;
    scope: string;
  } | null>(null);
  useEffect(() => setRenaming(null), [renameScope]);
  const startRename = (kind: "folder" | "node", id: string) =>
    setRenaming({ kind, id, scope: renameScope });
  const [menu, setMenu] = useState<{ items: MenuItem[]; x: number; y: number; focus?: MenuFocus } | null>(
    null,
  );

  const independent=props.layout.mode==="independent";
  const relation=props.layout.relation??hierarchyRelation();
  const contains=useMemo(()=>independent
    ? Object.entries(props.layout.parents??{}).map(([target,source])=>({source,target}))
    : canvasEdges(graph).filter(edge=>edge.relation===relation).map(edge=>({source:edge.source,target:edge.target})),
    [graph,independent,relation,props.layout.parents]);
  const layout = useMemo(
    () => normalizeDirectory(props.layout, graph.nodes, contains),
    [props.layout, graph.nodes, contains],
  );
  const save = (next: DirectoryLayout) =>
    props.onLayout(normalizeDirectory(next, graph.nodes, contains));
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
  const folders = layout.entries.filter((e) => e.kind === "folder");

  const search = keyword.trim().toLowerCase();
  // 穿透节点也是目录的一种筛选：不止出现在一个图层里的节点。
  const piercedIds = useMemo(() => {
    const state = layersFor(graph);
    return new Set(
      graph.nodes
        .filter((n) => state.globalNodeIds?.includes(n.id) || state.layers.filter((l) => l.nodeIds.includes(n.id)).length > 1)
        .map((n) => n.id),
    );
  }, [graph]);
  const matchesFilter = (n: GraphNode) =>
    !typeFilter || (typeFilter === FILTER_PIERCED ? piercedIds.has(n.id) : n.type === typeFilter);
  const filtering = Boolean(search || typeFilter);
  const rows: DirectoryRow[] = filtering
    ? graph.nodes
        .filter(
          (n) =>
            matchesFilter(n) &&
            (!search ||
              n.title.toLowerCase().includes(search) ||
              n.body.toLowerCase().includes(search)),
        )
        .map((n) => ({
          kind: "node",
          id: n.id,
          depth: 0,
          hasChildren: false,
          collapsed: false,
          folderId: null,
        }))
    : directoryRows(layout, graph.nodes, contains);
  const visibleNodeIds = rows
    .filter(
      (row) =>
        row.kind === "node" &&
        (!visibleIds || visibleIds.includes(row.id)),
    )
    .map((row) => row.id);

  const drop = async (parentId: string | null) => {
    const id = dragged.current;
    dragged.current = null;
    setDragging(false);
    setTopDropActive(false);
    setDropTarget(null);
    if(!id)return;
    if(independent){
      try { props.onLayout(reparentDirectory(props.layout,id,parentId)); } catch { /* Ignore cyclic drops. */ }
      return;
    }
    if (!(await props.onReparent(id, parentId, relation))) return;
    // 文件夹是显示偏好；移动父级后清掉单独归档，让真实层级可见。
    const next = moveToFolder(layout, id, null);
    props.onLayout({
      ...next,
      collapsed: next.collapsed.filter((key) => key !== parentId),
    });
  };
  const startFolder = (afterId: string | null) => {
    const id = newEntryId("folder-");
    save(addFolder(layout, id, t("directory-new-folder"), afterId));
    startRename("folder", id);
  };
  const moveItems = (id: string): MenuItem[] => [
    {
      id: "dir-up",
      label: t("directory-move-up"),
      separated: true,
      onSelect: () => save(moveEntry(layout, id, -1)),
    },
    {
      id: "dir-down",
      label: t("directory-move-down"),
      onSelect: () => save(moveEntry(layout, id, 1)),
    },
  ];
  const openMenu = (event: React.MouseEvent, items: MenuItem[]) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ items, x: event.clientX, y: event.clientY });
  };

  const nodeMenu = (
    node: GraphNode,
    row: DirectoryRow & { kind: "node" },
  ): MenuItem[] => {
    const directoryItems: MenuItem[] = filtering
      ? []
      : [
          {
            id: "dir-folder",
            label: t("directory-move-to-folder"),
            separated: true,
            children: [
              ...folders
                .filter((f) => f.id !== row.folderId)
                .map((f) => ({
                  id: `dir-folder-${f.id}`,
                  label: f.kind === "folder" ? f.name || t("directory-new-folder") : "",
                  onSelect: () => save(moveToFolder(layout, node.id, f.id)),
                })),
              {
                id: "dir-folder-new",
                label: t("directory-new-folder-with"),
                separated: folders.length > 0,
                onSelect: () => {
                  const id = newEntryId("folder-");
                  save(
                    moveToFolder(
                      addFolder(layout, id, t("directory-new-folder"), node.id),
                      node.id,
                      id,
                    ),
                  );
                  startRename("folder", id);
                },
              },
            ],
          },
          ...(row.folderId
            ? [
                {
                  id: "dir-unfolder",
                  label: t("directory-out-of-folder"),
                  onSelect: () => save(moveToFolder(layout, node.id, null)),
                },
              ]
            : []),
          ...(row.depth === 0 || row.folderId ? moveItems(node.id) : []),
          {
            id: "dir-separator",
            label: t("directory-add-separator"),
            onSelect: () => save(addSeparator(layout, newEntryId("sep-"), node.id)),
          },
        ];
    const items = props.nodeMenu(node.id);
    if (selectedNodes.includes(node.id) && selectedNodes.length > 1) return items;
    return [...items, ...directoryItems];
  };

  return (
    <div
      className="rg-left-directory"
      data-keyboard-region="directory"
      tabIndex={0}
      onKeyDown={(event) =>
        handleItemRegionKeyDown(event, {
          selectAll: () => props.onSelectNodes(visibleNodeIds),
          clear: () => props.onSelectNodes([]),
          ...(props.renameShortcuts && !menu ? {
            rename: {
              bindings: props.renameShortcuts,
              run: (id: string) => {
                if (id.startsWith("folder:")) {
                  const folderId = id.slice("folder:".length);
                  if (!folders.some((folder) => folder.id === folderId)) return false;
                  startRename("folder", folderId);
                  return true;
                }
                if (!visibleNodeIds.includes(id)) return false;
                startRename("node", id);
                return true;
              },
            },
          } : {}),
        })
      }
      onContextMenu={(event) => {
        if ((event.target as HTMLElement).closest("input, select, textarea")) return;
        if (filtering) return;
        openMenu(event, [
          {
            id: "dir-new-folder",
            label: t("directory-add-folder"),
            onSelect: () => startFolder(null),
          },
          {
            id: "dir-new-separator",
            label: t("directory-add-separator"),
            onSelect: () => save(addSeparator(layout, newEntryId("sep-"), null)),
          },
          {
            id: "dir-expand-all",
            label: t("directory-expand-all"),
            separated: true,
            onSelect: () =>
              save({
                ...layout,
                entries: layout.entries.map((e) =>
                  e.kind === "folder" ? { ...e, collapsed: false } : e,
                ),
                collapsed: [],
              }),
          },
          {
            id: "dir-collapse-all",
            label: t("directory-collapse-all"),
            onSelect: () => {
              const parents = new Set(contains.map((c) => c.source));
              save({
                ...layout,
                entries: layout.entries.map((e) =>
                  e.kind === "folder" ? { ...e, collapsed: true } : e,
                ),
                collapsed: [...parents],
              });
            },
          },
        ]);
      }}
    >
      <h2>{t("section-directory")}</h2>
      {props.byRelationAllowed && (
        <div className="rg-control-row" role="group" aria-label={t("directory-sort")}>
          <span className="rg-control-label" aria-hidden="true">{t("directory-sort")}</span>
          <div className="rg-directory-sort-controls">
            <Select
              aria-label={t("directory-mode")}
              data-testid="directory-mode"
              value={independent ? "independent" : "relation"}
              onChange={(event) =>
                props.onLayout({ ...props.layout, mode: event.target.value as "independent" | "relation" })
              }
            >
              <option value="relation">{t("directory-mode-relation")}</option>
              <option value="independent">{t("directory-mode-independent")}</option>
            </Select>
            {!independent && (
              <Select
                aria-label={t("directory-relation")}
                data-testid="directory-relation"
                value={relation}
                onChange={(event) =>
                  props.onLayout({ ...props.layout, relation: event.target.value as RelationType })
                }
              >
                {[...new Set<RelationType>([
                  hierarchyRelation(), relation, ...(props.relations.listed ?? RELATION_TYPES),
                ])].map((id) => <option key={id} value={id}>{props.relations.label(id)}</option>)}
              </Select>
            )}
          </div>
        </div>
      )}
      {independent && props.byRelationAllowed && <Hint>{t("directory-independent-note")}</Hint>}
      <div className="rg-control-row" role="group" aria-label={t("directory-filter")}>
        <span className="rg-control-label" aria-hidden="true">{t("directory-filter")}</span>
        <div className="rg-filter-controls" data-testid="node-search-bar">
          <input
            type="search"
            value={keyword}
            placeholder={t("placeholder-search")}
            aria-label={t("placeholder-search")}
            data-testid="node-search"
            style={{ flex: 1, minWidth: 0, border: "none", borderRadius: 0, background: "transparent", outline: "none" }}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Select
            value={typeFilter}
            aria-label={t("directory-filter-type")}
            title={t("directory-filter-type")}
            data-testid="node-type-filter"
            style={{ flex: "0 1 47%" }}
            onChange={(event) => setTypeFilter(event.target.value)}
          >
            <option value="">{`${t("directory-all-types")}（${graph.nodes.length}）`}</option>
            {layersOn && <option value={FILTER_PIERCED}>{`${t("directory-filter-pierced")}（${piercedIds.size}）`}</option>}
            {/* 下拉项里画不了真正的线，用不可选的一行淡色横线隔开穿透和各类型。 */}
            {layersOn && <option disabled aria-hidden="true">────────</option>}
            {[...new Set([...types.listed, ...graph.nodes.map((n) => n.type)])].map(
              (type) => (
                <option key={type} value={type}>
                  {`${types.label(type)}（${graph.nodes.filter((n) => n.type === type).length}）`}
                </option>
              ),
            )}
          </Select>
        </div>
      </div>
      <div className="rg-directory-list-wrap">
        {dragging && (
          <div
            className={`rg-directory-top-drop${isTopDropActive ? " is-active" : ""}`}
            data-testid="directory-drop-root"
            aria-hidden="true"
            onDragOver={(event) => {
              if (!dragged.current) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropTarget(null);
              setTopDropActive(true);
            }}
            onDragLeave={() => setTopDropActive(false)}
            onDrop={(event) => {
              if (!dragged.current) return;
              event.preventDefault();
              event.stopPropagation();
              void drop(null);
            }}
          />
        )}
        <ul className="rg-list rg-directory" data-testid="node-directory">
          {rows.filter(row=>row.kind!=="node"||!visibleIds||visibleIds.includes(row.id)).map((row) => {
            if (row.kind === "separator") {
              return (
                <li
                  key={row.id}
                  data-testid={`directory-separator-${row.id}`}
                  style={{ padding: "4px 6px" }}
                  onContextMenu={(event) =>
                    openMenu(event, [
                      ...moveItems(row.id).map((item) => ({ ...item, separated: false })),
                      {
                        id: "dir-remove-separator",
                        label: t("directory-remove-separator"),
                        danger: true,
                        separated: true,
                        onSelect: () => save(removeEntry(layout, row.id)),
                      },
                    ])
                  }
                >
                  <hr
                    style={{
                      margin: 0,
                      border: "none",
                      borderTop: "1px solid var(--rg-border)",
                    }}
                  />
                </li>
              );
            }
            if (row.kind === "folder") {
              return (
                <li key={row.id} data-testid={`directory-folder-${row.id}`}>
                  {renaming?.kind === "folder" && renaming.id === row.id && renaming.scope === renameScope ? (
                    <ProjectNameInput
                      value={row.name}
                      testId="folder-rename"
                      label={t("directory-folder-name")}
                      restoreItemFocus
                      onDone={(name) => {
                        if (renameScopeRef.current !== renameScope) return;
                        setRenaming(null);
                        if (name !== null)
                          save(renameFolder(layout, row.id, name.trim().slice(0, 60)));
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      data-keyboard-item
                      data-keyboard-id={`folder:${row.id}`}
                      style={{ fontWeight: 600 }}
                      onClick={() => save(toggleFolder(layout, row.id))}
                      onDoubleClick={() => startRename("folder", row.id)}
                      onContextMenu={(event) =>
                        openMenu(event, [
                          {
                            id: "dir-rename-folder",
                            label: t("directory-rename-folder"),
                            onSelect: () => startRename("folder", row.id),
                          },
                          {
                            id: "dir-folder-after",
                            label: t("directory-add-folder"),
                            onSelect: () => startFolder(row.id),
                          },
                          {
                            id: "dir-separator-after",
                            label: t("directory-add-separator"),
                            onSelect: () =>
                              save(addSeparator(layout, newEntryId("sep-"), row.id)),
                          },
                          ...moveItems(row.id),
                          {
                            id: "dir-remove-folder",
                            label: t("directory-remove-folder"),
                            danger: true,
                            separated: true,
                            onSelect: () => save(removeEntry(layout, row.id)),
                          },
                        ])
                      }
                    >
                      <span style={{ width: 12, flex: "none", color: "var(--rg-muted)" }}>
                        <Caret open={!row.collapsed} />
                      </span>
                      <span style={{ flex: "none" }}>▤</span>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                        {row.name || t("directory-new-folder")}
                      </span>
                      <span className="rg-muted" style={{ flex: "none", fontWeight: 400 }}>
                        {row.count}
                      </span>
                    </button>
                  )}
                </li>
              );
            }
            const node = byId.get(row.id);
            if (!node) return null;
            return (
              <li
                key={`${row.folderId ?? ""}${row.id}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  paddingLeft: row.depth * INDENT,
                }}
              >
                <span
                  role={row.hasChildren ? "button" : undefined}
                  aria-expanded={row.hasChildren ? !row.collapsed : undefined}
                  data-testid={row.hasChildren ? `directory-toggle-${row.id}` : undefined}
                  style={{
                    flex: "none",
                    width: 14,
                    textAlign: "center",
                    color: "var(--rg-muted)",
                    cursor: row.hasChildren ? "pointer" : undefined,
                  }}
                  onClick={() => row.hasChildren && save(toggleNode(layout, row.id))}
                >
                  {row.hasChildren ? <Caret open={!row.collapsed} /> : null}
                </span>
                {renaming?.kind === "node" && renaming.id === node.id && renaming.scope === renameScope ? (
                  <ProjectNameInput
                    value={node.title}
                    testId="directory-node-rename"
                    label={t("label-title")}
                    selectAll={false}
                    restoreItemFocus
                    onDone={(title) => {
                      if (renameScopeRef.current !== renameScope) return;
                      setRenaming(null);
                      if (title !== null) {
                        const value = title.replace(/\s+/g, " ").trim();
                        if (value && value !== node.title) props.onRenameNode(node.id, value);
                      }
                    }}
                  />
                ) : <button
                  type="button"
                  data-keyboard-item
                  data-keyboard-id={node.id}
                  className={selectedNodes.includes(node.id) ? "is-active" : ""}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    ...(dropTarget === node.id
                      ? { outline: "2px solid var(--rg-accent)" }
                      : {}),
                  }}
                  draggable={!wholeProject && (props.layersOn || (!filtering && (independent || (relation!=="cites" && !isSourceNodeType(node.type)))))}
                  data-testid={`directory-node-${node.id}`}
                  title={t("directory-drag-hint")}
                  onDragStart={(event) => {
                    const reorder = !filtering && (independent || (relation!=="cites" && !isSourceNodeType(node.type)));
                    dragged.current = reorder ? node.id : null;
                    if (props.layersOn) {
                      const nodeIds = selectedNodes.includes(node.id) ? selectedNodes.filter(id=>byId.has(id)) : [node.id];
                      event.dataTransfer.setData(NODE_LAYER_DRAG, JSON.stringify({projectId:graph.project.id,nodeIds}));
                    }
                    event.dataTransfer.setData("application/x-researchgraph-node", node.id);
                    event.dataTransfer.effectAllowed = "copyMove";
                    setDragging(reorder);
                  }}
                  onDragEnd={() => {
                    dragged.current = null;
                    setDragging(false);
                    setTopDropActive(false);
                    setDropTarget(null);
                  }}
                  onDragOver={(event) => {
                    if (dragged.current && (independent || (relation!=="cites" && !isSourceNodeType(node.type)))) {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      setDropTarget(node.id);
                    }
                  }}
                  onDragLeave={() => setDropTarget(null)}
                  onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    void drop(node.id);
                  }}
                  onClick={() => onOpen(node.id)}
                  onFocus={() => {if (!selectedNodes.includes(node.id)) props.onSelectNodes([node.id]);}}
                  onContextMenu={(event) => openMenu(event, nodeMenu(node, row))}
                >
                  <span className="rg-dot" style={typeColorStyle(types.color(node.type))} />
                  {node.title}
                </button>}
              </li>
            );
          })}
        </ul>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          onClose={() => setMenu(null)}
          focus={menu.focus}
          onRestore={(focus) => {
            if (renameScopeRef.current === renameScope) setMenu({ ...menu, focus });
          }}
        />
      )}
    </div>
  );
}
