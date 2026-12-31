import type { WorkbenchSettings } from "./settings";
import { FEATURES, featureOn, type FeatureId } from "./features";
import {
  CUSTOM_TYPE_PATTERN,
  type CustomNodeType,
  type CustomRelationType,
} from "./vocabulary";

/**
 * 插件：把一组功能打包，可以单独启用或关闭。
 *
 * - 内置插件（文献、证据、图层）随程序提供，有代码支撑；可以关闭，不能删除。
 * - 外部插件是一个 JSON 清单文件，别人写好发给你，导入即安装；它只能带来节点类型和关系，
 *   **不含也不执行任何代码**，所以导入是安全的。可以关闭，也可以删除。
 *
 * 关闭插件只是收起它的入口，已有数据保留；重新启用即恢复。
 * 启用状态和功能开关存在同一个地方（settings.disabledSpecialTypes），按插件 ID 记。
 */

export const PLUGIN_FILE_FORMAT = "researchgraph-plugin";
export const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9-]{2,31}$/;
export const MAX_PLUGINS = 30;
export const MAX_PLUGIN_ITEMS = 30;
const TEXT_LIMIT = 30;
const DESCRIPTION_LIMIT = 200;
const FALLBACK_COLOR = "#6b7a8f";

export interface PluginNodeTypeDef {
  id: CustomNodeType;
  label: string;
  color: string;
  description: string;
  special?: boolean;
}

export interface PluginRelationDef {
  id: CustomRelationType;
  label: string;
  color: string;
  description: string;
}

/** 外部插件的清单。 */
export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  nodeTypes: PluginNodeTypeDef[];
  relations: PluginRelationDef[];
}

/** 插件列表里的一行，内置和外部统一成这个样子给界面用。 */
export interface PluginInfo {
  id: string;
  builtin: boolean;
  /** 内置插件不能删除。 */
  removable: boolean;
  on: boolean;
  /** 外部插件的清单；内置插件没有，名称和说明来自语言文件。 */
  manifest?: PluginManifest;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const clean = (value: unknown, limit: number): string =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, limit)
    : "";
const color = (value: unknown) =>
  typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)
    ? value.toLowerCase()
    : FALLBACK_COLOR;

const BUILTIN_IDS: readonly string[] = [...FEATURES.map((f) => f.id),"evidence"];
export const isBuiltinPlugin = (id: string): id is FeatureId => BUILTIN_IDS.includes(id);

/** 逐项清理一份清单；不合格的类型和关系直接丢掉，ID 或名称不合格则整份无效。 */
export function sanitizeManifest(input: unknown): PluginManifest | null {
  if (!isPlainObject(input)) return null;
  const id = typeof input.id === "string" ? input.id : "";
  const name = clean(input.name, TEXT_LIMIT);
  if (!PLUGIN_ID_PATTERN.test(id) || isBuiltinPlugin(id) || !name) return null;
  const seen = new Set<string>();
  const items = <T>(list: unknown, make: (e: Record<string, unknown>, id: string) => T): T[] => {
    const out: T[] = [];
    for (const e of Array.isArray(list) ? list : []) {
      if (out.length >= MAX_PLUGIN_ITEMS || !isPlainObject(e)) continue;
      const itemId = e.id;
      if (typeof itemId !== "string" || !CUSTOM_TYPE_PATTERN.test(itemId) || seen.has(itemId)) continue;
      if (!clean(e.label, TEXT_LIMIT)) continue;
      seen.add(itemId);
      out.push(make(e, itemId));
    }
    return out;
  };
  return {
    id,
    name,
    version: clean(input.version, 20),
    author: clean(input.author, 60),
    description: clean(input.description, DESCRIPTION_LIMIT),
    nodeTypes: items(input.nodeTypes, (e, itemId) => ({
      id: itemId as CustomNodeType,
      label: clean(e.label, TEXT_LIMIT),
      color: color(e.color),
      description: clean(e.description, DESCRIPTION_LIMIT),
      ...(e.special === true ? { special: true } : {}),
    })),
    relations: items(input.relations, (e, itemId) => ({
      id: itemId as CustomRelationType,
      label: clean(e.label, TEXT_LIMIT),
      color: color(e.color),
      description: clean(e.description, DESCRIPTION_LIMIT),
    })),
  };
}

export function sanitizePlugins(stored: unknown): PluginManifest[] {
  const out: PluginManifest[] = [];
  for (const entry of Array.isArray(stored) ? stored : []) {
    if (out.length >= MAX_PLUGINS) break;
    const manifest = sanitizeManifest(entry);
    if (manifest && !out.some((p) => p.id === manifest.id)) out.push(manifest);
  }
  return out;
}

export type PluginParseResult =
  | { ok: true; manifest: PluginManifest }
  | { ok: false; error: "syntax" | "format" | "invalid" };

/** 读插件文件：{ format: "researchgraph-plugin", plugin: {...} }，也接受直接就是清单的写法。 */
export function parsePluginFile(text: string): PluginParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "syntax" };
  }
  if (!isPlainObject(data)) return { ok: false, error: "format" };
  const body = data.format === PLUGIN_FILE_FORMAT ? data.plugin : data;
  if (data.format !== undefined && data.format !== PLUGIN_FILE_FORMAT)
    return { ok: false, error: "format" };
  const manifest = sanitizeManifest(body);
  return manifest ? { ok: true, manifest } : { ok: false, error: "invalid" };
}

export const pluginFileText = (manifest: PluginManifest): string =>
  JSON.stringify({ format: PLUGIN_FILE_FORMAT, plugin: manifest }, null, 2);

export function pluginList(settings: WorkbenchSettings): PluginInfo[] {
  return [
    ...FEATURES.map((f) => ({
      id: f.id,
      builtin: true,
      removable: false,
      on: featureOn(settings, f.id),
    })),
    ...settings.plugins.map((manifest) => ({
      id: manifest.id,
      builtin: false,
      removable: true,
      on: featureOn(settings, manifest.id),
      manifest,
    })),
  ];
}

export type InstallResult =
  | { ok: true; settings: WorkbenchSettings; replaced: boolean }
  | { ok: false; error: "builtin" | "conflict" | "limit"; detail?: string };

/**
 * 安装（或更新同 ID 的）外部插件。类型、关系 ID 不能和用户自己加的或别的插件重复，
 * 否则两个定义会互相覆盖。
 */
export function installPlugin(
  settings: WorkbenchSettings,
  manifest: PluginManifest,
): InstallResult {
  if (isBuiltinPlugin(manifest.id)) return { ok: false, error: "builtin" };
  const others = settings.plugins.filter((p) => p.id !== manifest.id);
  const replaced = others.length !== settings.plugins.length;
  if (!replaced && settings.plugins.length >= MAX_PLUGINS) return { ok: false, error: "limit" };
  const taken = new Set<string>([
    ...settings.nodeTypes.custom.map((d) => d.id),
    ...settings.relations.custom.map((d) => d.id),
    ...others.flatMap((p) => [...p.nodeTypes, ...p.relations].map((d) => d.id)),
  ]);
  const clash = [...manifest.nodeTypes, ...manifest.relations].find((d) => taken.has(d.id));
  if (clash) return { ok: false, error: "conflict", detail: clash.id };
  const index = settings.plugins.findIndex((p) => p.id === manifest.id);
  const plugins = [...others];
  plugins.splice(index < 0 ? plugins.length : index, 0, manifest);
  return { ok: true, settings: { ...settings, plugins }, replaced };
}

/** 删除外部插件。内置插件不能删。它带来的类型、关系的已有节点和连线保留，显示为 ID。 */
export function removePlugin(settings: WorkbenchSettings, id: string): WorkbenchSettings {
  if (isBuiltinPlugin(id)) return settings;
  return {
    ...settings,
    plugins: settings.plugins.filter((p) => p.id !== id),
    disabledSpecialTypes: settings.disabledSpecialTypes.filter((key) => key !== id),
  };
}

/** 插件带来的节点类型。includeDisabled 为 true 时包括关闭的插件（用于显示已有节点的名称和颜色）。 */
export function pluginNodeTypes(
  settings: WorkbenchSettings,
  includeDisabled: boolean,
): (PluginNodeTypeDef & { plugin: string })[] {
  return settings.plugins
    .filter((p) => includeDisabled || featureOn(settings, p.id))
    .flatMap((p) => p.nodeTypes.map((d) => ({ ...d, plugin: p.id })));
}

export function pluginRelations(
  settings: WorkbenchSettings,
  includeDisabled: boolean,
): (PluginRelationDef & { plugin: string })[] {
  return settings.plugins
    .filter((p) => includeDisabled || featureOn(settings, p.id))
    .flatMap((p) => p.relations.map((d) => ({ ...d, plugin: p.id })));
}

/** 这个类型或关系是哪个插件带来的。 */
export const pluginOf = (settings: WorkbenchSettings, id: string): PluginManifest | undefined =>
  settings.plugins.find((p) => [...p.nodeTypes, ...p.relations].some((d) => d.id === id));
