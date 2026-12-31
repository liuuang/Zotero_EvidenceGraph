import type { WorkbenchSettings } from "./settings";
import { actionVisible, type SpecialAction } from "./specialActions";
import { isBuiltinRelationType, type RelationType } from "./vocabulary";

/**
 * 功能注册表：所有可开关的功能在这里登记，界面、Zotero 入口和 AI 工具都只问这里。
 * 关掉一个功能，它的所有入口一起消失；已有数据保留，重新打开即恢复。
 * 开关存在 settings.disabledSpecialTypes（沿用旧字段，兼容已保存的设置）。
 */
export type FeatureId = "paper" | "evidence" | "layers" | "structure" | "root" | "shortcut-tools" | "mouse-gestures";

export interface FeatureDef {
  id: FeatureId;
  /** 这个功能对应的节点类型；没有则为 undefined。 */
  nodeType?: string;
  /** 默认是否启用；默认关闭的功能，启用状态记在 settings.enabledFeatures。 */
  defaultOn?: boolean;
  /** 入口清单，供文档和测试核对，关掉后这些都应消失。 */
  entries: readonly string[];
}

export const FEATURES: readonly FeatureDef[] = [
  {id:"mouse-gestures",entries:["右键拖动环形菜单","环形菜单方向数设置"]},
  {id:"shortcut-tools",entries:["节点与关系快捷选项拖动排序","节点与关系数字提示及选择","右键菜单字母快捷键","操作弹窗快捷确认","菜单和操作弹窗快捷返回","快捷键设置"]},
  {
    id: "paper",
    nodeType: "Paper",
    entries: ["工具栏添加文献", "右键添加文献", "详情页文献关联区", "Zotero 条目右键关联", "Zotero 条目面板关联按钮", "AI link_paper", "阅读器选区建证据", "注释右键建证据", "导出证据", "AI create_evidence / link_evidence"],
  },
  {
    id: "layers",
    entries: ["左侧图层面板", "多图层视图", "右键穿透", "关联弹窗目标图层"],
  },
  {
    // 层级：关闭时层级在目录里手动排，“包含”是普通连线。
    id: "structure",
    entries: ["目录按关系自动排", "层级关系设置", "隐藏层级线"],
  },
  {
    // 根节点：可以右键把节点设为根节点，新项目可自动生成根节点。
    id: "root",
    entries: ["右键设为根节点", "根节点标记", "新项目自动生成根节点", "根节点类型设置", "节点页根节点分组"],
  },
];

/** 类型 ID 到功能 ID：内置的文献和证据有固定映射，自定义特殊类型用自身 ID。 */
export function featureKeyOfType(type: string): string {
  if(type === "EvidenceRecord")return "paper";
  return FEATURES.find((f) => f.nodeType === type)?.id ?? type;
}

const defaultOff = (id: string) => FEATURES.some((f) => f.id === id && f.defaultOn === false);

export function featureOn(settings: WorkbenchSettings, id: FeatureId | string): boolean {
  if(id === "paper" || id === "evidence")return !settings.disabledSpecialTypes.some(key=>key === "paper" || key === "evidence");
  if (defaultOff(id)) return settings.enabledFeatures.includes(id);
  return !settings.disabledSpecialTypes.includes(id);
}

export function setFeature(settings: WorkbenchSettings, id: FeatureId | string, on: boolean): WorkbenchSettings {
  // 兼容旧文献/证据开关；重新启用时同时清理两种旧标记。
  if(id === "paper" || id === "evidence") {
    const rest=settings.disabledSpecialTypes.filter(key=>key!=="paper" && key!=="evidence");
    return {...settings,disabledSpecialTypes:on?rest:[...rest,"paper"]};
  }
  if (defaultOff(id)) {
    const enabled = settings.enabledFeatures.filter((key) => key !== id);
    return { ...settings, enabledFeatures: on ? [...enabled, id] : enabled };
  }
  const rest = settings.disabledSpecialTypes.filter((key) => key !== id);
  return { ...settings, disabledSpecialTypes: on ? rest : [...rest, id] };
}

/** 一次算好当前设置下的全部开关，组件里直接读。 */
export function features(settings: WorkbenchSettings) {
  const typeOn = (type: string) => featureOn(settings, featureKeyOfType(type));
  return {
    paper: featureOn(settings, "paper"),
    evidence: featureOn(settings, "evidence"),
    layers: featureOn(settings, "layers"),
    structure: featureOn(settings, "structure"),
    root: featureOn(settings, "root"),
    /** 这个类型（含特殊类型）当前是否启用。 */
    type: typeOn,
    /** 这个关系是否可用。 */
    relation: (relation: RelationType) =>
      !isBuiltinRelationType(relation) || !settings.relations.removed.includes(relation),
    /** 特殊类型上的某个按钮：类型开着且按钮没被隐藏。 */
    action: (type: string, action: SpecialAction) => typeOn(type) && actionVisible(settings, type, action),
  };
}
export type Features = ReturnType<typeof features>;
