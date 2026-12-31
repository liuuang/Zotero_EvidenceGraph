import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  creatableTypes,
  listedTypes,
  typeColor,
  typeDescription,
  typeLabel,
} from "../domain/nodeTypes";
import { DEFAULT_SETTINGS, parseSettings, type WorkbenchSettings } from "../domain/settings";
import {
  listedRelations,
  relationColor,
  relationDescription,
  relationLabel,
} from "../domain/relationTypes";
import { features, type Features } from "../domain/features";
import { NODE_TYPES, type RelationType } from "../domain/vocabulary";
import { call } from "./api";
import { configureLanguage, t } from "./l10n";

/** 拖滑块时每一帧都在变，停下来再保存。 */
const SAVE_DELAY = 200;

export interface SettingsState {
  settings: WorkbenchSettings;
  update: (next: WorkbenchSettings) => void;
  /** 节点上显示的用户名：设置里填的名字，否则 Zotero 账号名，都没有时为空。 */
  userName: string;
  /** Zotero 账号名，给设置页做提示。 */
  defaultUserName: string;
  /** 插件那边改了设置（比如导入带来的自定义类型）后重新读取。 */
  reload: () => Promise<void>;
}

const SettingsContext = createContext<SettingsState>({
  settings: DEFAULT_SETTINGS,
  update: () => undefined,
  userName: "",
  defaultUserName: "",
  reload: async () => undefined,
});

export const useSettings = (): SettingsState => useContext(SettingsContext);
export const SettingsProvider = SettingsContext.Provider;

export function useWorkbenchSettings(): SettingsState {
  const [settings, setSettings] = useState<WorkbenchSettings>(DEFAULT_SETTINGS);
  const [defaultUserName, setDefaultUserName] = useState("");
  // 只保存用户的改动，避免启动时用默认值覆盖已保存的设置。
  const changed = useRef(false);

  useEffect(() => {
    void call("getDefaultUserName")
      .then((name) => setDefaultUserName(name.trim()))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void call("getUiState", { key: "settings" })
      .then((text) => {
        if (!changed.current) {
          const next = parseSettings(text);
          configureLanguage(next.language);
          setSettings(next);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!changed.current) return;
    const timer = setTimeout(() => {
      void call("setUiState", { key: "settings", value: JSON.stringify(settings) }).catch(
        () => undefined,
      );
    }, SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [settings]);

  return {
    settings,
    defaultUserName,
    userName: settings.user.name || defaultUserName,
    reload: async () => {
      const text = await call("getUiState", { key: "settings" }).catch(() => null);
      // 读回来的就是已保存的内容，不需要再保存一次。
      changed.current = false;
      const next = parseSettings(text);
      configureLanguage(next.language);
      setSettings(next);
    },
    update: (next) => {
      changed.current = true;
      configureLanguage(next.language);
      setSettings(next);
    },
  };
}

/** 写到工作台根元素的 CSS 变量。颜色在读取时已校验过格式。 */
export function settingsStyleVars(settings: WorkbenchSettings): Record<string, string> {
  const vars: Record<string, string> = {
    "--rg-segment-width": `${settings.canvas.segmentWidth}px`,
    "--rg-node-color-width": `${settings.canvas.nodeColorWidth}px`,
  };
  for (const type of NODE_TYPES) {
    vars[`--rg-type-color-${type}`] = settings.colors.nodeTypes[type];
  }
  return vars;
}

const defaultTypeLabel = (type: string) => t(`node-type-${type}`);
export const defaultTypeDescription = (type: string) => t(`type-desc-${type}`);

/** 节点类型的名称、说明、颜色和可新建的类型，都按设置来。 */
/** 功能开关：组件只通过它判断入口是否显示。 */
export function useFeatures(): Features {
  const { settings } = useSettings();
  return features(settings);
}

export function useNodeTypes() {
  const { settings } = useSettings();
  return {
    label: (type: string) => typeLabel(settings, type, defaultTypeLabel),
    description: (type: string) => typeDescription(settings, type, defaultTypeDescription),
    color: (type: string) => typeColor(settings, type),
    creatable: creatableTypes(settings),
    listed: listedTypes(settings),
  };
}

const defaultRelationLabel = (relation: string) => t(`relation-${relation}`);
export const defaultRelationDescription = (relation: string) => t(`relation-desc-${relation}`);

/** 关系的名称、说明和颜色，都按设置来。 */
export function useRelations() {
  const { settings } = useSettings();
  return {
    label: (relation: RelationType) => relationLabel(settings, relation, defaultRelationLabel),
    description: (relation: RelationType) =>
      relationDescription(settings, relation, defaultRelationDescription),
    color: (relation: RelationType) => relationColor(settings, relation),
    /** 现在可以用来连线的关系（内置、自己加的、启用插件带来的）。 */
    listed: listedRelations(settings),
    removed: settings.relations.removed,
  };
}

/** 类型颜色用内联变量给出，自定义类型没有对应的 CSS 类。 */
export const typeColorStyle = (color: string) =>
  ({ "--rg-node-color": color }) as Record<string, string>;

/**
 * 说明文字和操作提示。设置 → 开发里打开“隐藏说明”后不显示。
 * 只用于教用户怎么用的文字；错误、状态和数据本身不要放进来。
 */
export function Hint(props: { children: ReactNode; testId?: string; className?: string }): ReactNode {
  const { settings } = useSettings();
  if (settings.dev.hideHints) return null;
  return (
    <p className={props.className ?? "rg-muted"} data-testid={props.testId} data-hint="">
      {props.children}
    </p>
  );
}

/** 开发设置打开时，在详情里显示对象 ID。 */
export function DevId({ id }: { id: string }): ReactNode {
  const { settings } = useSettings();
  if (!settings.dev.showIds) return null;
  return (
    <code className="rg-dev-id" data-testid="dev-id" title={t("settings-dev-show-ids")}>
      {id}
    </code>
  );
}
