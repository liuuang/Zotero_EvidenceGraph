import { DEFAULT_CUSTOM_COLOR, MAX_CUSTOM_TYPES, newCustomTypeId } from "../domain/nodeTypes";
import { DEFAULT_RELATION_COLOR, MAX_CUSTOM_RELATIONS } from "../domain/relationTypes";
import { nextNumberedName } from "../domain/order";
import type { CustomRelationType } from "../domain/vocabulary";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SettingOption } from "./SettingOption";
import { DEFAULT_SETTINGS, FIXED_RELATIONS, moveInOrder } from "../domain/settings";
import { ContextMenu } from "./ContextMenu";
import { Select } from "./Select";
import { useSortable } from "./useSortable";
import { Caret, Swatch } from "./common";
import { featureOn } from "../domain/features";
import { listedRelations, removedRelations } from "../domain/relationTypes";
import { rootNodeType, specialNodeTypes } from "../domain/nodeTypes";
import {
  RELATION_TYPES,
  SOURCE_NODE_TYPES,
  isBuiltinNodeType,
  isBuiltinRelationType,
  type NodeType,
  type RelationType,
} from "../domain/vocabulary";
import { useSettings, useNodeTypes, useRelations, Hint } from "./settings";
import { call } from "./api";
import { t } from "./l10n";

/** 节点、关系和回收箱共用同一个可折叠分组标题。 */
function CatalogHeading(props: {
  open: boolean;
  label: string;
  testId: string;
  onToggle: () => void;
}): ReactNode {
  return (
    <h3 style={{ margin: "10px 0 4px" }}>
      <button
        type="button"
        className="rg-settings-row"
        aria-expanded={props.open}
        data-testid={props.testId}
        onClick={props.onToggle}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          width: "100%",
          padding: "4px 8px",
          textAlign: "left",
          font: "inherit",
          fontWeight: "inherit",
          lineHeight: 1.4,
          color: "inherit",
          border: "none",
        }}
      >
        <Caret open={props.open} />
        <span>{props.label}</span>
      </button>
    </h3>
  );
}

/**
 * 设置目录的左右两栏外壳。节点、关系、插件、外观和高级页共用同样的宽度判断，
 * 窗口变窄时自动收成一列。
 */
export function SettingsCatalogLayout(props: {
  testId: string;
  sidebar: ReactNode;
  children: ReactNode;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setNarrow((entry?.contentRect.width ?? 640) < 640),
    );
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      style={{
        display: "grid",
        gridTemplateColumns: narrow ? "minmax(0,1fr)" : "220px minmax(0,1fr)",
        gap: 16,
        height: narrow ? undefined : "100%",
        minHeight: 0,
      }}
      data-testid={props.testId}
    >
      <aside
        style={{
          borderRight: narrow ? undefined : "1px solid var(--rg-border)",
          borderBottom: narrow ? "1px solid var(--rg-border)" : undefined,
          paddingRight: narrow ? undefined : 10,
          paddingBottom: narrow ? 10 : undefined,
          overflowY: narrow ? undefined : "auto",
        }}
      >
        {props.sidebar}
      </aside>
      <div
        style={{ minWidth: 0, overflowY: narrow ? undefined : "auto", paddingRight: 4 }}
      >
        {props.children}
      </div>
    </div>
  );
}

/**
 * 按“分组 -> 详情”展示设置，外观和高级页用它，避免把所有选项排成一列长表单。
 * 分组不可拖动、不能删除，和类型目录只共享视觉与响应式行为。
 */
export function SettingsGroupCatalog<T extends string>(props: {
  testId: string;
  heading: string;
  selected: T;
  onSelect: (id: T) => void;
  groups: readonly { id: T; label: string; content: ReactNode }[];
}): ReactNode {
  const selected = props.groups.find((group) => group.id === props.selected) ?? props.groups[0];
  const [open, setOpen] = useState(true);
  return (
    <SettingsCatalogLayout
      testId={props.testId}
      sidebar={
        <section>
          <CatalogHeading
            open={open}
            label={props.heading}
            testId={`settings-toggle-group-${props.testId}`}
            onToggle={() => setOpen((value) => !value)}
          />
          {open &&
            props.groups.map((group) => (
              <button
                key={group.id}
                type="button"
                className={`rg-settings-row${selected?.id === group.id ? " is-selected" : ""}`}
                data-testid={`settings-select-group-${group.id}`}
                aria-pressed={selected?.id === group.id}
                onClick={() => props.onSelect(group.id)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  width: "100%",
                  padding: 8,
                  textAlign: "left",
                }}
              >
                <Swatch
                  color={
                    selected?.id === group.id
                      ? "var(--rg-accent)"
                      : "var(--rg-muted)"
                  }
                />
                <span style={{ flex: 1 }}>{group.label}</span>
              </button>
            ))}
        </section>
      }
    >
      {selected && (
        <div>
          <h3>{selected.label}</h3>
          {selected.content}
        </div>
      )}
    </SettingsCatalogLayout>
  );
}

/** 有专门行为的关系：包含管层级，引用连文献，支持、反驳、条件让文献和证据沿连线传递。 */
const SPECIAL_RELATIONS: readonly string[] = ["contains", "cites", "supports", "contradicts", "qualifies"];

export function SettingsCatalog(props: {
  kind: "nodes" | "relations";
  selected?: string;
  onSelect: (id: string) => void;
  render: (id: string) => ReactNode;
  actions?: ReactNode;
}): ReactNode {
  const { settings, update } = useSettings();
  const types = useNodeTypes();
  const relations = useRelations();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [trashOpen, setTrashOpen] = useState(false);
  const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>({});
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    void call("countNodesByType")
      .then(setCounts)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setNarrow((entry?.contentRect.width ?? 640) < 640),
    );
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const nodes = props.kind === "nodes";
  // “根节点与层级”插件关闭时没有根节点分组。
  const root = featureOn(settings, "root") ? rootNodeType(settings) : null;
  const special = specialNodeTypes(settings);
  const rootItems = root ? types.listed.filter((x) => x === root) : [];
  const ordinaryItems = types.listed.filter(
    (x) => x !== root && !special.includes(x),
  );
  const specialItems = types.listed.filter(
    (x) => x !== root && special.includes(x),
  );
  const groups = nodes
    ? [
        ...(root ? [{ id: "root", items: rootItems }] : []),
        { id: "ordinary", items: ordinaryItems },
        { id: "special", items: specialItems },
      ]
    : [
        {
          id: "ordinary",
          items: (listedRelations(settings) as string[]).filter((x) => !SPECIAL_RELATIONS.includes(x)),
        },
        {
          id: "special",
          items: (listedRelations(settings) as string[]).filter((x) => SPECIAL_RELATIONS.includes(x)),
        },
      ];
  const items = groups.flatMap((x) => x.items);
  const selected =
    props.selected && items.includes(props.selected as never) ? props.selected : items[0];
  const label = (id: string) =>
    nodes ? types.label(id) : relations.label(id as RelationType);
  const color = (id: string) =>
    nodes ? types.color(id) : relations.color(id as RelationType);
  const modified = (id:string):boolean => {
    if(nodes){
      if(settings.nodeTypes.custom.some(item=>item.id===id))return true;
      if(!isBuiltinNodeType(id))return false;
      return Boolean(
        (settings.nodeTypes.labels[id] && settings.nodeTypes.labels[id]!==t(`node-type-${id}`)) ||
        (settings.nodeTypes.descriptions[id] && settings.nodeTypes.descriptions[id]!==t(`type-desc-${id}`)) ||
        settings.colors.nodeTypes[id]!==DEFAULT_SETTINGS.colors.nodeTypes[id] ||
        settings.nodeTypes.hidden.includes(id) ||
        (!SOURCE_NODE_TYPES.includes(id as never) && special.includes(id)!==DEFAULT_SETTINGS.nodeTypes.special.includes(id))
      );
    }
    if(settings.relations.custom.some(item=>item.id===id))return true;
    if(!isBuiltinRelationType(id))return false;
    return Boolean(settings.relations.labels[id] || settings.relations.descriptions[id] || settings.colors.relations[id]!==DEFAULT_SETTINGS.colors.relations[id]);
  };
  // 只有内置默认类型会进入“已删除”恢复区；自定义类型删除后直接移除定义。
  const removed = nodes ? settings.nodeTypes.removed : removedRelations(settings);
  const restore = (id: string) => {
    if (!nodes) {
      update({
        ...settings,
        relations: {
          ...settings.relations,
          removed: settings.relations.removed.filter((x) => x !== id),
        },
      });
      return;
    }
    update({
      ...settings,
      nodeTypes: {
        ...settings.nodeTypes,
        removed: settings.nodeTypes.removed.filter((x) => x !== id),
      },
    });
  };
  // 右键删除：默认类型/关系进入可恢复区；自定义类型/关系直接移除定义。
  // 文献、证据、“引用”和插件带来的不能删。
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    id?: string;
    removed?: boolean;
  } | null>(null);

  /** 拖动排序：存下整份顺序，新建菜单、目录筛选、连线选项都按它排。 */
  const reorder = (moving: string, target: string, after: boolean) => {
    const all = nodes ? types.listed : relations.listed;
    const next = moveInOrder(all as string[], moving, target, after);
    update({
      ...settings,
      order: { ...settings.order, [nodes ? "nodeTypes" : "relations"]: next },
    });
  };
  const canCreate = nodes
    ? settings.nodeTypes.custom.length < MAX_CUSTOM_TYPES
    : settings.relations.custom.length < MAX_CUSTOM_RELATIONS;
  const create = () => {
    if (!canCreate) return;
    const existing = nodes ? settings.nodeTypes.custom : settings.relations.custom;
    const id = newCustomTypeId([
      ...settings.nodeTypes.custom.map(x => x.id),
      ...settings.relations.custom.map(x => x.id),
      ...settings.plugins.flatMap(p => [...p.nodeTypes, ...p.relations].map(x => x.id)),
    ]);
    const definition = {
      id,
      label: nextNumberedName(existing.map(x => x.label), count => t(nodes ? "settings-types-new-name" : "settings-relation-new-name", { count })),
      color: nodes ? DEFAULT_CUSTOM_COLOR : DEFAULT_RELATION_COLOR,
      description: "",
    };
    update(nodes
      ? { ...settings, nodeTypes: { ...settings.nodeTypes, custom: [...settings.nodeTypes.custom, definition] } }
      : { ...settings, relations: { ...settings.relations, custom: [...settings.relations.custom, { ...definition, id: id as CustomRelationType }] } });
    props.onSelect(id);
  };
  const deletable = (id: string) =>
    nodes
      ? !SOURCE_NODE_TYPES.includes(id as never) &&
        (isBuiltinNodeType(id) || settings.nodeTypes.custom.some((x) => x.id === id))
      : !FIXED_RELATIONS.includes(id as RelationType) &&
        (RELATION_TYPES.includes(id as never) || settings.relations.custom.some((x) => x.id === id));
  const remove = (id: string) => {
    if (!deletable(id)) return;
    if (!nodes) {
      if (isBuiltinRelationType(id)) {
        update({
          ...settings,
          hierarchyRelation:
            settings.hierarchyRelation === id
              ? DEFAULT_SETTINGS.hierarchyRelation
              : settings.hierarchyRelation,
          relations: {
            ...settings.relations,
            removed: [...settings.relations.removed, id],
          },
        });
        return;
      }
      update({
        ...settings,
        hierarchyRelation:
          settings.hierarchyRelation === id
            ? DEFAULT_SETTINGS.hierarchyRelation
            : settings.hierarchyRelation,
        relations: {
          ...settings.relations,
          custom: settings.relations.custom.filter((item) => item.id !== id),
        },
        order: {
          ...settings.order,
          relations: settings.order.relations.filter((item) => item !== id),
        },
      });
      return;
    }
    update({
      ...settings,
      nodeTypes: isBuiltinNodeType(id)
        ? {
            ...settings.nodeTypes,
            removed: [...settings.nodeTypes.removed, id],
            hidden: settings.nodeTypes.hidden.filter((x) => x !== id),
          }
        : {
            ...settings.nodeTypes,
            custom: settings.nodeTypes.custom.filter((item) => item.id !== id),
          },
      rootType: settings.rootType === id ? DEFAULT_SETTINGS.rootType : settings.rootType,
      order: {
        ...settings.order,
        nodeTypes: settings.order.nodeTypes.filter((item) => item !== id),
      },
    });
  };
  // 节点分组之间不能互相拖动：根节点、普通和特殊各用一份独立的拖动清单，
  // 这样特殊节点只能在本组内排序，不会越过标题进入普通组。
  const rootSortable = useSortable(rootItems, reorder);
  const ordinarySortable = useSortable(ordinaryItems, reorder);
  const specialSortable = useSortable(specialItems, reorder);
  const relationSortable = useSortable(groups[0]?.items ?? [], reorder);
  const sortableFor = (group: string) =>
    nodes
      ? group === "root"
        ? rootSortable
        : group === "ordinary"
          ? ordinarySortable
          : specialSortable
      : relationSortable;
  const source = nodes && SOURCE_NODE_TYPES.includes(selected as never);
  const setGroup = (value: boolean) => {
    update({
      ...settings,
      nodeTypes: {
        ...settings.nodeTypes,
        special: isBuiltinNodeType(selected)
          ? value
            ? [...settings.nodeTypes.special.filter((x) => x !== selected), selected]
            : settings.nodeTypes.special.filter((x) => x !== selected)
          : settings.nodeTypes.special,
        custom: settings.nodeTypes.custom.map((x) =>
          x.id === selected ? { ...x, special: value || undefined } : x,
        ),
      },
    });
  };
  return (
    <div
      ref={ref}
      style={{
        display: "grid",
        gridTemplateColumns: narrow ? "minmax(0,1fr)" : "220px minmax(0,1fr)",
        gap: 16,
        height: narrow ? undefined : "100%",
        minHeight: 0,
      }}
      data-testid={`settings-catalog-${props.kind}`}
    >
      <aside
        onContextMenu={event => {
          event.preventDefault();
          setMenu(current => current?.x === event.clientX && current?.y === event.clientY ? current : { x: event.clientX, y: event.clientY });
        }}
        style={{
          borderRight: narrow ? undefined : "1px solid var(--rg-border)",
          paddingRight: 10,
          overflowY: narrow ? undefined : "auto",
        }}
      >
        {groups.map((group) => (
          <section
            key={group.id}
            data-testid={`${nodes ? "types" : "relations"}-group-${group.id}`}
            style={{ marginBottom: 6 }}
          >
            <CatalogHeading
              open={!closedGroups[group.id]}
              label={t(`settings-catalog-${group.id}`)}
              testId={`settings-toggle-group-${group.id}`}
              onToggle={() =>
                setClosedGroups((current) => ({
                  ...current,
                  [group.id]: !current[group.id],
                }))
              }
            />
            {!closedGroups[group.id] && group.items.map((id) => {
              const sortable = sortableFor(group.id);
              return (
                <button
                  key={id}
                  type="button"
                  className={`rg-settings-row rg-catalog-row${selected === id || sortable.dragging === id ? " is-selected" : ""}`}
                  data-testid={`settings-select-${id}`}
                  aria-pressed={selected === id}
                  onClick={() => props.onSelect(id)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    props.onSelect(id);
                    setMenu({ x: event.clientX, y: event.clientY, id });
                  }}
                  // 按住拖动排序：跟着鼠标走，其他项实时让位。
                  {...sortable.bind(id)}
                  style={{
                    cursor: sortable.dragging ? "grabbing" : "grab",
                    touchAction: "none",
                    color:
                      nodes && settings.nodeTypes.hidden.includes(id as never)
                        ? "var(--rg-muted)"
                        : undefined,
                    ...sortable.style(id),
                  }}
                >
                  <Swatch color={color(id)} />
                  <span style={{ flex: 1 }}>{label(id)}</span>
                  {settings.dev.showModifiedMarks && modified(id) && (
                    <span
                      data-testid={`catalog-modified-${id}`}
                      title={t("settings-option-modified")}
                      aria-label={t("settings-option-modified")}
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: "50%",
                        background: "var(--rg-accent)",
                        flex: "none",
                      }}
                    />
                  )}
                  {nodes ? (
                    <small>
                      {id === root ? t("settings-catalog-root") + " · " : ""}
                      {counts[id] ?? 0}
                    </small>
                  ) : id === settings.hierarchyRelation ? (
                    <small>{t("settings-catalog-hierarchy")}</small>
                  ) : id === "cites" ? (
                    <small>{t("settings-catalog-paper-link")}</small>
                  ) : null}
                </button>
              );
            })}
          </section>
        ))}
        {removed.length > 0 && (
          <section data-testid="settings-catalog-removed" style={{ marginBottom: 6 }}>
            <CatalogHeading
              open={trashOpen}
              label={t("settings-catalog-trash")}
              testId="settings-toggle-trash"
              onToggle={() => setTrashOpen((open) => !open)}
            />
            {trashOpen &&
              removed.map((id) => (
                <div
                  key={id}
                  className="rg-settings-row"
                  data-testid={`catalog-trash-${id}`}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setMenu({ x: event.clientX, y: event.clientY, id, removed: true });
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    width: "100%",
                    padding: 8,
                    textAlign: "left",
                    borderColor: "transparent",
                    cursor: "context-menu",
                  }}
                >
                  <Swatch color={color(id)} />
                  <span style={{ flex: 1 }}>{label(id)}</span>
                </div>
              ))}
          </section>
        )}
        {props.actions && <div data-testid={`settings-catalog-actions-${props.kind}`} style={{marginTop:12,paddingTop:12,borderTop:"1px solid var(--rg-border)"}}>
          {props.actions}
        </div>}
        {menu && (
          <ContextMenu
            x={menu.x}
            y={menu.y}
            onClose={() => setMenu(null)}
            items={
              menu.removed
                ? [
                    {
                      id: "catalog-restore",
                      label: t("settings-types-restore-action"),
                      onSelect: () => {
                        if (menu.id) restore(menu.id);
                      },
                    },
                  ]
                : [
                    {
                      id: "catalog-create",
                      label: t(nodes ? "settings-node-create" : "settings-relation-add"),
                      disabled: !canCreate,
                      onSelect: create,
                    },
                    {
                      id: "catalog-delete",
                      label: t("settings-types-delete"),
                      danger: true,
                      disabled: !menu.id || !deletable(menu.id),
                      onSelect: () => {
                        if (menu.id) remove(menu.id);
                      },
                    },
                  ]
            }
          />
        )}
      </aside>
      <div
        style={{ minWidth: 0, overflowY: narrow ? undefined : "auto", paddingRight: 4 }}
      >
        {selected && (
          <>
            <h3>{label(selected)}</h3>
            {nodes && (
              <>
                <SettingOption
                  id="settings-node-group"
                  value={special.includes(selected as NodeType)}
                  defaultValue={
                    source ||
                    DEFAULT_SETTINGS.nodeTypes.special.includes(selected as never)
                  }
                  onReset={() =>
                    setGroup(
                      source ||
                        DEFAULT_SETTINGS.nodeTypes.special.includes(selected as never),
                    )
                  }
                >
                  {" "}
                  <label className="rg-field">
                    <span>{t("settings-catalog-group")}</span>
                    <Select
                      data-testid="settings-node-group"
                      disabled={source}
                      value={
                        special.includes(selected as NodeType) ? "special" : "ordinary"
                      }
                      onChange={(event) => setGroup(event.target.value === "special")}
                    >
                      <option value="ordinary">{t("settings-types-ordinary")}</option>
                      <option value="special">{t("settings-types-special")}</option>
                    </Select>
                  </label>
                </SettingOption>{" "}
                {source && <Hint>{t("settings-catalog-fixed-group")}</Hint>}
              </>
            )}
            {props.render(selected)}
          </>
        )}
      </div>
    </div>
  );
}
