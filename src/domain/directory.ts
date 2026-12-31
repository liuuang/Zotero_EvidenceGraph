import { isRelationType, type RelationType } from "./vocabulary";
import { ValidationError } from "./model";
/**
 * 左侧图谱目录：按“包含”关系排成树，再加上用户自己的文件夹和分隔线。
 * 文件夹和分隔线只是整理目录用的，不是图谱的一部分：不进操作历史、不导出，存在本机偏好里。
 */

export type DirectoryEntry =
  | { kind: "node"; id: string }
  | { kind: "folder"; id: string; name: string; collapsed: boolean; members: string[] }
  | { kind: "separator"; id: string };

export interface DirectoryLayout {
  /** 顶层的顺序。没出现在这里的顶层节点按原来的顺序排在最后。 */
  entries: DirectoryEntry[];
  mode?: "relation" | "independent";
  relation?: RelationType;
  parents?: Record<string,string>;
  /** 收起的节点（它的子节点不显示）。 */
  collapsed: string[];
}

export const EMPTY_DIRECTORY: DirectoryLayout = { entries: [], collapsed: [] };

export type DirectoryRow =
  | { kind: "node"; id: string; depth: number; hasChildren: boolean; collapsed: boolean; folderId: string | null }
  | { kind: "folder"; id: string; depth: 0; name: string; collapsed: boolean; count: number }
  | { kind: "separator"; id: string; depth: 0 };

interface TreeNode {
  id: string;
}
interface ContainsLink {
  source: string;
  target: string;
}

/**
 * 每个节点挂在第一条指向它的“包含”下面；成环时后来的那条不算，保证是一棵树。
 * 放进文件夹的节点从原来的上级下面拿出来，显示在文件夹里。
 */
function hierarchy(nodes: readonly TreeNode[], contains: readonly ContainsLink[], foldered: Set<string>) {
  const known = new Set(nodes.map((n) => n.id));
  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();
  const ancestorOf = (candidate: string, id: string): boolean => {
    for (let at: string | undefined = candidate; at; at = parent.get(at)) if (at === id) return true;
    return false;
  };
  for (const { source, target } of contains) {
    if (!known.has(source) || !known.has(target) || source === target) continue;
    if (parent.has(target) || foldered.has(target)) continue;
    if (ancestorOf(source, target)) continue;
    parent.set(target, source);
    (children.get(source) ?? children.set(source, []).get(source)!).push(target);
  }
  // 子节点按节点原来的顺序排。
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  for (const list of children.values()) list.sort((a, b) => order.get(a)! - order.get(b)!);
  const roots = nodes.map((n) => n.id).filter((id) => !parent.has(id));
  return { children, roots };
}

/** 去掉已经不存在的节点，补上新出现的顶层节点，得到完整的顶层顺序。 */
export function normalizeDirectory(
  layout: DirectoryLayout,
  nodes: readonly TreeNode[],
  contains: readonly ContainsLink[],
): DirectoryLayout {
  const known = new Set(nodes.map((n) => n.id));
  const entries: DirectoryEntry[] = [];
  const placed = new Set<string>();
  for (const entry of layout.entries) {
    if (entry.kind === "separator") entries.push(entry);
    else if (entry.kind === "folder") {
      const members = entry.members.filter((id) => known.has(id) && !placed.has(id));
      members.forEach((id) => placed.add(id));
      entries.push({ ...entry, members });
    }
  }
  const foldered = new Set(placed);
  const { roots } = hierarchy(nodes, contains, foldered);
  const rootSet = new Set(roots);
  // 已记录顺序的顶层节点按记录排，其余接在后面。
  const ordered: DirectoryEntry[] = [];
  for (const entry of layout.entries) {
    if (entry.kind === "node") {
      if (rootSet.has(entry.id) && !placed.has(entry.id)) {
        ordered.push(entry);
        placed.add(entry.id);
      }
    } else {
      ordered.push(entries.find((e) => e.id === entry.id)!);
    }
  }
  for (const id of roots) {
    if (!placed.has(id)) {
      ordered.push({ kind: "node", id });
      placed.add(id);
    }
  }
  return { ...layout, entries: ordered, collapsed: layout.collapsed.filter((id) => known.has(id)) };
}

/** 目录要显示的行（不筛选时）。 */
export function directoryRows(
  layout: DirectoryLayout,
  nodes: readonly TreeNode[],
  contains: readonly ContainsLink[],
): DirectoryRow[] {
  const full = normalizeDirectory(layout, nodes, contains);
  const foldered = new Set(full.entries.flatMap((e) => (e.kind === "folder" ? e.members : [])));
  const { children } = hierarchy(nodes, contains, foldered);
  const collapsed = new Set(full.collapsed);
  const rows: DirectoryRow[] = [];
  const visit = (id: string, depth: number, folderId: string | null) => {
    const kids = children.get(id) ?? [];
    const closed = collapsed.has(id);
    rows.push({ kind: "node", id, depth, hasChildren: kids.length > 0, collapsed: closed, folderId });
    if (!closed) for (const kid of kids) visit(kid, depth + 1, null);
  };
  for (const entry of full.entries) {
    if (entry.kind === "separator") rows.push({ kind: "separator", id: entry.id, depth: 0 });
    else if (entry.kind === "folder") {
      rows.push({
        kind: "folder",
        id: entry.id,
        depth: 0,
        name: entry.name,
        collapsed: entry.collapsed,
        count: entry.members.length,
      });
      if (!entry.collapsed) for (const id of entry.members) visit(id, 1, entry.id);
    } else visit(entry.id, 0, null);
  }
  return rows;
}

/* ---------- 整理操作：都返回新的布局，调用方负责保存 ---------- */

const indexOfEntry = (layout: DirectoryLayout, id: string) =>
  layout.entries.findIndex((e) => e.id === id || (e.kind === "folder" && e.members.includes(id)));

/** 在某一项后面插入（找不到就放最后）。 */
function insertAfter(layout: DirectoryLayout, afterId: string | null, entry: DirectoryEntry): DirectoryLayout {
  const index = afterId ? indexOfEntry(layout, afterId) : -1;
  const entries = [...layout.entries];
  entries.splice(index < 0 ? entries.length : index + 1, 0, entry);
  return { ...layout, entries };
}

export const addFolder = (layout: DirectoryLayout, id: string, name: string, afterId: string | null) =>
  insertAfter(layout, afterId, { kind: "folder", id, name, collapsed: false, members: [] });

export const addSeparator = (layout: DirectoryLayout, id: string, afterId: string | null) =>
  insertAfter(layout, afterId, { kind: "separator", id });

export const renameFolder = (layout: DirectoryLayout, folderId: string, name: string): DirectoryLayout => ({
  ...layout,
  entries: layout.entries.map((e) => (e.kind === "folder" && e.id === folderId ? { ...e, name } : e)),
});

export const toggleFolder = (layout: DirectoryLayout, folderId: string): DirectoryLayout => ({
  ...layout,
  entries: layout.entries.map((e) =>
    e.kind === "folder" && e.id === folderId ? { ...e, collapsed: !e.collapsed } : e,
  ),
});

export const toggleNode = (layout: DirectoryLayout, nodeId: string): DirectoryLayout => ({
  ...layout,
  collapsed: layout.collapsed.includes(nodeId)
    ? layout.collapsed.filter((id) => id !== nodeId)
    : [...layout.collapsed, nodeId],
});

/** 删除文件夹或分隔线。文件夹里的节点回到它原来的位置。 */
export function removeEntry(layout: DirectoryLayout, id: string): DirectoryLayout {
  const entries: DirectoryEntry[] = [];
  for (const entry of layout.entries) {
    if (entry.id !== id) entries.push(entry);
    else if (entry.kind === "folder") entries.push(...entry.members.map((m) => ({ kind: "node" as const, id: m })));
  }
  return { ...layout, entries };
}

/** 把节点放进文件夹（folderId 为 null 时移出文件夹，放回顶层原来文件夹的位置）。 */
export function moveToFolder(layout: DirectoryLayout, nodeId: string, folderId: string | null): DirectoryLayout {
  const from = layout.entries.find((e) => e.kind === "folder" && e.members.includes(nodeId));
  let entries = layout.entries
    .filter((e) => !(e.kind === "node" && e.id === nodeId))
    .map((e) => (e.kind === "folder" ? { ...e, members: e.members.filter((m) => m !== nodeId) } : e));
  if (folderId) {
    entries = entries.map((e) =>
      e.kind === "folder" && e.id === folderId ? { ...e, members: [...e.members, nodeId] } : e,
    );
  } else {
    const at = from ? entries.findIndex((e) => e.id === from.id) + 1 : entries.length;
    entries.splice(at, 0, { kind: "node", id: nodeId });
  }
  return { ...layout, entries };
}

/** 顶层一项（或文件夹里的一个节点）上移、下移一位。 */
export function moveEntry(layout: DirectoryLayout, id: string, delta: -1 | 1): DirectoryLayout {
  const folder = layout.entries.find((e) => e.kind === "folder" && e.members.includes(id));
  if (folder && folder.kind === "folder") {
    const members = [...folder.members];
    const i = members.indexOf(id);
    const j = i + delta;
    if (j < 0 || j >= members.length) return layout;
    [members[i], members[j]] = [members[j]!, members[i]!];
    return {
      ...layout,
      entries: layout.entries.map((e) => (e.id === folder.id ? { ...folder, members } : e)),
    };
  }
  const entries = [...layout.entries];
  const i = entries.findIndex((e) => e.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= entries.length) return layout;
  [entries[i], entries[j]] = [entries[j]!, entries[i]!];
  return { ...layout, entries };
}

/** 读偏好里保存的目录布局；格式不对的项丢掉，不让坏数据挡住目录。 */
export function parseDirectory(value: unknown): DirectoryLayout {
  if (typeof value !== "object" || value === null) return EMPTY_DIRECTORY;
  const raw = value as { entries?: unknown; collapsed?: unknown; mode?:unknown; relation?:unknown; parents?:unknown };
  const entries: DirectoryEntry[] = [];
  for (const e of Array.isArray(raw.entries) ? raw.entries : []) {
    if (typeof e !== "object" || e === null || typeof (e as { id?: unknown }).id !== "string") continue;
    const entry = e as Record<string, unknown> & { id: string };
    if (entry.kind === "node" || entry.kind === "separator") entries.push({ kind: entry.kind, id: entry.id });
    else if (entry.kind === "folder") {
      entries.push({
        kind: "folder",
        id: entry.id,
        name: typeof entry.name === "string" ? entry.name.slice(0, 60) : "",
        collapsed: entry.collapsed === true,
        members: Array.isArray(entry.members) ? entry.members.filter((m): m is string => typeof m === "string") : [],
      });
    }
  }
  const collapsed = Array.isArray(raw.collapsed)
    ? raw.collapsed.filter((c): c is string => typeof c === "string")
    : [];
  return { entries, collapsed,
    ...(raw.mode === "independent" || raw.mode === "relation" ? {mode:raw.mode} : {}),
    ...(isRelationType(raw.relation) ? {relation:raw.relation} : {}),
    ...(raw.parents && typeof raw.parents === "object" ? {parents:Object.fromEntries(Object.entries(raw.parents).filter(([id,parent])=>typeof parent==="string"&&parent!==id)) as Record<string,string>} : {}),
  };
}

/**
 * 手动层级的初始父子：还没手动排过（没有 parents）时，用现有的“包含”连线生成，
 * 每个节点取第一条指向它的“包含”，成环的跳过。这样切到手动层级时原来的结构不会乱。
 */
export function seedParents(
  edges: readonly { sourceId: string; targetId: string; type: string }[],
  relation = "contains",
): Record<string, string> {
  const parents: Record<string, string> = {};
  for (const edge of edges) {
    if (edge.type !== relation || edge.sourceId === edge.targetId || parents[edge.targetId]) continue;
    let cyclic = false;
    for (let at: string | undefined = edge.sourceId; at; at = parents[at]) {
      if (at === edge.targetId) {
        cyclic = true;
        break;
      }
    }
    if (!cyclic) parents[edge.targetId] = edge.sourceId;
  }
  return parents;
}

/**
 * 实际生效的目录：“层级”插件没开时一律手动层级（和连线无关）；
 * 手动层级还没排过时用“包含”生成初始父子。
 */
export function effectiveDirectory(
  layout: DirectoryLayout,
  edges: readonly { sourceId: string; targetId: string; type: string }[],
  byRelationAllowed: boolean,
): DirectoryLayout {
  const mode = byRelationAllowed ? (layout.mode ?? "relation") : "independent";
  if (mode !== "independent") return { ...layout, mode };
  return { ...layout, mode, parents: layout.parents ?? seedParents(edges) };
}

/** Independent hierarchy is a local directory preference, never a graph edge. */
export function reparentDirectory(layout:DirectoryLayout,nodeId:string,parentId:string|null):DirectoryLayout {
  const parents={...layout.parents};
  const seen=new Set([nodeId]);
  for(let at=parentId;at;at=parents[at]??null){
    if(seen.has(at))throw new ValidationError("error-hierarchy-cycle");
    seen.add(at);
  }
  if(parentId)parents[nodeId]=parentId;else delete parents[nodeId];
  return {...moveToFolder(layout,nodeId,null),parents,collapsed:layout.collapsed.filter(id=>id!==parentId)};
}
