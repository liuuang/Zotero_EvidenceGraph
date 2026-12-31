import { actionsFor } from "./specialActions";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTIONS,
  isShortcut,
  type ShortcutAction,
} from "./shortcuts";
import {
  DEFAULT_QUICK_SHORTCUTS,
  QUICK_SHORTCUT_ACTIONS,
  isQuickShortcut,
  type QuickShortcutAction,
} from "./quickShortcuts";
import {
  DEFAULT_CUSTOM_COLOR,
  MAX_CUSTOM_TYPES,
  TYPE_DESCRIPTION_LIMIT,
  TYPE_LABEL_LIMIT,
  type CustomTypeDef,
} from "./nodeTypes";
import {
  CUSTOM_FIELD_PATTERN,
  DEFAULT_EVIDENCE_FIELDS,
  FIELD_LABEL_LIMIT,
  MAX_EVIDENCE_FIELDS,
  MAX_FIELD_OPTIONS,
  isBuiltinEvidenceField,
  type EvidenceFieldDef,
  type EvidenceMode,
} from "./evidenceFields";
import {
  NODE_TYPES,
  RELATION_TYPES,
  SOURCE_NODE_TYPES,
  isBuiltinRelationType,
  isBuiltinNodeType,
  isCustomNodeType,
  isRelationType,
  isCustomRelationType,
  type BuiltinNodeType,
  type BuiltinRelationType,
  type RelationType,
} from "./vocabulary";
import {
  DEFAULT_RELATION_COLOR,
  MAX_CUSTOM_RELATIONS,
  type CustomRelationDef,
} from "./relationTypes";
import { sanitizePlugins, type PluginManifest } from "./plugins";
export { applyOrder, moveInOrder } from "./order";

/**
 * 工作台设置。都是显示偏好，不影响科研数据，也不进操作历史。
 * 存储的内容可能损坏或来自旧版本，所以读取时逐项校验，无效的项用默认值。
 */

export type EdgeStyle = "bezier" | "step" | "straight";
export type EdgeResponse = "delayed" | "immediate";
export const EDGE_RESPONSES: readonly EdgeResponse[] = ["delayed", "immediate"];
/** 节点上“谁改的”标记：最后修改者（AI 或用户名）、只标出 AI、不显示。 */
export type EditorBadge = "editor" | "aiOnly" | "hide";
export type NodeColorStyle = "wrap" | "bar" | "top" | "right" | "bottom" | "none";
export type DefaultDirection = "linear" | "visible" | "auto" | "vertical" | "horizontal";
/** 旧配置兼容字段。方向键现统一使用按住预选、相邻键切换、松开提交，不再读取此模式。 */
export type ArrowMode = "eight" | "steer";
export const ARROW_MODES: readonly ArrowMode[] = ["eight", "steer"];

import { INTERFACE_LANGUAGES, type InterfaceLanguage } from "./language";

export interface WorkbenchSettings {
  language: InterfaceLanguage;
  focus: {
    enabled: boolean;
    /** 第几级起到达最淡。 */
    fadeDistance: number;
    minOpacity: number;
    minSaturation: number;
    minBrightness: number;
    arrowMode: ArrowMode;
  };
  canvas: {
    edgeLabels: boolean;
    minimap: boolean;
    snapToGrid: boolean;
    gridGap: number;
    gridSize: number;
    /** 空字符串表示跟随主题。 */
    backgroundColor: string;
    /** 空字符串表示使用主题边框色。 */
    gridColor: string;
    edgeStyle: EdgeStyle;
    /** 自动走线和边框接点的响应方式。 */
    edgeResponse: EdgeResponse;
    edgeWidth: number;
    segmentWidth: number;
    defaultDirection: DefaultDirection;
    editorBadge: EditorBadge;
    /** 节点类型色：四周环绕、某一侧色条或无颜色。 */
    nodeColorStyle: NodeColorStyle;
    /** 节点类型色的边框/色条厚度。 */
    nodeColorWidth: number;
    connectionHitArea: "point" | "edge";
    /**
     * 一个节点同一面、同一种关系的多条线先合成一根主干，关系名只在主干上标一次，再分叉到各自的节点。
     * 关掉后每条线各走各的、各标各的。
     */
    bundleEdges: boolean;
    /** 自动绕开其他节点。 */
    avoidNodes: boolean;
    /**
     * 曲线线型的弯曲程度：控制点离端点的距离占两端距离的比例。0 接近直线，1 最弯。
     * 只影响“曲线”线型。
     */
    curvature: number;
    /** 节点边上的色段离节点边框的距离（像素），隔开一点更柔和，也不压住类型色条。 */
    segmentGap: number;
    /** 是否画出层级关系（默认“包含”）的线。默认不画，层级看目录。 */
    gestureSlots: 2 | 4 | 8;
    showHierarchyEdges: boolean;
    hiddenRelations: string[];
    hiddenNodeTypes: string[];
    hideSelectedNodes: boolean;
    hideSelectedRelations: boolean;
  };
  user: {
    /** 空字符串表示用 Zotero 账号名，没有登录时显示“我”。 */
    name: string;
  };
  colors: {
    /** 内置关系的颜色；自定义关系的颜色在各自的定义里。 */
    relations: Record<BuiltinRelationType, string>;
    nodeTypes: Record<BuiltinNodeType, string>;
  };
  nodeTypes: {
    /** 默认类型改过的名称；没改的不在这里。 */
    labels: Partial<Record<BuiltinNodeType, string>>;
    /** 默认类型改过的说明，给 AI 和设置页看。 */
    descriptions: Partial<Record<BuiltinNodeType, string>>;
    /** 不出现在新建菜单里的默认类型。已有的节点不受影响。 */
    hidden: BuiltinNodeType[];
    /** 从类型列表里删掉的默认类型。可以恢复。 */
    removed: BuiltinNodeType[];
    /** 被归到“特殊节点”分组的内置普通类型（文献、证据本身就是特殊，不在这里）。 */
    special: BuiltinNodeType[];
    custom: CustomTypeDef[];
    /** 旧版字段，仅保留导入导出兼容；显示统一由 canvas.nodeColorStyle 控制。 */
    colorHidden: string[];
  };
  /** 层级关系：自动排版、目录树、加子节点都按它分上下级。默认“包含”。 */
  hierarchyRelation: RelationType;
  relations: {
    /** 关系改过的名称；没改的不在这里。 */
    labels: Partial<Record<BuiltinRelationType, string>>;
    /** 关系改过的说明，给 AI 和设置页看。 */
    descriptions: Partial<Record<BuiltinRelationType, string>>;
    /**
     * 从列表里删掉的关系：不出现在新建关系的选项里，AI 也不能再用；已有的连线照常显示，可以恢复。
     * “引用”是文献关联的默认关系，不能删。
     */
    /** 从列表里删掉的默认关系，可以恢复；自定义关系删除后不保留定义。 */
    removed: BuiltinRelationType[];
    /** 用户自己加的关系。 */
    custom: CustomRelationDef[];
  };
  /** 用户拖动排好的顺序（类型和关系 ID）。没列出的排在后面，保持默认顺序。 */
  order: { nodeTypes: string[]; relations: string[] };
  /** 已安装的外部插件清单（只含类型和关系定义，不含代码）。内置插件不在这里。 */
  plugins: PluginManifest[];
  /** 证据内容的形式：纯文本，或者一组自己定义的字段。 */
  evidence: {
    mode: EvidenceMode;
    fields: EvidenceFieldDef[];
  };
  /** 收起详细配置入口的特殊类型 ID；不禁用类型行为，不改变研究数据。 */
  disabledSpecialTypes: string[];
  /** 默认关闭、被用户打开的功能（如“根节点与层级”）。 */
  enabledFeatures: string[];
  /** 新项目、空图层的根节点类型；不可用时退回第一个可建类型（见 rootNodeType）。 */
  rootType: string;
  /** “根节点”插件开着时，新项目是否自动在中间生成一个根节点。 */
  rootAutoCreate: boolean;
  /** 文献与证据沿连线传递：下游节点的详情里汇总上游的来源。 */
  inheritSources: boolean;
  showPaperCounts: boolean;
  /** 特殊类型关联分块中隐藏的操作 ID。 */
  specialNodeActions: Record<string, string[]>;
  /** 已启用详细配置入口的特殊关系；不改变关系的数据语义。 */
  enabledSpecialRelations: RelationType[];
  dev: {
    showIds: boolean;
    /** 显示选项及节点、关系的改动蓝点。 */
    showModifiedMarks: boolean;
    /** 熟悉以后可以隐藏界面里的说明文字和操作提示，界面更简洁。错误和状态信息照常显示。 */
    hideHints: boolean;
    /** 鼠标停在文献、证据节点上时的预览：关闭、只显示文字，或文字加 PDF 页面图。 */
    hoverPreview: HoverPreview;
    /** 使用浏览器合成层和可见元素裁剪；关闭时保持完全一致的 DOM 渲染。 */
    gpuOptimization: boolean;
  };
  shortcuts: Record<ShortcutAction, string>;
  quickShortcuts: Record<QuickShortcutAction, string>;
}

export const DEFAULT_SETTINGS: WorkbenchSettings = {
  language: "auto",
  focus: {
    enabled: true,
    fadeDistance: 2,
    minOpacity: 0.05,
    minSaturation: 1,
    minBrightness: 1,
    arrowMode: "eight",
  },
  canvas: {
    edgeLabels: true,
    minimap: true,
    snapToGrid: false,
    gridGap: 20,
    gridSize: 1,
    backgroundColor: "",
    gridColor: "",
    edgeStyle: "bezier",
    edgeResponse: "delayed",
    edgeWidth: 2,
    segmentWidth: 3,
    defaultDirection: "linear",
    editorBadge: "editor",
    nodeColorStyle: "wrap",
    nodeColorWidth: 2,
    connectionHitArea: "edge",
    bundleEdges: true,
    avoidNodes: true,
    curvature: 0.5,
    segmentGap: 2,
    gestureSlots: 2,
    showHierarchyEdges: false,
    hiddenRelations: [],
    hiddenNodeTypes: [],
    hideSelectedNodes: false,
    hideSelectedRelations: false,
  },
  user: {
    name: "",
  },
  colors: {
    relations: {
      contains: "#bab0ac",
      supports: "#59a14f",
      contradicts: "#e15759",
      qualifies: "#f28e2b",
      informs: "#4e79a7",
      derived_from: "#b07aa1",
      derives: "#b07aa1",
      depends_on: "#ff9da7",
      addresses: "#76b7b2",
      cites: "#9c755f",
    },
    nodeTypes: {
      Question: "#b22222",
      Idea: "#00bfff",
      Method: "#0000cd",
      Concept: "#1e90ff",
      Warrant: "#a0522d",
      EvidenceRecord: "#ffa500",
      Paper: "#ffd700",
    },
  },
  nodeTypes: {
    labels: {},
    descriptions: {},
    hidden: [],
    removed: [],
    special: [],
    custom: [],
    colorHidden: [],
  },
  hierarchyRelation: "contains",
  relations: {
    labels: {},
    descriptions: {},
    removed: [],
    custom: [],
  },
  plugins: [],
  order: { nodeTypes: [], relations: [] },
  evidence: {
    mode: "text",
    fields: DEFAULT_EVIDENCE_FIELDS,
  },
  disabledSpecialTypes: [],
  enabledFeatures: [],
  rootType: "Question",
  rootAutoCreate: true,
  inheritSources: true,
  showPaperCounts: true,
  specialNodeActions: {},
  enabledSpecialRelations: [],
  dev: {
    showIds: false,
    showModifiedMarks: true,
    hideHints: false,
    hoverPreview: "page",
    gpuOptimization: false,
  },
  shortcuts: DEFAULT_SHORTCUTS,
  quickShortcuts: DEFAULT_QUICK_SHORTCUTS,
};

/** 去掉控制字符和首尾空白，限制长度。只用于显示的文字都这样处理。 */
const cleanText = (value: unknown, limit: number): string =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, limit)
    : "";

/** 内置关系可以改名、改说明、删除；自定义关系逐项校验。 */
function relationsOf(stored: unknown): WorkbenchSettings["relations"] {
  const source = isPlainObject(stored) ? stored : {};
  // 旧版本把已删除的自定义关系 ID 放在 removed，同时保留定义。
  // 新语义下删除就是删除，读取旧配置时也不再恢复这些隐藏定义。
  const legacyRemoved = new Set(
    Array.isArray(source.removed) ? source.removed.filter((id) => typeof id === "string") : [],
  );
  const custom: CustomRelationDef[] = [];
  for (const entry of Array.isArray(source.custom) ? source.custom : []) {
    if (custom.length >= MAX_CUSTOM_RELATIONS || !isPlainObject(entry)) continue;
    if (typeof entry.id === "string" && legacyRemoved.has(entry.id)) continue;
    const label = cleanText(entry.label, TYPE_LABEL_LIMIT);
    if (!isCustomRelationType(entry.id) || !label || custom.some((d) => d.id === entry.id))
      continue;
    custom.push({
      id: entry.id,
      label,
      color: isHexColor(entry.color) ? entry.color.toLowerCase() : DEFAULT_RELATION_COLOR,
      description: cleanText(entry.description, TYPE_DESCRIPTION_LIMIT),
    });
  }
  const texts = (stored: unknown, limit: number) => {
    const result: Partial<Record<BuiltinRelationType, string>> = {};
    const values = isPlainObject(stored) ? stored : {};
    for (const relation of RELATION_TYPES) {
      const value = cleanText(values[relation], limit);
      if (value) result[relation] = value;
    }
    return result;
  };
  return {
    labels: texts(source.labels, TYPE_LABEL_LIMIT),
    descriptions: texts(source.descriptions, TYPE_DESCRIPTION_LIMIT),
    removed: Array.isArray(source.removed)
      ? [...new Set(source.removed)].filter(
          (relation): relation is BuiltinRelationType =>
            isBuiltinRelationType(relation) && !FIXED_RELATIONS.includes(relation),
        )
      : [],
    custom,
  };
}

/** 证据字段来自用户手写（或别人的设置文件），逐项清理；字段表整个无效时用默认的一套。 */
function evidenceOf(stored: unknown): WorkbenchSettings["evidence"] {
  const source = isPlainObject(stored) ? stored : {};
  const mode: EvidenceMode = source.mode === "fields" ? "fields" : "text";
  if (!Array.isArray(source.fields)) return { mode, fields: DEFAULT_EVIDENCE_FIELDS };
  const fields: EvidenceFieldDef[] = [];
  for (const entry of source.fields) {
    if (fields.length >= MAX_EVIDENCE_FIELDS || !isPlainObject(entry)) continue;
    const id = entry.id;
    if (typeof id !== "string") continue;
    if (!isBuiltinEvidenceField(id) && !CUSTOM_FIELD_PATTERN.test(id)) continue;
    if (fields.some((field) => field.id === id)) continue;
    const label = cleanText(entry.label, FIELD_LABEL_LIMIT);
    // 自己加的字段必须有名字，默认字段可以空着用默认名称。
    if (!label && !isBuiltinEvidenceField(id)) continue;
    const options = Array.isArray(entry.options)
      ? [
          ...new Set(
            entry.options.map((o) => cleanText(o, FIELD_LABEL_LIMIT)).filter(Boolean),
          ),
        ].slice(0, MAX_FIELD_OPTIONS)
      : [];
    fields.push({
      id,
      label,
      kind: entry.kind === "choice" && options.length > 0 ? "choice" : "text",
      options,
      description: cleanText(entry.description, TYPE_DESCRIPTION_LIMIT),
    });
  }
  return { mode, fields };
}

/** 不能删除的关系。 */
export const FIXED_RELATIONS: readonly RelationType[] = ["cites"];

function nodeTypesOf(stored: unknown): WorkbenchSettings["nodeTypes"] {
  const source = isPlainObject(stored) ? stored : {};
  const texts = (stored: unknown, limit: number) => {
    const result: Partial<Record<BuiltinNodeType, string>> = {};
    const values = isPlainObject(stored) ? stored : {};
    for (const type of NODE_TYPES) {
      const value = cleanText(values[type], limit);
      if (value) result[type] = value;
    }
    return result;
  };
  // 文献和证据由插件创建，不能隐藏或删除。
  const optionalTypes = (stored: unknown) =>
    Array.isArray(stored)
      ? [...new Set(stored)].filter(
          (type): type is BuiltinNodeType =>
            isBuiltinNodeType(type) && !SOURCE_NODE_TYPES.includes(type),
        )
      : [];
  const labels = texts(source.labels, TYPE_LABEL_LIMIT);
  const descriptions = texts(source.descriptions, TYPE_DESCRIPTION_LIMIT);
  const removed = optionalTypes(source.removed);
  const hidden = optionalTypes(source.hidden).filter((type) => !removed.includes(type));
  const special = optionalTypes(source.special);
  const colorHidden = Array.isArray(source.colorHidden)
    ? [...new Set(source.colorHidden)]
        .filter(
          (type): type is string =>
            typeof type === "string" &&
            (isBuiltinNodeType(type) || isCustomNodeType(type)),
        )
        .slice(0, 300)
    : [];
  const custom: CustomTypeDef[] = [];
  for (const entry of Array.isArray(source.custom) ? source.custom : []) {
    if (custom.length >= 200 || !isPlainObject(entry)) continue;
    // 旧版本把删除的自定义节点标记为 removed；新语义下直接丢掉这份隐藏定义。
    if (entry.removed === true || custom.length >= MAX_CUSTOM_TYPES) continue;
    const label = cleanText(entry.label, TYPE_LABEL_LIMIT);
    if (
      !isCustomNodeType(entry.id) ||
      !label ||
      custom.some((def) => def.id === entry.id)
    )
      continue;
    custom.push({
      id: entry.id,
      label,
      color: isHexColor(entry.color) ? entry.color.toLowerCase() : DEFAULT_CUSTOM_COLOR,
      description: cleanText(entry.description, TYPE_DESCRIPTION_LIMIT),
      ...(entry.special === true ? { special: true } : {}),
    });
  }
  return { labels, descriptions, hidden, removed, special, custom, colorHidden };
}

export const SETTING_RANGES = {
  gridGap: { min: 8, max: 80, step: 1 },
  gridSize: { min: 0.5, max: 3, step: 0.5 },
  fadeDistance: { min: 1, max: 10, step: 1 },
  minOpacity: { min: 0, max: 1, step: 0.05 },
  minSaturation: { min: 0, max: 1, step: 0.05 },
  minBrightness: { min: 0.2, max: 1, step: 0.05 },
  edgeWidth: { min: 0.5, max: 6, step: 0.5 },
  segmentWidth: { min: 1, max: 10, step: 1 },
  nodeColorWidth: { min: 1, max: 10, step: 1 },
  curvature: { min: 0, max: 1, step: 0.05 },
  segmentGap: { min: 0, max: 10, step: 1 },
} as const;

export const EDGE_STYLES: readonly EdgeStyle[] = ["bezier", "step", "straight"];
export const EDITOR_BADGES: readonly EditorBadge[] = ["editor", "aiOnly", "hide"];
export const NODE_COLOR_STYLES: readonly NodeColorStyle[] = [
  "wrap",
  "bar",
  "top",
  "right",
  "bottom",
  "none",
];
export type HoverPreview = "off" | "text" | "page";
export const HOVER_PREVIEWS: readonly HoverPreview[] = ["off", "text", "page"];
export const USER_NAME_LIMIT = 40;

/** 名字只用于显示；去掉首尾空白和控制字符，限制长度。 */
const nameOr = (value: unknown, fallback: string): string =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .trim()
        .slice(0, USER_NAME_LIMIT)
    : fallback;
export const DEFAULT_DIRECTIONS: readonly DefaultDirection[] = [
  "linear",
  "visible",
  "auto",
  "vertical",
  "horizontal",
];

/** 颜色会写进 CSS 变量，只接受固定格式，避免把别的内容带进样式。 */
export const isHexColor = (value: unknown): value is string =>
  typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);

type RangeKey = keyof typeof SETTING_RANGES;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const objectOr = (value: unknown): Record<string, unknown> =>
  isPlainObject(value) ? value : {};

function numberIn(key: RangeKey, value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const { min, max } = SETTING_RANGES[key];
  const clamped = Math.min(max, Math.max(min, value));
  return key === "fadeDistance" ||
    key === "gridGap" ||
    key === "segmentWidth" ||
    key === "segmentGap" ||
    key === "nodeColorWidth"
    ? Math.round(clamped)
    : clamped;
}

const booleanOr = (value: unknown, fallback: boolean) =>
  typeof value === "boolean" ? value : fallback;

const oneOf = <T extends string>(
  allowed: readonly T[],
  value: unknown,
  fallback: T,
): T => (allowed.includes(value as T) ? (value as T) : fallback);

function colorsOf<K extends string>(
  keys: readonly K[],
  stored: unknown,
  fallback: Record<K, string>,
): Record<K, string> {
  const source = objectOr(stored);
  const colors = { ...fallback };
  for (const key of keys) {
    const value = source[key];
    if (isHexColor(value)) colors[key] = value.toLowerCase();
  }
  return colors;
}

/** 旧版默认色：只在用户没有改过时让新默认色生效，手动改过的颜色保留。 */
const LEGACY_NODE_TYPE_COLORS: Partial<Record<BuiltinNodeType, readonly string[]>> = {
  Question: ["#3f6fd1", "#c96a5a", "#8f6157"],
  Idea: ["#e07a5f", "#d99a52", "#6d6f44"],
  Method: ["#3a9e4f", "#9faa5f", "#4d7648"],
  Concept: ["#457b9d", "#4f9a8d", "#47746a"],
  Warrant: ["#8d6e63", "#5576b8", "#586d90"],
};
const LEGACY_REMOVED_NODE_TYPES = new Set([
  "Hypothesis",
  "Claim",
  "EvidenceTopic",
  "Decision",
  "Task",
]);

function nodeTypeColorsOf(
  stored: unknown,
  fallback: WorkbenchSettings["colors"]["nodeTypes"],
): WorkbenchSettings["colors"]["nodeTypes"] {
  const source = { ...objectOr(stored) };
  for (const [type, legacy] of Object.entries(LEGACY_NODE_TYPE_COLORS)) {
    if (
      typeof source[type] === "string" &&
      legacy.includes(source[type].toLowerCase())
    )
      delete source[type];
  }
  return colorsOf(NODE_TYPES, source, fallback);
}

/** 顺序只是 ID 列表，去重、限长；不认识的 ID 留着无害（对应的类型可能稍后才装回来）。 */
const orderOf = (value: unknown, drop: ReadonlySet<string> = new Set()): string[] =>
  Array.isArray(value)
    ? [...new Set(value)]
        .filter(
          (id): id is string =>
            typeof id === "string" &&
            /^[A-Za-z][A-Za-z0-9:._-]{0,79}$/.test(id) &&
            !drop.has(id),
        )
        .slice(0, 300)
    : [];

export function sanitizeSettings(stored: unknown): WorkbenchSettings {
  const root = objectOr(stored);
  const focus = objectOr(root.focus);
  const canvas = objectOr(root.canvas);
  const colors = objectOr(root.colors);
  const dev = objectOr(root.dev);
  const user = objectOr(root.user);
  const quickShortcuts = objectOr(root.quickShortcuts);
  const d = DEFAULT_SETTINGS;
  const nodeTypes = nodeTypesOf(root.nodeTypes);
  const relations = relationsOf(root.relations);
  return {
    language: oneOf(INTERFACE_LANGUAGES, root.language, d.language),
    focus: {
      enabled: booleanOr(focus.enabled, d.focus.enabled),
      fadeDistance: numberIn("fadeDistance", focus.fadeDistance, d.focus.fadeDistance),
      minOpacity: numberIn("minOpacity", focus.minOpacity, d.focus.minOpacity),
      minSaturation: numberIn(
        "minSaturation",
        focus.minSaturation,
        d.focus.minSaturation,
      ),
      minBrightness: numberIn(
        "minBrightness",
        focus.minBrightness,
        d.focus.minBrightness,
      ),
      arrowMode: oneOf(ARROW_MODES, focus.arrowMode, d.focus.arrowMode),
    },
    canvas: {
      edgeLabels: booleanOr(canvas.edgeLabels, d.canvas.edgeLabels),
      minimap: booleanOr(canvas.minimap, d.canvas.minimap),
      snapToGrid: booleanOr(canvas.snapToGrid, d.canvas.snapToGrid),
      gridGap: numberIn("gridGap", canvas.gridGap, d.canvas.gridGap),
      gridSize: numberIn("gridSize", canvas.gridSize, d.canvas.gridSize),
      backgroundColor: isHexColor(canvas.backgroundColor) ? canvas.backgroundColor.toLowerCase() : d.canvas.backgroundColor,
      gridColor: isHexColor(canvas.gridColor) ? canvas.gridColor.toLowerCase() : d.canvas.gridColor,
      edgeStyle: oneOf(EDGE_STYLES, canvas.edgeStyle, d.canvas.edgeStyle),
      edgeResponse: oneOf(EDGE_RESPONSES, canvas.edgeResponse, d.canvas.edgeResponse),
      edgeWidth: numberIn("edgeWidth", canvas.edgeWidth, d.canvas.edgeWidth),
      segmentWidth: numberIn("segmentWidth", canvas.segmentWidth, d.canvas.segmentWidth),
      connectionHitArea: oneOf(["point", "edge"] as const, canvas.connectionHitArea, d.canvas.connectionHitArea),
      nodeColorWidth: numberIn(
        "nodeColorWidth",
        canvas.nodeColorWidth,
        d.canvas.nodeColorWidth,
      ),
      defaultDirection: oneOf(
        DEFAULT_DIRECTIONS,
        canvas.defaultDirection,
        d.canvas.defaultDirection,
      ),
      editorBadge: oneOf(EDITOR_BADGES, canvas.editorBadge, d.canvas.editorBadge),
      nodeColorStyle: oneOf(NODE_COLOR_STYLES, canvas.nodeColorStyle, d.canvas.nodeColorStyle),
      bundleEdges: booleanOr(canvas.bundleEdges, d.canvas.bundleEdges),
      avoidNodes: booleanOr(canvas.avoidNodes, d.canvas.avoidNodes),
      curvature: numberIn("curvature", canvas.curvature, d.canvas.curvature),
      segmentGap: numberIn("segmentGap", canvas.segmentGap, d.canvas.segmentGap),
      gestureSlots: canvas.gestureSlots === 4 || canvas.gestureSlots === 8 ? canvas.gestureSlots : 2,
      showHierarchyEdges: booleanOr(canvas.showHierarchyEdges, d.canvas.showHierarchyEdges),
      hiddenRelations: Array.isArray(canvas.hiddenRelations) ? [...new Set(canvas.hiddenRelations.filter((v): v is string => typeof v === "string"))] : canvas.showHierarchyEdges === false ? [typeof root.hierarchyRelation === "string" ? root.hierarchyRelation : "contains"] : [],
      hiddenNodeTypes: Array.isArray(canvas.hiddenNodeTypes) ? canvas.hiddenNodeTypes.filter((v): v is string => typeof v === "string") : [],
      hideSelectedNodes: booleanOr(canvas.hideSelectedNodes, false),
      hideSelectedRelations: booleanOr(canvas.hideSelectedRelations, canvas.showHierarchyEdges === false),
    },
    user: {
      name: nameOr(user.name, d.user.name),
    },
    colors: {
      relations: colorsOf(RELATION_TYPES, colors.relations, d.colors.relations),
      nodeTypes: nodeTypeColorsOf(colors.nodeTypes, d.colors.nodeTypes),
    },
    nodeTypes,
    relations,
    plugins: sanitizePlugins(root.plugins),
    order: {
      nodeTypes: orderOf(objectOr(root.order).nodeTypes, LEGACY_REMOVED_NODE_TYPES),
      relations: orderOf(objectOr(root.order).relations),
    },
    evidence: evidenceOf(root.evidence),
    specialNodeActions: Object.fromEntries(Object.entries(objectOr(root.specialNodeActions)).filter(([type])=>type==="Paper"||type==="EvidenceRecord"||isCustomNodeType(type)).map(([type,value])=>[type,Array.isArray(value)?[...new Set(value)].filter((id):id is string=>typeof id==="string"&&(actionsFor(type) as readonly string[]).includes(id)):[]])),
    enabledSpecialRelations: Array.isArray(root.enabledSpecialRelations)
      ? [...new Set(root.enabledSpecialRelations)].filter(isRelationType)
      : [],
    // 保留未安装扩展的开关，重新安装后仍能恢复；ID 只作数据，不执行代码。
    // “引用”由文献关联派生，不能当层级。
    hierarchyRelation:
      isRelationType(root.hierarchyRelation) &&
      !FIXED_RELATIONS.includes(root.hierarchyRelation) &&
      root.hierarchyRelation !== "depends_on" &&
      (isBuiltinRelationType(root.hierarchyRelation) ||
        relations.custom.some((relation) => relation.id === root.hierarchyRelation))
        ? root.hierarchyRelation
        : d.hierarchyRelation,
    rootAutoCreate: booleanOr(root.rootAutoCreate, d.rootAutoCreate),
    inheritSources: booleanOr(root.inheritSources, d.inheritSources),
    showPaperCounts: booleanOr(root.showPaperCounts, d.showPaperCounts),
    rootType: typeof root.rootType === "string" && /^[A-Za-z][A-Za-z0-9:._-]{0,79}$/.test(root.rootType) ? root.rootType : d.rootType,
    disabledSpecialTypes: Array.isArray(root.disabledSpecialTypes)
      ? [...new Set(root.disabledSpecialTypes)]
          .filter(
            (id): id is string =>
              typeof id === "string" && /^[A-Za-z][A-Za-z0-9:._-]{0,79}$/.test(id),
          )
          .slice(0, 100)
      : [],
    enabledFeatures: Array.isArray(root.enabledFeatures)
      ? [...new Set(root.enabledFeatures)]
          .filter((id): id is string => typeof id === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(id))
          .slice(0, 50)
      : [],
    dev: {
      showIds: booleanOr(dev.showIds, d.dev.showIds),
      showModifiedMarks: booleanOr(dev.showModifiedMarks, d.dev.showModifiedMarks),
      hideHints: booleanOr(dev.hideHints, d.dev.hideHints),
      hoverPreview: oneOf(HOVER_PREVIEWS, dev.hoverPreview, d.dev.hoverPreview),
      gpuOptimization: booleanOr(dev.gpuOptimization, d.dev.gpuOptimization),
    },
    shortcuts: Object.fromEntries(
      SHORTCUT_ACTIONS.map((action) => {
        const value = objectOr(root.shortcuts)[action];
        return [action, isShortcut(value) ? value : d.shortcuts[action]];
      }),
    ) as Record<ShortcutAction, string>,
    quickShortcuts: Object.fromEntries(
      QUICK_SHORTCUT_ACTIONS.map((action) => {
        const value = quickShortcuts[action];
        return [action, isQuickShortcut(value) ? value : d.quickShortcuts[action]];
      }),
    ) as Record<QuickShortcutAction, string>,
  };
}

export function parseSettings(text: string | null): WorkbenchSettings {
  if (!text) return sanitizeSettings(null);
  try {
    return sanitizeSettings(JSON.parse(text));
  } catch {
    return sanitizeSettings(null);
  }
}

/** 找出和校验结果不一致的路径：写错的值、超范围的值、不认识的键。 */
function collectProblems(
  input: unknown,
  clean: unknown,
  path: string,
  problems: string[],
): void {
  if (Array.isArray(clean)) {
    // 列表整体比较：有一项被丢掉或改掉就报整个列表。
    const text = (value: unknown) => JSON.stringify(value)?.toLowerCase();
    if (text(input) !== text(clean)) problems.push(path);
    return;
  }
  if (!isPlainObject(clean)) {
    const same =
      typeof clean === "string" && typeof input === "string"
        ? clean.toLowerCase() === input.toLowerCase()
        : clean === input;
    if (!same) problems.push(path);
    return;
  }
  if (!isPlainObject(input)) {
    problems.push(path);
    return;
  }
  for (const key of Object.keys(input)) {
    const child = path ? `${path}.${key}` : key;
    if (key in clean) collectProblems(input[key], clean[key], child, problems);
    else problems.push(child);
  }
}

export type SettingsParseResult =
  | { ok: true; settings: WorkbenchSettings }
  | { ok: false; syntaxError: true }
  | { ok: false; syntaxError: false; paths: string[] };

/** “自由设置”用：手写 JSON 时要明确报错，不能悄悄改成默认值。缺的项用默认值。 */
export function parseSettingsStrict(text: string): SettingsParseResult {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return { ok: false, syntaxError: true };
  }
  const settings = sanitizeSettings(input);
  const paths: string[] = [];
  collectProblems(input, settings, "", paths);
  if (!isPlainObject(input) && paths.length === 0) paths.push("(root)");
  return paths.length > 0
    ? { ok: false, syntaxError: false, paths }
    : { ok: true, settings };
}
