import {
  exportNodeTypes,
  importNodeTypes,
  NODE_TYPES_FORMAT,
  type NodeTypesImport,
} from "./nodeTypeFile";
import { sanitizeSettings, type WorkbenchSettings } from "./settings";

export type TypeSchemeKind = "nodes" | "relations";
const formats = {
  nodes: "researchgraph-node-settings",
  relations: "researchgraph-relation-settings",
} as const;

/** 两种方案分别保存，不携带另一类配置、插件或研究数据。 */
export function exportTypeScheme(
  settings: WorkbenchSettings,
  kind: TypeSchemeKind,
): object {
  const legacy = exportNodeTypes(settings);
  return kind === "nodes"
    ? {
        format: formats.nodes,
        version: 1,
        builtin: legacy.builtin,
        custom: legacy.custom,
        evidence: settings.evidence,
        specialNodeActions: settings.specialNodeActions,
        rootType: settings.rootType,
        order: settings.order.nodeTypes,
      }
    : {
        format: formats.relations,
        version: 1,
        relations: legacy.relations,
        hierarchyRelation: settings.hierarchyRelation,
        order: settings.order.relations,
      };
}

/** 兼容旧合并方案，但只提取当前入口对应的部分。不同新格式不能互相导入。 */
export function importTypeScheme(
  settings: WorkbenchSettings,
  data: unknown,
  kind: TypeSchemeKind,
): NodeTypesImport {
  if (!data || typeof data !== "object" || Array.isArray(data))
    return { ok: false, reason: "format" };
  const file = data as Record<string, unknown>;
  if (file.format !== formats[kind] && file.format !== NODE_TYPES_FORMAT)
    return { ok: false, reason: "format" };
  if (file.version !== 1) return { ok: false, reason: "version" };
  const part = kind === "nodes" ? file.builtin : file.relations;
  if (!part || typeof part !== "object" || Array.isArray(part))
    return { ok: false, reason: "format" };
  const result = importNodeTypes(settings, { ...file, format: NODE_TYPES_FORMAT });
  if (!result.ok) return result;
  const legacyStructure =
    file.structure && typeof file.structure === "object"
      ? (file.structure as Record<string, unknown>)
      : {};
  const order = Array.isArray(file.order)
    ? sanitizeSettings({
        order: { [kind === "nodes" ? "nodeTypes" : "relations"]: file.order },
      }).order
    : settings.order;
  if (kind === "nodes")
    return {
      ...result,
      settings: {
        ...settings,
        nodeTypes: result.settings.nodeTypes,
        colors: { ...settings.colors, nodeTypes: result.settings.colors.nodeTypes },
        evidence: result.settings.evidence,
        specialNodeActions: result.settings.specialNodeActions,
        rootType: sanitizeSettings({
          rootType: file.rootType ?? legacyStructure.rootType ?? settings.rootType,
        }).rootType,
        order: { ...settings.order, nodeTypes: order.nodeTypes },
      },
    };
  const imported = result.settings.relations.custom;
  const prior = new Set(settings.relations.custom.map((item) => item.id));
  const provided = (part as { custom?: unknown }).custom;
  const providedIds = new Set(
    Array.isArray(provided)
      ? provided.flatMap((item) => (item && typeof item.id === "string" ? [item.id] : []))
      : [],
  );
  return {
    ok: true,
    added: imported.filter((item) => providedIds.has(item.id) && !prior.has(item.id))
      .length,
    replaced: imported.filter((item) => providedIds.has(item.id) && prior.has(item.id))
      .length,
    settings: {
      ...settings,
      relations: result.settings.relations,
      colors: { ...settings.colors, relations: result.settings.colors.relations },
      hierarchyRelation: sanitizeSettings({
        hierarchyRelation:
          file.hierarchyRelation ??
          legacyStructure.hierarchyRelation ??
          settings.hierarchyRelation,
      }).hierarchyRelation,
      order: { ...settings.order, relations: order.relations },
    },
  };
}
