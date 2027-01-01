import { EdgeSample, NodeSample, SAMPLE_NODE_COLOR } from "./AppearanceSamples";
import { SettingOption, SETTING_OPTIONS } from "./SettingOption";
import {
  SettingsCatalog,
  SettingsCatalogLayout,
  SettingsGroupCatalog,
} from "./SettingsCatalog";
import { ContextMenu } from "./ContextMenu";
import { Select } from "./Select";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { dimFilter, dimFor } from "../domain/focusDim";
import {
  DEFAULT_DIRECTIONS,
  DEFAULT_SETTINGS,
  FIXED_RELATIONS,
  HOVER_PREVIEWS,
  type HoverPreview,
  EDGE_STYLES,
  EDGE_RESPONSES,
  EDITOR_BADGES,
  NODE_COLOR_STYLES,
  SETTING_RANGES,
  USER_NAME_LIMIT,
  parseSettingsStrict,
  type DefaultDirection,
  type EdgeStyle,
  type EdgeResponse,
  type EditorBadge,
  type NodeColorStyle,
  type WorkbenchSettings,
} from "../domain/settings";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTIONS,
  conflicts,
  shortcutOf,
} from "../domain/shortcuts";
import {
  DEFAULT_QUICK_SHORTCUTS,
  QUICK_CREATION_ACTIONS,
  QUICK_MENU_ACTIONS,
  QUICK_SHORTCUT_ACTIONS,
  quickShortcutConflicts,
  quickShortcutKey,
  type QuickShortcutAction,
} from "../domain/quickShortcuts";
import { QuickShortcutOrder } from "./QuickShortcutOrder";
import {
  TYPE_DESCRIPTION_LIMIT,
  TYPE_LABEL_LIMIT,
  specialNodeTypes,
  rootNodeType,
  type CustomTypeDef,
} from "../domain/nodeTypes";
import {
  BUILTIN_EVIDENCE_FIELDS,
  DEFAULT_EVIDENCE_FIELDS,
  FIELD_LABEL_LIMIT,
  MAX_EVIDENCE_FIELDS,
  MAX_FIELD_OPTIONS,
  isBuiltinEvidenceField,
  newFieldId,
  type EvidenceFieldDef,
  type EvidenceFieldKind,
  type EvidenceMode,
} from "../domain/evidenceFields";
import {
  SOURCE_NODE_TYPES,
  isBuiltinNodeType,
  isBuiltinRelationType,
  type BuiltinNodeType,
  type NodeType,
  type RelationType,
} from "../domain/vocabulary";
import type {
  AiStatus,
  DevInfo,
  PluginUpdateCheck,
} from "../shared/api";
import { call, describeError } from "./api";
import { Caret, Modal, SelectField, TextField } from "./common";
import { featureOn, setFeature } from "../domain/features";
import { pluginList, pluginOf, removePlugin } from "../domain/plugins";
import {
  customRelationDef,
  listedRelations,
  relationLabel,
  type CustomRelationDef,
} from "../domain/relationTypes";
import { t } from "./l10n";
import { editionLocale } from "../domain/language";
import {
  Hint,
  defaultRelationDescription,
  defaultTypeDescription,
  typeColorStyle,
  useNodeTypes,
  useRelations,
  useSettings,
} from "./settings";

type Tab = "usage" | "nodes" | "relations" | "appearance" | "advanced";
const TABS: readonly Tab[] = ["usage", "nodes", "relations", "appearance", "advanced"];

/** 扩展在构建入口提供描述和面板；无需改动设置导航或类型分组逻辑。
 * 第三方面板通过 useSettings 保存经校验的设置，通过消息桥访问宿主。
 * 这里不从设置文件加载或执行第三方代码。
 */
export interface SpecialTypeSettingsPanel {
  id: string;
  nodeType: NodeType;
  Panel: () => ReactNode;
}
export const SPECIAL_TYPE_PANELS: readonly SpecialTypeSettingsPanel[] = [
  { id: "evidence", nodeType: "EvidenceRecord", Panel: EvidenceFieldsTab },
  { id: "paper", nodeType: "Paper", Panel: PaperTypePanel },
];

/** 关系面板也使用独立描述，扩展可以补充具有专门行为的关系。 */
export interface SpecialRelationSettingsPanel {
  id: RelationType;
  Panel: () => ReactNode;
}
export const SPECIAL_RELATION_PANELS: readonly SpecialRelationSettingsPanel[] = [
  { id: "contains", Panel: () => <RelationsTab relation="contains" /> },
  { id: "cites", Panel: () => <RelationsTab relation="cites" /> },
];

/** 功能开关总表：由功能注册表生成，关掉后所有入口一起消失，数据保留。 */
/**
 * 插件列表。基础功能（节点、关系、画布、目录）固定存在；其余功能都是插件：
 * 内置插件可以关闭不能删除，外部插件（类型和关系的清单文件）可以导入、关闭、导出、删除。
 */
function PluginsTab(props: {
  selectedId?: string;
  onSelect: (id: string) => void;
}): ReactNode {
  const { settings, update, reload } = useSettings();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const plugins = pluginList(settings);
  const selected =
    plugins.find((plugin) => plugin.id === props.selectedId) ?? plugins[0];
  const labelOf = (plugin: (typeof plugins)[number]) =>
    plugin.manifest?.name ?? t(`feature-${plugin.id}`);
  const descriptionOf = (plugin: (typeof plugins)[number]) =>
    plugin.manifest?.description ?? t(`feature-${plugin.id}-desc`);
  const install = () => {
    setMessage(null);
    void call("installPluginFromFile")
      .then(async (result) => {
        if (!result) return;
        await reload();
        props.onSelect(result.id);
        setMessage({
          ok: true,
          text:
            result.id === "plugin-settings"
              ? t("settings-plugins-imported")
              : t(
                  result.replaced
                    ? "settings-plugin-updated"
                    : "settings-plugin-installed",
                  { name: result.name },
                ),
        });
      })
      .catch((error) => setMessage({ ok: false, text: describeError(error) }));
  };
  return (
    <SettingsCatalogLayout
      testId="settings-features"
      sidebar={
        <>
          {([
            ["builtin", plugins.filter((plugin) => plugin.builtin)],
            ["external", plugins.filter((plugin) => !plugin.builtin)],
          ] as const).map(([kind, items]) => (
            <section key={kind} data-testid={`plugins-group-${kind}`}>
              <h3>{t(`settings-catalog-${kind}-plugins`)}</h3>
              {items.length === 0 && kind === "external" ? (
                <p className="rg-muted">{t("settings-catalog-external-empty")}</p>
              ) : (
                items.map((plugin) => (
                  <button
                    key={plugin.id}
                    type="button"
                    className={`rg-settings-row${selected?.id === plugin.id ? " is-selected" : ""}`}
                    data-testid={`settings-select-plugin-${plugin.id}`}
                    aria-pressed={selected?.id === plugin.id}
                    onClick={() => props.onSelect(plugin.id)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      props.onSelect(plugin.id);
                      setMenu({ x: event.clientX, y: event.clientY, id: plugin.id });
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      width: "100%",
                      padding: 8,
                      textAlign: "left",
                      borderColor: "transparent",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 8,
                        height: 8,
                        flex: "none",
                        borderRadius: "50%",
                        background: plugin.on ? "var(--rg-accent)" : "var(--rg-muted)",
                      }}
                    />
                    <span style={{ flex: 1 }}>{labelOf(plugin)}</span>
                    <small>{t(plugin.builtin ? "settings-plugin-builtin" : "settings-plugin-external")}</small>
                  </button>
                ))
              )}
            </section>
          ))}
          <div
            data-testid="settings-catalog-actions-usage"
            style={{
              marginTop: 12,
              paddingTop: 12,
              borderTop: "1px solid var(--rg-border)",
            }}
          >
            <div className="rg-card-row">
              <button type="button" data-testid="plugin-install" onClick={install}>
                {t("settings-plugins-import")}
              </button>
              <button
                type="button"
                data-testid="plugins-export"
                onClick={() => {
                  setMessage(null);
                  void call("exportPluginsToFile")
                    .then(({ path }) => {
                      if (path)
                        setMessage({
                          ok: true,
                          text: t("settings-types-exported", { path }),
                        });
                    })
                    .catch((error) =>
                      setMessage({ ok: false, text: describeError(error) }),
                    );
                }}
              >
                {t("settings-plugins-export")}
              </button>
            </div>
            <Hint>{t("settings-plugins-transfer-note")}</Hint>
          </div>
        </>
      }
    >
      {message && (
        <p
          className={`rg-banner ${message.ok ? "rg-banner-success" : "rg-banner-error"}`}
          data-testid="plugin-message"
        >
          {message.text}
        </p>
      )}
      {selected && (
        <div className="rg-section" data-testid={`plugin-${selected.id}`}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <h3 style={{ margin: 0 }}>{labelOf(selected)}</h3>
            <small
              className="rg-muted"
              style={{
                border: "1px solid var(--rg-border)",
                borderRadius: 4,
                padding: "0 4px",
              }}
            >
              {t(
                selected.builtin
                  ? "settings-plugin-builtin"
                  : "settings-plugin-external",
              )}
            </small>
            {selected.manifest?.version && (
              <small className="rg-muted">v{selected.manifest.version}</small>
            )}
            {selected.manifest?.author && (
              <small className="rg-muted">· {selected.manifest.author}</small>
            )}
          </div>
          <Hint>{descriptionOf(selected)}</Hint>
          <SettingOption
            id={`feature-${selected.id}`}
            value={selected.on}
            defaultValue={featureOn(DEFAULT_SETTINGS, selected.id)}
            onReset={() =>
              update(
                setFeature(
                  settings,
                  selected.id,
                  featureOn(DEFAULT_SETTINGS, selected.id),
                ),
              )
            }
          >
            <Checkbox
              label={t("settings-plugin-enabled")}
              testId={`feature-${selected.id}`}
              checked={selected.on}
              onChange={(on) => update(setFeature(settings, selected.id, on))}
            />
          </SettingOption>
          {selected.id === "shortcut-tools" && selected.on && <QuickShortcutSettings />}
          {selected.id === "mouse-gestures" && selected.on && <>
      <SelectField label={t("settings-gesture-slots")} testId="gesture-slots" value={String(settings.canvas.gestureSlots)} options={[2,4,8].map(n=>({value:String(n),label:String(n)}))}
        onChange={value=>update({...settings,canvas:{...settings.canvas,gestureSlots:Number(value) as 2|4|8}})}/>
      <Hint>{t("settings-gesture-note")}</Hint>
          </>}
          {selected.id === "root" && selected.on && <RootSettings />}
          {selected.id === "paper" && selected.on && (
            <>
            <SettingOption id="show-paper-counts">
              <Checkbox
                label={t("settings-show-paper-counts")}
                testId="show-paper-counts"
                checked={settings.showPaperCounts}
                onChange={(showPaperCounts) => update({ ...settings, showPaperCounts })}
              />
            </SettingOption>
            <SettingOption id="inherit-sources">
              <Checkbox
                label={t("settings-inherit-sources")}
                testId="inherit-sources"
                checked={settings.inheritSources}
                onChange={(inheritSources) => update({ ...settings, inheritSources })}
              />
              <Hint>{t("settings-inherit-sources-note")}</Hint>
            </SettingOption>
            </>
          )}
          {selected.manifest && (
            <Hint>
              {t("settings-plugin-contents", {
                types: selected.manifest.nodeTypes.length,
                relations: selected.manifest.relations.length,
              })}
              {[...selected.manifest.nodeTypes, ...selected.manifest.relations].length > 0 &&
                "：" +
                  [...selected.manifest.nodeTypes, ...selected.manifest.relations]
                    .map((def) => def.label)
                    .join("、")}
            </Hint>
          )}
          {selected.removable ? (
            <>
              <div className="rg-card-row">
                <button
                  type="button"
                  data-testid={`plugin-export-${selected.id}`}
                  onClick={() => {
                    setMessage(null);
                    void call("exportPluginToFile", { id: selected.id })
                      .then(({ path }) => {
                        if (path)
                          setMessage({
                            ok: true,
                            text: t("settings-types-exported", { path }),
                          });
                      })
                      .catch((error) =>
                        setMessage({ ok: false, text: describeError(error) }),
                      );
                  }}
                >
                  {t("settings-plugin-export")}
                </button>
              </div>
              <Hint>{t("settings-plugin-delete-note")}</Hint>
            </>
          ) : (
            <Hint>{t("settings-plugin-builtin-note")}</Hint>
          )}
          <Hint>{t("settings-plugins-note")}</Hint>
          <Hint>{t("settings-plugins-core")}</Hint>
        </div>
      )}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            {
              id: "plugin-delete",
              label: t("settings-plugin-remove"),
              danger: true,
              disabled: !plugins.find((plugin) => plugin.id === menu.id)?.removable,
              onSelect: () => {
                const plugin = plugins.find((item) => item.id === menu.id);
                if (!plugin?.removable) return;
                update(removePlugin(settings, plugin.id));
              },
            },
          ]}
        />
      )}
    </SettingsCatalogLayout>
  );
}


/** 文献与证据插件专属的悬停预览，沿用原配置以兼容已有偏好。 */
function PaperHoverSettings(): ReactNode {
  const { settings, update } = useSettings();
  return (
      <SettingOption id="dev-hover-preview">
        <SelectField<HoverPreview>
          label={t("settings-dev-hover-preview")}
          value={settings.dev.hoverPreview}
          testId="dev-hover-preview"
          options={HOVER_PREVIEWS.map((mode) => ({
            value: mode,
            label: t(`settings-hover-preview-${mode}`),
          }))}
          onChange={(hoverPreview) =>
            update({ ...settings, dev: { ...settings.dev, hoverPreview } })
          }
        />
      </SettingOption>
  );
}

function PaperTypePanel(): ReactNode {
  return (
    <div className="rg-section" data-testid="settings-paper">
      <Hint>{t("settings-paper-note")}</Hint>
    </div>
  );
}

function ShortcutTable<Action extends string>({
  sections, bindings, defaults, isConflict, readKey, recordingLabel, onChange,
}: {
  sections: readonly { label?: string; actions: readonly Action[] }[];
  bindings: Record<Action, string>;
  defaults: Record<Action, string>;
  isConflict: (action: Action) => boolean;
  readKey: (event: KeyboardEvent) => string | null | undefined;
  recordingLabel: string;
  onChange: (action: Action, key: string) => void;
}): ReactNode {
  const [recording, setRecording] = useState<Action | null>(null);
  const record = (event: ReactKeyboardEvent, action: Action) => {
    if (recording !== action) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setRecording(null);
      return;
    }
    if (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const key = readKey(event.nativeEvent);
    if (!key) return;
    onChange(action, key);
    setRecording(null);
  };
  return (
    <table className="rg-shortcuts">
      {sections.map(({ label, actions }, index) => (
        <tbody key={index}>
          {label && <tr><th className="rg-shortcut-group" colSpan={3} scope="rowgroup">{label}</th></tr>}
          {actions.map((action) => {
            const combo = bindings[action];
            const changed = combo !== defaults[action];
            const clash = isConflict(action);
            return (
              <tr key={action} className={clash ? "is-conflict" : undefined}>
                <th scope="row">
                  {t(`shortcut-${action}`)}
                  {changed && (
                    // 和其他设置项一样的“已修改”小蓝点。
                    <span
                      title={t("settings-option-modified")}
                      style={{
                        display: "inline-block",
                        width: 10,
                        height: 10,
                        marginInlineStart: 6,
                        borderRadius: "50%",
                        background: "var(--rg-accent)",
                        verticalAlign: "middle",
                      }}
                    />
                  )}
                </th>
                <td>
                  <button
                    type="button"
                    className={`rg-key ${recording === action ? "is-recording" : ""}`}
                    data-testid={`shortcut-${action}`}
                    onClick={() => setRecording(recording === action ? null : action)}
                    onBlur={() =>
                      setRecording((current) => (current === action ? null : current))
                    }
                    onKeyDown={(event) => record(event, action)}
                  >
                    {recording === action
                      ? recordingLabel
                      : combo || t("settings-shortcut-none")}
                  </button>
                  {clash && (
                    <span
                      className="rg-danger-text"
                      data-testid={`shortcut-conflict-${action}`}
                    >
                      {t("settings-shortcut-conflict")}
                    </span>
                  )}
                </td>
                <td className="rg-shortcut-actions">
                  <button
                    type="button"
                    className="rg-ghost"
                    data-testid={`shortcut-clear-${action}`}
                    disabled={!combo}
                    onClick={() => onChange(action, "")}
                  >
                    {t("settings-shortcut-clear")}
                  </button>
                  <button
                    type="button"
                    className="rg-ghost"
                    data-testid={`shortcut-reset-${action}`}
                    disabled={!changed}
                    onClick={() => onChange(action, defaults[action])}
                  >
                    {t("settings-shortcut-default")}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}

function ShortcutsTab(): ReactNode {
  const { settings, update } = useSettings();
  const bindings = settings.shortcuts;
  const clashes = conflicts(bindings);
  return (
    <div className="rg-section" data-testid="settings-shortcuts">
      <Hint>{t("settings-shortcuts-note")}</Hint>
      <ShortcutTable
        sections={[{ actions: SHORTCUT_ACTIONS }]}
        bindings={bindings}
        defaults={DEFAULT_SHORTCUTS}
        readKey={shortcutOf}
        recordingLabel={t("settings-shortcut-recording")}
        isConflict={(action) => clashes.has(bindings[action])}
        onChange={(action, combo) => update({ ...settings, shortcuts: { ...bindings, [action]: combo } })}
      />
      <div className="rg-card-row">
        <button
          type="button"
          data-testid="shortcuts-reset"
          onClick={() => update({ ...settings, shortcuts: DEFAULT_SHORTCUTS })}
        >
          {t("settings-shortcuts-reset")}
        </button>
      </div>
    </div>
  );
}

function QuickShortcutSettings(): ReactNode {
  const { settings, update } = useSettings();
  const bindings = settings.quickShortcuts;
  const clashes = quickShortcutConflicts(bindings);
  return (
    <section className="rg-section rg-quick-shortcuts" data-testid="settings-quick-shortcuts">
      <h3>{t("settings-tab-shortcuts")}</h3>
      <Hint>{t("settings-quick-shortcuts-note")}</Hint>
      <QuickShortcutOrder />
      <ShortcutTable<QuickShortcutAction>
        sections={[
          { label: t("settings-quick-menu"), actions: QUICK_MENU_ACTIONS },
          { label: t("settings-quick-create"), actions: QUICK_CREATION_ACTIONS },
          { label: t("settings-quick-confirm-back"), actions: ["dialogConfirm", "back"] },
        ]}
        bindings={bindings}
        defaults={DEFAULT_QUICK_SHORTCUTS}
        readKey={quickShortcutKey}
        recordingLabel={t("settings-quick-recording")}
        isConflict={(action) => clashes.has(action)}
        onChange={(action, key) => update({ ...settings, quickShortcuts: { ...bindings, [action]: key } })}
      />
      <div className="rg-card-row">
        <button
          type="button"
          data-testid="quick-shortcuts-reset"
          disabled={QUICK_SHORTCUT_ACTIONS.every((action) => bindings[action] === DEFAULT_QUICK_SHORTCUTS[action])}
          onClick={() => update({ ...settings, quickShortcuts: DEFAULT_QUICK_SHORTCUTS })}
        >
          {t("settings-quick-reset-letters")}
        </button>
      </div>
    </section>
  );
}

function Checkbox(props: {
  label: string;
  checked: boolean;
  testId: string;
  onChange: (checked: boolean) => void;
}): ReactNode {
  return (
    <label className="rg-check">
      <input
        type="checkbox"
        checked={props.checked}
        data-testid={props.testId}
        onChange={(event) => props.onChange(event.target.checked)}
      />
      <span>{props.label}</span>
    </label>
  );
}

function Slider(props: {
  label: string;
  value: number;
  range: { min: number; max: number; step: number };
  testId: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}): ReactNode {
  return (
    <label className="rg-field">
      <span>{props.label}</span>
      <input
        type="range"
        min={props.range.min}
        max={props.range.max}
        step={props.range.step}
        value={props.value}
        disabled={props.disabled}
        data-testid={props.testId}
        onChange={(event) => props.onChange(Number(event.target.value))}
      />
    </label>
  );
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

function AiTab(): ReactNode {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = (action: Promise<AiStatus>) => {
    setError(null);
    action.then(setStatus).catch((e) => setError(describeError(e)));
  };
  useEffect(() => run(call("getAiStatus")), []);

  if (!status) return error ? <p className="rg-banner rg-banner-error">{error}</p> : null;
  return (
    <div className="rg-section" data-testid="settings-ai">
      <p
        className={`rg-banner ${status.connected ? "rg-banner-success" : ""}`}
        data-testid="ai-status"
        data-connected={String(status.connected)}
      >
        {t(
          status.connected ? "settings-status-connected" : "settings-status-disconnected",
        )}
      </p>
      {error && <p className="rg-banner rg-banner-error">{error}</p>}
      <div className="rg-card-row">
        {status.connected ? (
          <>
            <button
              type="button"
              data-testid="ai-open-folder"
              onClick={() => {
                void call("revealFolder", { folder: "ai" }).catch((e) =>
                  setError(describeError(e)),
                );
              }}
            >
              {t("settings-ai-open-folder")}
            </button>
            <button
              type="button"
              className="rg-danger"
              data-testid="ai-disconnect"
              onBlur={() => setConfirming(false)}
              onClick={() => {
                if (!confirming) {
                  setConfirming(true);
                  return;
                }
                setConfirming(false);
                run(call("disconnectAi"));
              }}
            >
              {t(
                confirming ? "settings-ai-confirm-disconnect" : "settings-ai-disconnect",
              )}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="rg-primary"
            data-testid="ai-connect"
            onClick={() => run(call("connectAi"))}
          >
            {t("settings-ai-connect")}
          </button>
        )}
      </div>
      {status.connected && <Hint>{t("settings-ai-guide")}</Hint>}
      <dl className="rg-info">
        <dt>{t("settings-ai-url")}</dt>
        <dd data-testid="ai-url">
          <code>{status.url ?? t("settings-ai-url-missing")}</code>
        </dd>
        <dt>{t("settings-ai-folder")}</dt>
        <dd>
          <code>{status.folder}</code>
        </dd>
      </dl>
      <h3>{t("settings-ai-clients")}</h3>
      {status.clients.length === 0 ? (
        <p className="rg-muted" data-testid="ai-clients-empty">
          {t("settings-ai-clients-empty")}
        </p>
      ) : (
        <ul className="rg-client-list" data-testid="ai-clients">
          {status.clients.map((client) => (
            <li key={client.name}>
              <strong>{client.name}</strong>
              {client.version && <span className="rg-muted"> {client.version}</span>}
              <div className="rg-muted">
                {t("settings-ai-client-time", {
                  time: new Date(client.lastSeen).toLocaleString(),
                })}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Hint>{t("settings-ai-clients-note")}</Hint>
    </div>
  );
}

function FocusTab(): ReactNode {
  const { settings, update } = useSettings();
  const focus = settings.focus;
  const patch = (next: Partial<WorkbenchSettings["focus"]>) =>
    update({ ...settings, focus: { ...focus, ...next } });
  const off = !focus.enabled;
  const levels: (number | undefined)[] = [
    ...Array.from({ length: focus.fadeDistance + 1 }, (_, level) => level),
    undefined,
  ];
  return (
    <div className="rg-section" data-testid="settings-focus">
      <SettingOption id="focus-enabled">
        <Checkbox
          label={t("settings-focus-enabled")}
          checked={focus.enabled}
          testId="focus-enabled"
          onChange={(enabled) => patch({ enabled })}
        />
      </SettingOption>
      <SettingOption id="focus-distance">
        <Slider
          label={t("settings-focus-distance", { value: focus.fadeDistance })}
          value={focus.fadeDistance}
          range={SETTING_RANGES.fadeDistance}
          testId="focus-distance"
          disabled={off}
          onChange={(fadeDistance) => patch({ fadeDistance })}
        />
      </SettingOption>
      <SettingOption id="focus-opacity">
        <Slider
          label={t("settings-focus-opacity", { value: percent(focus.minOpacity) })}
          value={focus.minOpacity}
          range={SETTING_RANGES.minOpacity}
          testId="focus-opacity"
          disabled={off}
          onChange={(minOpacity) => patch({ minOpacity })}
        />
      </SettingOption>
      <SettingOption id="focus-saturation">
        <Slider
          label={t("settings-focus-saturation", { value: percent(focus.minSaturation) })}
          value={focus.minSaturation}
          range={SETTING_RANGES.minSaturation}
          testId="focus-saturation"
          disabled={off}
          onChange={(minSaturation) => patch({ minSaturation })}
        />
      </SettingOption>
      <SettingOption id="focus-brightness">
        <Slider
          label={t("settings-focus-brightness", { value: percent(focus.minBrightness) })}
          value={focus.minBrightness}
          range={SETTING_RANGES.minBrightness}
          testId="focus-brightness"
          disabled={off}
          onChange={(minBrightness) => patch({ minBrightness })}
        />
      </SettingOption>
      <h3>
        {t("settings-focus-preview")}
      </h3>
      <div
        className="rg-focus-preview"
        data-testid="focus-preview"
      >
        {levels.map((level) => {
          const dim = off && level !== undefined ? null : dimFor(level, focus);
          return (
            <div
              key={level ?? "none"}
              className="rg-node rg-sample-node"
              style={{
                ...typeColorStyle(SAMPLE_NODE_COLOR),
                ...(dim && !off ? { opacity: dim.opacity, filter: dimFilter(dim) } : {}),
              }}
            >
              {level === undefined
                ? t("settings-focus-preview-none")
                : level === 0
                  ? t("settings-focus-preview-selected")
                  : t("settings-focus-preview-level", { value: level })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 外观页的一组选项：带标题的卡片，组内选项上下排、间距一致。 */
function OptionGroup(props: {
  title: string;
  testId?: string;
  children: ReactNode;
}): ReactNode {
  return (
    <div
      className="rg-section"
      data-testid={props.testId}
      aria-label={props.title}
    >
      {props.children}
    </div>
  );
}

type AppearanceGroup = "edges" | "nodes" | "canvas" | "user" | "focus";

/** 外观：左侧选分组，右侧只显示这一组，和节点、关系页保持一致。 */
function AppearanceTab(props: {
  selectedGroup: AppearanceGroup;
  onSelectGroup: (group: AppearanceGroup) => void;
}): ReactNode {
  const { settings, update, defaultUserName } = useSettings();
  const canvas = settings.canvas;
  const patch = (next: Partial<WorkbenchSettings["canvas"]>) =>
    update({ ...settings, canvas: { ...canvas, ...next } });
  return (
    <SettingsGroupCatalog
      testId="settings-canvas"
      heading={t("settings-catalog-sections")}
      selected={props.selectedGroup}
      onSelect={props.onSelectGroup}
      groups={[
        {
          id: "edges",
          label: t("settings-group-edges"),
          content: (
            <OptionGroup
              title={t("settings-group-edges")}
              testId="settings-edges-group"
            >
        <EdgeSample />
        <SettingOption id="canvas-edge-style">
          <SelectField<EdgeStyle>
            label={t("settings-canvas-edge-style")}
            value={canvas.edgeStyle}
            testId="canvas-edge-style"
            options={EDGE_STYLES.map((style) => ({
              value: style,
              label: t(`settings-edge-style-${style}`),
            }))}
            onChange={(edgeStyle) => patch({ edgeStyle })}
          />
        </SettingOption>
        <SettingOption id="canvas-edge-response">
          <SelectField<EdgeResponse>
            label={t("settings-canvas-edge-response")}
            value={canvas.edgeResponse}
            testId="canvas-edge-response"
            options={EDGE_RESPONSES.map((response) => ({
              value: response,
              label: t(`settings-edge-response-${response}`),
            }))}
            onChange={(edgeResponse) => patch({ edgeResponse })}
          />
          <Hint>{t("settings-canvas-edge-response-note")}</Hint>
        </SettingOption>
        {canvas.edgeStyle === "bezier" && (
          <SettingOption id="canvas-curvature">
            <Slider
              label={t("settings-canvas-curvature", {
                value: Math.round(canvas.curvature * 100),
              })}
              value={canvas.curvature}
              range={SETTING_RANGES.curvature}
              testId="canvas-curvature"
              onChange={(curvature) => patch({ curvature })}
            />
          </SettingOption>
        )}
        <SettingOption id="canvas-edge-width">
          <Slider
            label={t("settings-canvas-edge-width", { value: canvas.edgeWidth })}
            value={canvas.edgeWidth}
            range={SETTING_RANGES.edgeWidth}
            testId="canvas-edge-width"
            onChange={(edgeWidth) => patch({ edgeWidth })}
          />
        </SettingOption>
        <SettingOption id="canvas-labels">
          <Checkbox
            label={t("settings-canvas-labels")}
            checked={canvas.edgeLabels}
            testId="canvas-labels"
            onChange={(edgeLabels) => patch({ edgeLabels })}
          />
        </SettingOption>
        <SettingOption id="canvas-avoid-nodes">
          <Checkbox
            label={t("settings-canvas-avoid-nodes")}
            checked={canvas.avoidNodes}
            testId="canvas-avoid-nodes"
            onChange={(avoidNodes) => patch({ avoidNodes })}
          />
          <Hint>{t("settings-canvas-avoid-nodes-note")}</Hint>
        </SettingOption>
        <SettingOption id="canvas-bundle">
          <Checkbox
            label={t("settings-canvas-bundle")}
            checked={canvas.bundleEdges}
            testId="canvas-bundle"
            onChange={(bundleEdges) => patch({ bundleEdges })}
          />
          <Hint>{t("settings-canvas-bundle-note")}</Hint>
        </SettingOption>
            </OptionGroup>
          ),
        },
        {
          id: "nodes",
          label: t("settings-group-nodes"),
          content: (
            <OptionGroup
              title={t("settings-group-nodes")}
              testId="settings-appearance-nodes-group"
            >
        <NodeSample />
        <SettingOption id="canvas-connection-hit-area">
          <SelectField<"point" | "edge">
            label={t("settings-connection-hit-area")}
            value={canvas.connectionHitArea}
            testId="canvas-connection-hit-area"
            options={[
              { value: "point", label: t("settings-connection-hit-area-point") },
              { value: "edge", label: t("settings-connection-hit-area-edge") },
            ]}
            onChange={(connectionHitArea) => patch({ connectionHitArea })}
          />
          <Hint>{t("settings-connection-hit-area-note")}</Hint>
        </SettingOption>
        <SettingOption id="canvas-node-color-style">
          <SelectField<NodeColorStyle>
            label={t("settings-canvas-node-color-style")}
            value={canvas.nodeColorStyle}
            testId="canvas-node-color-style"
            options={NODE_COLOR_STYLES.map((style) => ({
              value: style,
              label: t(`settings-node-color-style-${style}`),
            }))}
            onChange={(nodeColorStyle) => patch({ nodeColorStyle })}
          />
        </SettingOption>
        <SettingOption id="canvas-node-color-width">
          <Slider
            label={t("settings-canvas-node-color-width", {
              value: canvas.nodeColorWidth,
            })}
            value={canvas.nodeColorWidth}
            range={SETTING_RANGES.nodeColorWidth}
            testId="canvas-node-color-width"
            onChange={(nodeColorWidth) => patch({ nodeColorWidth })}
          />
          <Hint>{t("settings-canvas-node-color-width-note")}</Hint>
        </SettingOption>
        <SettingOption id="canvas-segment-width">
          <Slider
            label={t("settings-canvas-segment-width", { value: canvas.segmentWidth })}
            value={canvas.segmentWidth}
            range={SETTING_RANGES.segmentWidth}
            testId="canvas-segment-width"
            onChange={(segmentWidth) => patch({ segmentWidth })}
          />
        </SettingOption>
        <SettingOption id="canvas-segment-gap">
          <Slider
            label={t("settings-canvas-segment-gap", { value: canvas.segmentGap })}
            value={canvas.segmentGap}
            range={SETTING_RANGES.segmentGap}
            testId="canvas-segment-gap"
            onChange={(segmentGap) => patch({ segmentGap })}
          />
        </SettingOption>
        <SettingOption id="canvas-editor-badge">
          <SelectField<EditorBadge>
            label={t("settings-canvas-editor-badge")}
            value={canvas.editorBadge}
            testId="canvas-editor-badge"
            options={EDITOR_BADGES.map((badge) => ({
              value: badge,
              label: t(`settings-editor-badge-${badge}`),
            }))}
            onChange={(editorBadge) => patch({ editorBadge })}
          />
        </SettingOption>
            </OptionGroup>
          ),
        },
        {
          id: "focus",
          label: t("settings-tab-focus"),
          content: (
            <OptionGroup title={t("settings-tab-focus")} testId="settings-focus-group">
              <FocusTab />
            </OptionGroup>
          ),
        },
        {
          id: "canvas",
          label: t("settings-group-canvas"),
          content: (
            <OptionGroup
              title={t("settings-group-canvas")}
              testId="settings-canvas-group"
            >
        <SettingOption id="canvas-direction">
          <SelectField<DefaultDirection>
            label={t("settings-canvas-direction")}
            value={canvas.defaultDirection}
            testId="canvas-direction"
            options={DEFAULT_DIRECTIONS.map((direction) => ({
              value: direction,
              label: t(`layout-mode-${direction}`),
            }))}
            onChange={(defaultDirection) => patch({ defaultDirection })}
          />
        </SettingOption>
        <SettingOption id="canvas-grid-gap">
          <Slider
            label={t("settings-canvas-grid-gap", { value: canvas.gridGap })}
            value={canvas.gridGap}
            range={SETTING_RANGES.gridGap}
            testId="canvas-grid-gap"
            onChange={(gridGap) => patch({ gridGap })}
          />
        </SettingOption>
        <SettingOption id="canvas-grid-size">
          <Slider
            label={t("settings-canvas-grid-size", { value: canvas.gridSize })}
            value={canvas.gridSize}
            range={SETTING_RANGES.gridSize}
            testId="canvas-grid-size"
            onChange={(gridSize) => patch({ gridSize })}
          />
        </SettingOption>
        <SettingOption id="canvas-background-color">
          <label className="rg-field">
            <span>{t("settings-canvas-background-color")}</span>
            <input
              type="color"
              aria-label={t("settings-canvas-background-color")}
              value={canvas.backgroundColor || "#ffffff"}
              data-testid="canvas-background-color"
              onChange={(event) => patch({ backgroundColor: event.target.value })}
            />
          </label>
          <button
            type="button"
            data-testid="canvas-background-color-auto"
            disabled={!canvas.backgroundColor}
            onClick={() => patch({ backgroundColor: "" })}
          >
            {t("settings-canvas-theme-auto")}
          </button>
          {!canvas.backgroundColor && <Hint>{t("settings-canvas-theme-auto")}</Hint>}
        </SettingOption>
        <SettingOption id="canvas-grid-color">
          <label className="rg-field">
            <span>{t("settings-canvas-grid-color")}</span>
            <input
              type="color"
              aria-label={t("settings-canvas-grid-color")}
              value={canvas.gridColor || "#cccccc"}
              data-testid="canvas-grid-color"
              onChange={(event) => patch({ gridColor: event.target.value })}
            />
          </label>
          <button
            type="button"
            data-testid="canvas-grid-color-auto"
            disabled={!canvas.gridColor}
            onClick={() => patch({ gridColor: "" })}
          >
            {t("settings-canvas-theme-auto")}
          </button>
          {!canvas.gridColor && <Hint>{t("settings-canvas-theme-auto")}</Hint>}
        </SettingOption>
        <SettingOption id="canvas-minimap">
          <Checkbox
            label={t("settings-canvas-minimap")}
            checked={canvas.minimap}
            testId="canvas-minimap"
            onChange={(minimap) => patch({ minimap })}
          />
        </SettingOption>
            </OptionGroup>
          ),
        },
        {
          id: "user",
          label: t("settings-group-user"),
          content: (
            <OptionGroup
              title={t("settings-group-user")}
              testId="settings-user-group"
            >
        <SettingOption id="user-name">
          <TextField
            label={t("settings-user-name")}
            value={settings.user.name}
            placeholder={defaultUserName || t("editor-you")}
            testId="user-name"
            onCommit={(name) =>
              update({ ...settings, user: { name: name.trim().slice(0, USER_NAME_LIMIT) } })
            }
          />
          <Hint>{t("settings-user-name-note")}</Hint>
        </SettingOption>
            </OptionGroup>
          ),
        },
      ]}
    />
  );
}

/** 类型卡片排成网格：名字短时一行放几张，窗口窄时自动变成一列。写在行内，不依赖样式表。 */
const TYPE_GRID_STYLE = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))",
  gap: 6,
  alignItems: "start",
} as const;

/**
 * 类型和关系共用的卡片：收起时一行只有颜色、名称和右侧的数量、小箭头；
 * 点箭头展开说明（给 AI 看）和其余设置。
 */
function TypeCard(props: {
  testKey: string;
  defaultOpen?: boolean;
  color: string;
  colorTestId: string;
  onColor: (color: string) => void;
  name: string;
  namePlaceholder?: string;
  nameTestId: string;
  onName: (name: string) => void;
  meta?: ReactNode;
  children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(props.defaultOpen ?? false);
  return (
    <div
      className={`rg-card rg-type-card${open ? " is-open" : ""}`}
      data-testid={`type-card-${props.testKey}`}
      // 展开后占满一整行，说明框有足够的宽度。
      style={{
        ...typeColorStyle(props.color),
        margin: 0,
        ...(open ? { gridColumn: "1 / -1" } : {}),
      }}
    >
      {/* 布局写在行内：开发时样式表可能还是旧的，这一行不能散开。 */}
      <div
        className="rg-type-detail-head"
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "stretch",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <SettingOption
            id={props.colorTestId}
            path={
              props.testKey.startsWith("relation-")
                ? `colors.relations.${props.testKey.slice(9)}`
                : isBuiltinNodeType(props.testKey)
                  ? `colors.nodeTypes.${props.testKey}`
                  : undefined
            }
          >
            <label className="rg-field" style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span>{t("settings-types-color")}</span>
              <input
                type="color"
                value={props.color}
                aria-label={t("settings-types-color")}
                data-testid={props.colorTestId}
                style={{ flex: "none", width: 28, height: 22, padding: 0 }}
                onChange={(event) => props.onColor(event.target.value)}
              />
            </label>
          </SettingOption>
        </div>
        <SettingOption
          id={props.nameTestId}
          path={
            props.testKey.startsWith("relation-")
              ? `relations.labels.${props.testKey.slice(9)}`
              : isBuiltinNodeType(props.testKey)
                ? `nodeTypes.labels.${props.testKey}`
                : undefined
          }
        >
          {" "}
          <TextField
            label={t("settings-types-name")}
            value={props.name}
            placeholder={props.namePlaceholder}
            testId={props.nameTestId}
            onCommit={props.onName}
          />
        </SettingOption>
        {props.meta}
        {!props.defaultOpen && (
          <button
            type="button"
            className="rg-expand"
            style={{
              flex: "none",
              width: 26,
              padding: "2px 0",
              border: "none",
              background: "transparent",
            }}
            aria-expanded={open}
            title={t(open ? "settings-types-collapse" : "settings-types-expand")}
            data-testid={`expand-${props.testKey}`}
            onClick={() => setOpen(!open)}
          >
            <Caret open={open} />
          </button>
        )}
      </div>
      {open && (
        <div
          className="rg-type-card-body"
          style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}
        >
          {props.children}
        </div>
      )}
    </div>
  );
}

/**
 * 证据内容的形式。纯文本模式只有一段“发现”；字段模式下发现之外还有一组字段，
 * 每个字段可以是自由文本，也可以是从选项里选（比如证据等级）。
 */
function EvidenceFieldsTab(): ReactNode {
  const { settings, update } = useSettings();
  const config = settings.evidence;
  const patch = (next: Partial<WorkbenchSettings["evidence"]>) =>
    update({ ...settings, evidence: { ...config, ...next } });
  const patchField = (id: string, next: Partial<EvidenceFieldDef>) =>
    patch({ fields: config.fields.map((f) => (f.id === id ? { ...f, ...next } : f)) });
  const missingBuiltins = BUILTIN_EVIDENCE_FIELDS.filter(
    (id) => !config.fields.some((f) => f.id === id),
  );
  return (
    <div className="rg-section" data-testid="settings-evidence">
      <PaperHoverSettings />
      <Hint>{t("settings-evidence-note")}</Hint>
      <SettingOption id="evidence-mode">
        <SelectField<EvidenceMode>
          label={t("settings-evidence-mode")}
          value={config.mode}
          testId="evidence-mode"
          options={(["fields", "text"] as const).map((mode) => ({
            value: mode,
            label: t(`settings-evidence-mode-${mode}`),
          }))}
          onChange={(mode) => patch({ mode })}
        />
      </SettingOption>
      {config.mode === "fields" && (
        <>
          <div className="rg-type-grid" style={TYPE_GRID_STYLE}>
            {config.fields.map((field) => (
              <EvidenceFieldCard
                key={field.id}
                field={field}
                onChange={(next) => patchField(field.id, next)}
                onDelete={() =>
                  patch({ fields: config.fields.filter((f) => f.id !== field.id) })
                }
              />
            ))}
          </div>
          <div className="rg-card-row">
            <button
              type="button"
              data-testid="evidence-field-add"
              disabled={config.fields.length >= MAX_EVIDENCE_FIELDS}
              onClick={() =>
                patch({
                  fields: [
                    ...config.fields,
                    {
                      id: newFieldId(config.fields.map((f) => f.id)),
                      label: t("settings-evidence-new-field", {
                        count: config.fields.length + 1,
                      }),
                      kind: "text",
                      options: [],
                      description: "",
                    },
                  ],
                })
              }
            >
              {t("settings-evidence-add")}
            </button>
            {missingBuiltins.map((id) => (
              <button
                key={id}
                type="button"
                data-testid={`evidence-field-restore-${id}`}
                onClick={() =>
                  patch({
                    fields: [
                      ...config.fields,
                      DEFAULT_EVIDENCE_FIELDS.find((f) => f.id === id)!,
                    ],
                  })
                }
              >
                {t("settings-types-restore", { name: t(`evidence-field-${id}`) })}
              </button>
            ))}
            <button
              type="button"
              data-testid="evidence-fields-reset"
              onClick={() => patch(DEFAULT_SETTINGS.evidence)}
            >
              {t("settings-evidence-reset")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * “选择”字段的选项：一行一个，可以直接改名、删除，底部添加。
 * 重名和空名不保存（改成空名等于没改）。
 */
function OptionList(props: {
  fieldId: string;
  options: readonly string[];
  onChange: (options: string[]) => void;
}): ReactNode {
  const { fieldId, options, onChange } = props;
  const clean = (value: string) => value.trim().slice(0, FIELD_LABEL_LIMIT);
  const rename = (index: number, value: string) => {
    const name = clean(value);
    if (!name || options.some((o, i) => i !== index && o === name)) return;
    onChange(options.map((o, i) => (i === index ? name : o)));
  };
  const add = () => {
    if (options.length >= MAX_FIELD_OPTIONS) return;
    let n = options.length + 1;
    while (options.includes(t("settings-evidence-new-option", { count: n }))) n++;
    onChange([...options, t("settings-evidence-new-option", { count: n })]);
  };
  return (
    <div data-testid={`evidence-field-options-${fieldId}`}>
      <div style={{ fontSize: 11, color: "var(--rg-muted)", marginBottom: 2 }}>
        {t("settings-evidence-options")}
      </div>
      {options.length === 0 && (
        <div className="rg-muted" style={{ marginBottom: 4 }}>
          {t("settings-evidence-options-empty")}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {options.map((option, index) => (
          <div
            key={`${index}-${option}`}
            style={{ display: "flex", alignItems: "center", gap: 4 }}
          >
            <TextField
              label={t("settings-evidence-option-placeholder")}
              value={option}
              testId={`evidence-option-${fieldId}-${index}`}
              compact
              onCommit={(value) => rename(index, value)}
            />
            <button
              type="button"
              title={t("settings-evidence-option-delete")}
              aria-label={t("settings-evidence-option-delete")}
              data-testid={`evidence-option-delete-${fieldId}-${index}`}
              style={{ flex: "none", width: 26, padding: "2px 0" }}
              onClick={() => onChange(options.filter((_, i) => i !== index))}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        data-testid={`evidence-option-add-${fieldId}`}
        disabled={options.length >= MAX_FIELD_OPTIONS}
        style={{ marginTop: 4 }}
        onClick={add}
      >
        {t("settings-evidence-option-add")}
      </button>
    </div>
  );
}

function EvidenceFieldCard(props: {
  field: EvidenceFieldDef;
  onChange: (next: Partial<EvidenceFieldDef>) => void;
  onDelete: () => void;
}): ReactNode {
  const { field, onChange, onDelete } = props;
  const [open, setOpen] = useState(false);
  const builtin = isBuiltinEvidenceField(field.id);
  return (
    <div
      className="rg-card rg-type-card"
      data-testid={`evidence-field-${field.id}`}
      style={{ margin: 0, ...(open ? { gridColumn: "1 / -1" } : {}) }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <TextField
          label={t("settings-types-name")}
          value={field.label}
          placeholder={builtin ? t(`evidence-field-${field.id}`) : undefined}
          testId={`evidence-field-label-${field.id}`}
          compact
          onCommit={(label) => {
            const clean = label.trim().slice(0, FIELD_LABEL_LIMIT);
            if (clean || builtin) onChange({ label: clean });
          }}
        />
        <span className="rg-muted" style={{ flex: "none", whiteSpace: "nowrap" }}>
          {t(`settings-evidence-kind-${field.kind}`)}
        </span>
        <button
          type="button"
          aria-expanded={open}
          data-testid={`expand-evidence-field-${field.id}`}
          style={{
            flex: "none",
            width: 26,
            padding: "2px 0",
            border: "none",
            background: "transparent",
          }}
          onClick={() => setOpen(!open)}
        >
          <Caret open={open} />
        </button>
      </div>
      {open && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
          <SelectField<EvidenceFieldKind>
            label={t("settings-evidence-kind")}
            value={field.kind}
            testId={`evidence-field-kind-${field.id}`}
            options={(["text", "choice"] as const).map((kind) => ({
              value: kind,
              label: t(`settings-evidence-kind-${kind}`),
            }))}
            // 改成“选择”时先给一个选项：没有选项的选择字段读回来会变回文本。
            onChange={(kind) =>
              onChange(
                kind === "choice" && field.options.length === 0
                  ? { kind, options: [t("settings-evidence-new-option", { count: 1 })] }
                  : { kind },
              )
            }
          />
          {field.kind === "choice" && (
            <OptionList
              fieldId={field.id}
              options={field.options}
              onChange={(options) => onChange({ options })}
            />
          )}
          <TextField
            label={t("settings-evidence-field-description")}
            value={field.description}
            multiline
            testId={`evidence-field-description-${field.id}`}
            onCommit={(description) =>
              onChange({
                description: description.trim().slice(0, TYPE_DESCRIPTION_LIMIT),
              })
            }
          />
          <div className="rg-card-row">
            <button
              type="button"
              className="rg-danger rg-push-end"
              data-testid={`evidence-field-delete-${field.id}`}
              title={t("settings-evidence-delete-note")}
              onClick={onDelete}
            >
              {t("settings-types-delete")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 一种关系的详情。内置关系改名、改色、改说明存在 relations.labels/descriptions 和 colors.relations；
 * 自己加的关系直接改它的定义；插件带来的关系只读，要改就改插件文件。
 */
function RelationsTab(props: { relation: RelationType }): ReactNode {
  const { settings, update } = useSettings();
  const relations = useRelations();
  const config = settings.relations;
  const relation = props.relation;
  const builtin = isBuiltinRelationType(relation) ? relation : undefined;
  const own = config.custom.find((d) => d.id === relation);
  const plugin = !builtin && !own ? pluginOf(settings, relation) : undefined;
  const patchOwn = (next: Partial<CustomRelationDef>) =>
    update({
      ...settings,
      relations: {
        ...config,
        custom: config.custom.map((d) => (d.id === relation ? { ...d, ...next } : d)),
      },
    });
  const setText = (field: "labels" | "descriptions", value: string, limit: number) => {
    const clean = value.trim().slice(0, limit);
    if (!builtin) {
      if (own && (field === "descriptions" || clean))
        patchOwn(field === "labels" ? { label: clean } : { description: clean });
      return;
    }
    const next = { ...config[field] };
    if (clean) next[builtin] = clean;
    else delete next[builtin];
    update({ ...settings, relations: { ...config, [field]: next } });
  };
  return (
    <div className="rg-section" data-testid="settings-relations">
      {relation === "contains" && <Hint>{t("settings-relations-contains-note")}</Hint>}
      {relation === "cites" && <Hint>{t("settings-relations-cites-note")}</Hint>}
      {plugin ? (
        <>
          <p className="rg-muted" data-testid={`relation-plugin-${relation}`}>
            {t("settings-relation-from-plugin", { name: plugin.name })}
          </p>
          <Hint>{customRelationDef(settings, relation)?.description ?? ""}</Hint>
        </>
      ) : (
        <TypeCard
          testKey={`relation-${relation}`}
          color={relations.color(relation)}
          colorTestId={`color-relation-${relation}`}
          onColor={(color) =>
            builtin
              ? update({
                  ...settings,
                  colors: {
                    ...settings.colors,
                    relations: { ...settings.colors.relations, [builtin]: color },
                  },
                })
              : patchOwn({ color })
          }
          name={builtin ? (config.labels[builtin] ?? "") : (own?.label ?? "")}
          namePlaceholder={builtin ? t(`relation-${relation}`) : undefined}
          nameTestId={`relation-label-${relation}`}
          onName={(label) => setText("labels", label, TYPE_LABEL_LIMIT)}
          defaultOpen
        >
          <SettingOption
            id={`relation-description-${relation}`}
            path={builtin ? `relations.descriptions.${relation}` : undefined}
          >
            {" "}
            <TextField
              label={t(
                settings.dev.hideHints
                  ? "settings-types-description-short"
                  : "settings-types-description",
              )}
              value={builtin ? (config.descriptions[builtin] ?? "") : (own?.description ?? "")}
              multiline
              placeholder={builtin ? defaultRelationDescription(relation) : undefined}
              testId={`relation-description-${relation}`}
              onCommit={(description) =>
                setText("descriptions", description, TYPE_DESCRIPTION_LIMIT)
              }
            />
          </SettingOption>{" "}
          {/* 删除在左侧列表右键；这里只说明不能删的原因。 */}
          {FIXED_RELATIONS.includes(relation) && (
            <span className="rg-muted">{t("settings-relations-fixed")}</span>
          )}
        </TypeCard>
      )}
    </div>
  );
}

/** “根节点”插件的设置，只在插件启用时显示在它的卡片里。 */
function RootSettings(): ReactNode {
  const { settings, update } = useSettings();
  const types = useNodeTypes();
  return (
    <div className="rg-section" data-testid="settings-root-type" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <SettingOption id="root-auto-create">
        <Checkbox
          label={t("settings-root-auto-create")}
          checked={settings.rootAutoCreate}
          testId="root-auto-create"
          onChange={(rootAutoCreate) => update({ ...settings, rootAutoCreate })}
        />
      </SettingOption>
      <SettingOption id="root-type">
        <SelectField
          label={t("settings-root-type")}
          value={rootNodeType(settings)}
          testId="root-type"
          options={types.creatable.map((type) => ({ value: type, label: types.label(type) }))}
          onChange={(rootType) => update({ ...settings, rootType })}
        />
      </SettingOption>
      <Hint>{t("settings-root-type-note")}</Hint>
    </div>
  );
}

function TypeSchemeActions({kind}:{kind:"nodes"|"relations"}): ReactNode {
  const { reload } = useSettings();
  const [shareMessage, setShareMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  return (
    <div data-testid="settings-type-scheme-actions">
      {shareMessage && (
        <p
          className={`rg-banner ${shareMessage.ok ? "rg-banner-success" : "rg-banner-error"}`}
          data-testid="types-share-message"
        >
          {shareMessage.text}
        </p>
      )}
      <div className="rg-card-row">
        <button
          type="button"
          data-testid="types-export"
          onClick={() => {
            setShareMessage(null);
            void call("exportNodeTypesToFile",{kind})
              .then(({ path }) => {
                if (path)
                  setShareMessage({
                    ok: true,
                    text: t("settings-types-exported", { path }),
                  });
              })
              .catch((e) => setShareMessage({ ok: false, text: describeError(e) }));
          }}
        >
          {t(kind==="nodes"?"settings-nodes-export":"settings-relations-export")}
        </button>
        <button
          type="button"
          data-testid="types-import"
          onClick={() => {
            setShareMessage(null);
            void call("importNodeTypesFromFile",{kind})
              .then(async (result) => {
                if (!result) return;
                await reload();
                setShareMessage({ ok: true, text: t(kind==="nodes"?"settings-types-imported":"settings-relations-imported", result) });
              })
              .catch((e) => setShareMessage({ ok: false, text: describeError(e) }));
          }}
        >
          {t(kind==="nodes"?"settings-nodes-import":"settings-relations-import")}
        </button>
      </div>
      <Hint>{t(kind==="nodes"?"settings-nodes-share-note":"settings-relations-share-note")}</Hint>
    </div>
  );
}

function NodeTypesTab({
  selected,
}: {
  onUsage: () => void;
  selected: string;
}): ReactNode {
  const { settings, update } = useSettings();
  const types = useNodeTypes();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const config = settings.nodeTypes;

  useEffect(() => {
    void call("countNodesByType")
      .then(setCounts)
      .catch(() => undefined);
  }, []);

  const patchTypes = (next: Partial<WorkbenchSettings["nodeTypes"]>) =>
    update({ ...settings, nodeTypes: { ...config, ...next } });
  const setBuiltinColor = (type: BuiltinNodeType, color: string) =>
    update({
      ...settings,
      colors: {
        ...settings.colors,
        nodeTypes: { ...settings.colors.nodeTypes, [type]: color },
      },
    });
  const patchCustom = (id: string, next: Partial<CustomTypeDef>) =>
    patchTypes({
      custom: config.custom.map((def) => (def.id === id ? { ...def, ...next } : def)),
    });
  const usage = (type: string) => counts[type] ?? 0;

  return (
    <div className="rg-section" data-testid="settings-types">
      <Hint>{t("settings-types-note")}</Hint>
      {(["ordinary", "special"] as const).map((group) => (
        <div key={group}>
          <section data-testid={`type-detail-group-${group}`}>
            {group === "special" && <Hint>{t("settings-types-special-note")}</Hint>}
            <div
              className="rg-type-grid"
              style={
                group === "special"
                  ? { ...TYPE_GRID_STYLE, gridTemplateColumns: "1fr" }
                  : TYPE_GRID_STYLE
              }
            >
              {types.listed
                .filter(
                  (type) =>
                    type === selected &&
                    specialNodeTypes(settings).includes(type) === (group === "special"),
                )
                .map((type) => {
                  // 默认类型和自己加的类型用同一张卡片；只是数据存的位置不同。
                  const def = isBuiltinNodeType(type)
                    ? null
                    : config.custom.find((c) => c.id === type);
                  const builtin = isBuiltinNodeType(type) ? type : null;
                  const source = builtin !== null && SOURCE_NODE_TYPES.includes(builtin);
                  const key = builtin ?? def?.id ?? type;
                  const ids = builtin
                    ? {
                        color: `color-type-${builtin}`,
                        label: `type-label-${builtin}`,
                        description: `type-description-${builtin}`,
                        remove: `type-delete-${builtin}`,
                      }
                    : {
                        color: `custom-color-${key}`,
                        label: `custom-label-${key}`,
                        description: `custom-description-${key}`,
                        remove: `custom-delete-${key}`,
                      };
                  const setText = (
                    field: "labels" | "descriptions",
                    value: string,
                    limit: number,
                  ) => {
                    if (!builtin) return;
                    const next = { ...config[field] };
                    const clean = value.trim().slice(0, limit);
                    if (clean) next[builtin] = clean;
                    else delete next[builtin];
                    patchTypes({ [field]: next });
                  };
                  return (
                    <TypeCard
                      key={key}
                      testKey={key}
                      defaultOpen
                      color={
                        builtin
                          ? settings.colors.nodeTypes[builtin]
                          : (def?.color ?? "#7a7a72")
                      }
                      colorTestId={ids.color}
                      onColor={(color) =>
                        builtin
                          ? setBuiltinColor(builtin, color)
                          : patchCustom(key, { color })
                      }
                      name={builtin ? (config.labels[builtin] ?? "") : (def?.label ?? "")}
                      namePlaceholder={builtin ? t(`node-type-${builtin}`) : undefined}
                      nameTestId={ids.label}
                      onName={(label) => {
                        if (builtin) setText("labels", label, TYPE_LABEL_LIMIT);
                        else if (label.trim())
                          patchCustom(key, {
                            label: label.trim().slice(0, TYPE_LABEL_LIMIT),
                          });
                      }}
                      meta={
                        <>
                          <span
                            className="rg-muted rg-type-count"
                            style={{ flex: "none", whiteSpace: "nowrap" }}
                          >
                            {t("settings-types-count", { count: usage(key) })}
                          </span>
                        </>
                      }
                    >
                      <SettingOption
                        id={ids.description}
                        path={builtin ? `nodeTypes.descriptions.${builtin}` : undefined}
                      >
                        {" "}
                        <TextField
                          label={t(
                            settings.dev.hideHints
                              ? "settings-types-description-short"
                              : "settings-types-description",
                          )}
                          value={
                            builtin
                              ? (config.descriptions[builtin] ?? "")
                              : (def?.description ?? "")
                          }
                          multiline
                          placeholder={
                            builtin
                              ? defaultTypeDescription(builtin)
                              : t("settings-types-description-placeholder")
                          }
                          testId={ids.description}
                          onCommit={(description) =>
                            builtin
                              ? setText(
                                  "descriptions",
                                  description,
                                  TYPE_DESCRIPTION_LIMIT,
                                )
                              : patchCustom(key, {
                                  description: description
                                    .trim()
                                    .slice(0, TYPE_DESCRIPTION_LIMIT),
                                })
                          }
                        />
                      </SettingOption>{" "}
                      <div className="rg-card-row">
                        {source ? (
                          <span className="rg-muted">{t("settings-types-source")}</span>
                        ) : builtin ? (
                          <label className="rg-check">
                            <input
                              type="checkbox"
                              checked={!config.hidden.includes(builtin)}
                              data-testid={`type-visible-${builtin}`}
                              onChange={(event) =>
                                patchTypes({
                                  hidden: event.target.checked
                                    ? config.hidden.filter((hidden) => hidden !== builtin)
                                    : [...config.hidden, builtin],
                                })
                              }
                            />
                            <span>{t("settings-types-in-menu")}</span>
                          </label>
                        ) : null}
                        {/* 删除在左侧列表右键。 */}
                      </div>
                    </TypeCard>
                  );
                })}
            </div>
          </section>
        </div>
      ))}
    </div>
  );
}

/** 常用恢复入口置于高级页顶部，不受说明隐藏和开发信息加载影响。 */
function ExampleRestore(props: { onOpenProject: (projectId: string, notice: string) => void }): ReactNode {
  const [exampleBusy, setExampleBusy] = useState(false);
  const [message, setMessage] = useState<{ok:boolean;text:string}|null>(null);
  return <OptionGroup title={t("settings-group-example")} testId="settings-example-group">
      <div className="rg-card-row">
        <button
          type="button"
          data-testid="dev-restore-example"
          disabled={exampleBusy}
          title={t("settings-dev-example-note")}
          onClick={() => {
            setExampleBusy(true);
            setMessage(null);
            void (async () => {
              try {
                const projectId = await call("restoreExample");
                props.onOpenProject(projectId, t("settings-dev-example-done"));
              } catch (error) {
                setMessage({ ok: false, text: describeError(error) });
              } finally {
                setExampleBusy(false);
              }
            })();
          }}
        >
          {t("settings-dev-example")}
        </button>
      </div>
    {message && <p className="rg-banner rg-banner-error" role="alert">{message.text}</p>}
  </OptionGroup>;
}

/** 高级页的界面选项，和外观页一样放进一张分组卡片。 */
function InterfaceSettings(): ReactNode {
  const { settings, update } = useSettings();
  return (
    <OptionGroup
      title={t("settings-group-interface")}
      testId="settings-interface-group"
    >
      {!editionLocale && (
        <SettingOption id="interface-language">
          <label className="rg-field">
            {t("settings-language")}
            <Select data-testid="interface-language" value={settings.language}
              onChange={event => update({ ...settings, language: event.target.value as WorkbenchSettings["language"] })}>
              <option value="auto">{t("settings-language-auto")}</option>
              <option value="zh-CN">简体中文</option>
              <option value="en-US">English</option>
            </Select>
          </label>
          <p className="rg-muted">{t("settings-language-note")}</p>
        </SettingOption>
      )}
      <SettingOption id="dev-show-ids">
        <Checkbox
          label={t("settings-dev-show-ids")}
          checked={settings.dev.showIds}
          testId="dev-show-ids"
          onChange={(showIds) =>
            update({ ...settings, dev: { ...settings.dev, showIds } })
          }
        />
      </SettingOption>
      <SettingOption id="dev-hide-hints">
        <Checkbox
          label={t("settings-dev-hide-hints")}
          checked={settings.dev.hideHints}
          testId="dev-hide-hints"
          onChange={(hideHints) =>
            update({ ...settings, dev: { ...settings.dev, hideHints } })
          }
        />
      </SettingOption>
      <SettingOption id="dev-modified-marks">
        <Checkbox
          label={t("settings-dev-modified-marks")}
          checked={settings.dev.showModifiedMarks}
          testId="dev-modified-marks"
          onChange={(showModifiedMarks) =>
            update({
              ...settings,
              dev: { ...settings.dev, showModifiedMarks },
            })
          }
        />
      </SettingOption>
      <SettingOption id="dev-gpu-optimization">
        <Checkbox
          label={t("settings-dev-gpu-optimization")}
          checked={settings.dev.gpuOptimization}
          testId="dev-gpu-optimization"
          onChange={(gpuOptimization) =>
            update({
              ...settings,
              dev: { ...settings.dev, gpuOptimization },
            })
          }
        />
        <Hint>{t("settings-dev-gpu-optimization-note")}</Hint>
      </SettingOption>

    </OptionGroup>
  );
}

/** 版本、路径和面板维护工具。 */
function MaintenanceSettings(props: { onResetPanels: () => void }): ReactNode {
  const [info, setInfo] = useState<DevInfo | null>(null);
  const [databaseBusy, setDatabaseBusy] = useState(false);
  const [databaseError, setDatabaseError] = useState<string | null>(null);
  const [update, setUpdate] = useState<PluginUpdateCheck | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [automaticUpdates, setAutomaticUpdates] = useState<boolean | null>(null);
  const [automaticBusy, setAutomaticBusy] = useState(false);
  useEffect(() => { void call("getAutomaticUpdates").then(setAutomaticUpdates).catch(error => setUpdateMessage(describeError(error))); }, []);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const changeDatabase = async (mode: "move" | "select") => {
    setDatabaseBusy(true); setDatabaseError(null);
    try {
      const next = await call("changeDatabaseLocation", { mode });
      if (next) setInfo(next);
    } catch (error) { setDatabaseError(describeError(error)); }
    finally { setDatabaseBusy(false); }
  };
  useEffect(() => {
    void call("getDevInfo")
      .then(setInfo)
      .catch(() => undefined);
  }, []);
  const checkOrInstallUpdate = () => {
    setUpdateBusy(true);
    setUpdateMessage(null);
    void (async () => {
      try {
        if (update?.updateAvailable) {
          const installed = await call("installPluginUpdate");
          setUpdateMessage(
            t("settings-update-installed", { version: installed.version }),
          );
          return;
        }
        const next = await call("checkPluginUpdate");
        setUpdate(next);
        setUpdateMessage(
          next.status === "available"
            ? t("settings-update-available", {
                version: next.latestVersion ?? "",
              })
            : next.status === "current"
              ? t("settings-update-current")
              : next.status === "no-asset"
                ? t("settings-update-no-asset")
                : t("settings-update-no-release"),
        );
      } catch (error) {
        setUpdateMessage(describeError(error));
      } finally {
        setUpdateBusy(false);
      }
    })();
  };
  return (
    <OptionGroup
      title={t("settings-catalog-maintenance")}
      testId="settings-dev"
    >
      <label className="rg-field">
        <span><input type="checkbox" data-testid="plugin-auto-update" checked={automaticUpdates ?? true}
          disabled={automaticUpdates === null || automaticBusy}
          onChange={event => {
            setAutomaticBusy(true);
            void call("setAutomaticUpdates", {enabled:event.target.checked}).then(setAutomaticUpdates)
              .catch(error => setUpdateMessage(describeError(error))).finally(() => setAutomaticBusy(false));
          }}/>{t("settings-auto-update")}</span>
      </label>
      {info && (
        <dl className="rg-info" data-testid="dev-info">
          <dt>{t("settings-dev-plugin")}</dt>
          <dd className="rg-inline-value">
            <span>{info.pluginVersion}</span>
            <button
              type="button"
              data-testid="plugin-update-button"
              disabled={updateBusy}
              onClick={checkOrInstallUpdate}
            >
              {updateBusy
                ? t("settings-update-busy")
                : update?.updateAvailable
                  ? t("settings-update-install", {
                      version: update.latestVersion ?? "",
                    })
                  : t("settings-update-check")}
            </button>
          </dd>
          <dt>{t("settings-dev-zotero")}</dt>
          <dd>{info.zoteroVersion}</dd>
          <dt>{t("settings-dev-port")}</dt>
          <dd>{info.port ?? "-"}</dd>
          <dt>{t("settings-dev-schema")}</dt>
          <dd>{info.schemaVersion}</dd>
          <dt>{t("settings-dev-database")}</dt>
          <dd>
            <code>{info.databasePath}</code>
          </dd>
        </dl>
      )}
      {updateMessage && (
        <p
          className={`rg-banner ${
            update?.updateAvailable ? "rg-banner-info" : ""
          }`}
          data-testid="plugin-update-status"
          role="status"
        >
          {updateMessage}
        </p>
      )}
      <div className="rg-card-row">
        <button type="button" data-testid="dev-db-move" disabled={databaseBusy} onClick={() => void changeDatabase("move")}>{t("settings-db-move")}</button>
        <button type="button" data-testid="dev-db-select" disabled={databaseBusy} onClick={() => void changeDatabase("select")}>{t("settings-db-select")}</button>
      </div>
      <Hint>{t("settings-db-note")}</Hint>
      {info?.pendingDatabase && <div role="status" data-testid="dev-db-pending">
        <p>{t("settings-db-pending", { path: info.pendingDatabase.target })}</p>
        <button type="button" disabled={databaseBusy} onClick={() => {
          setDatabaseBusy(true);
          void call("cancelDatabaseLocation").then(setInfo).catch(error => setDatabaseError(describeError(error))).finally(() => setDatabaseBusy(false));
        }}>{t("settings-db-cancel")}</button>
      </div>}
      {(databaseError || info?.databaseLocationError) && <p role="alert">{databaseError || info?.databaseLocationError}</p>}
      <div className="rg-card-row">
        <button
          type="button"
          data-testid="dev-open-data"
          onClick={() =>
            void call("revealFolder", { folder: "data" }).catch(() => undefined)
          }
        >
          {t("settings-dev-open-data")}
        </button>
        <button
          type="button"
          data-testid="dev-reset-panels"
          onClick={props.onResetPanels}
        >
          {t("settings-dev-reset-panels")}
        </button>
      </div>
    </OptionGroup>
  );
}

/** 自由 JSON 编辑和全部恢复，单独占一个分组，避免和维护工具挤在一起。 */
function JsonSettings(): ReactNode {
  const { settings, update } = useSettings();
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => setDraft(JSON.stringify(settings, null, 2)), [settings]);
  const apply = () => {
    const result = parseSettingsStrict(draft);
    if (result.ok) {
      update(result.settings);
      setMessage({ ok: true, text: t("settings-dev-json-applied") });
    } else if (result.syntaxError) {
      setMessage({ ok: false, text: t("settings-dev-json-syntax") });
    } else {
      setMessage({
        ok: false,
        text: t("settings-dev-json-invalid", { paths: result.paths.join(", ") }),
      });
    }
  };
  return (
    <OptionGroup title={t("settings-dev-json")} testId="settings-json-group">
      <Hint>{t("settings-dev-json-note")}</Hint>
      <textarea
        className="rg-settings-json"
        rows={12}
        spellCheck={false}
        value={draft}
        data-testid="settings-json"
        onChange={(event) => {
          setDraft(event.target.value);
          setMessage(null);
        }}
      />
      {message && (
        <p
          className={`rg-banner ${message.ok ? "rg-banner-success" : "rg-banner-error"}`}
          data-testid="settings-json-message"
        >
          {message.text}
        </p>
      )}
      <div className="rg-card-row">
        <button type="button" data-testid="settings-json-apply" onClick={apply}>
          {t("settings-dev-json-apply")}
        </button>
        <button
          type="button"
          className="rg-danger"
          data-testid="settings-reset-all"
          onBlur={() => setConfirmReset(false)}
          onClick={() => {
            if (!confirmReset) {
              setConfirmReset(true);
              return;
            }
            setConfirmReset(false);
            update(DEFAULT_SETTINGS);
          }}
        >
          {t(confirmReset ? "settings-reset-confirm" : "settings-reset-all")}
        </button>
      </div>
    </OptionGroup>
  );
}

type AdvancedGroup =
  | "example"
  | "shortcuts"
  | "ai"
  | "interface"
  | "maintenance"
  | "json";

/** 搜索命中外观的某个选项时，先切到它所在的分组。 */
function appearanceGroupForOption(id: string): AppearanceGroup {
  if (id.startsWith("focus-")) return "focus";
  if (id === "user-name") return "user";
  if (id.startsWith("canvas-segment-") || id === "canvas-editor-badge") {
    return "nodes";
  }
  if (
    id === "canvas-direction" || id === "canvas-minimap" ||
    id === "canvas-grid-gap" || id === "canvas-grid-size" ||
    id === "canvas-background-color" || id === "canvas-grid-color"
  ) return "canvas";
  return "edges";
}

/** 搜索命中的高级选项目前都位于“界面”分组。 */
function advancedGroupForOption(id: string): AdvancedGroup {
  if (id === "dev-restore-example") return "example";
  if (id === "settings-json") return "json";
  if (id === "focus-arrow-mode" || id.startsWith("shortcut-")) {
    return "shortcuts";
  }
  return "interface";
}

/** 高级页同样采用左侧分组、右侧详情。 */
function AdvancedTab(props: {
  selectedGroup: AdvancedGroup;
  onSelectGroup: (group: AdvancedGroup) => void;
  onOpenProject: (projectId: string, notice: string) => void;
  onResetPanels: () => void;
}): ReactNode {
  return (
    <SettingsGroupCatalog
      testId="settings-advanced"
      heading={t("settings-catalog-sections")}
      selected={props.selectedGroup}
      onSelect={props.onSelectGroup}
      groups={[
        {
          id: "example",
          label: t("settings-group-example"),
          content: <ExampleRestore onOpenProject={props.onOpenProject} />,
        },
        {
          id: "shortcuts",
          label: t("settings-tab-shortcuts"),
          content: (
            <div className="rg-section">
              <OptionGroup
                title={t("settings-tab-shortcuts")}
                testId="settings-shortcuts-group"
              >
                <ShortcutsTab />
              </OptionGroup>
            </div>
          ),
        },
        {
          id: "ai",
          label: t("settings-tab-ai"),
          content: (
            <OptionGroup title={t("settings-tab-ai")} testId="settings-ai-group">
              <AiTab />
            </OptionGroup>
          ),
        },
        {
          id: "interface",
          label: t("settings-group-interface"),
          content: <InterfaceSettings />,
        },
        {
          id: "maintenance",
          label: t("settings-catalog-maintenance"),
          content: <MaintenanceSettings onResetPanels={props.onResetPanels} />,
        },
        {
          id: "json",
          label: t("settings-catalog-free-settings"),
          content: <JsonSettings />,
        },
      ]}
    />
  );
}

export function SettingsDialog(props: {
  onClose: () => void;
  onResetPanels: () => void;
  /** 开发设置里生成了示例项目：切过去，并显示结果。 */
  onOpenProject: (projectId: string, notice: string) => void;
}): ReactNode {
  const [tab, setTab] = useState<Tab>("usage");
  const [node, setNode] = useState<string>();
  const [relation, setRelation] = useState<string>();
  const [plugin, setPlugin] = useState<string>();
  const [appearanceGroup, setAppearanceGroup] =
    useState<AppearanceGroup>("edges");
  const [advancedGroup, setAdvancedGroup] =
    useState<AdvancedGroup>("example");
  const { settings } = useSettings();
  const types = useNodeTypes();
  const relations = useRelations();
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<string>();
  const searchEntries: {
    id: string;
    page: Tab;
    title: string;
    node?: string;
    relation?: string;
    plugin?: string;
    appearanceGroup?: AppearanceGroup;
    advancedGroup?: AdvancedGroup;
  }[] = [
    {
      id: "dev-restore-example",
      page: "advanced",
      title: t("settings-dev-example"),
      advancedGroup: "example",
    },
    ...SETTING_OPTIONS.map((x) => ({
      id: x.id,
      page: x.page as Tab,
      title: t(x.title, { value: "" }),
      plugin: x.id === "show-paper-counts" || x.id === "inherit-sources" ? "paper" : undefined,
      node: x.id === "evidence-mode" || x.id === "dev-hover-preview" ? "EvidenceRecord" : undefined,
      appearanceGroup:
        x.page === "appearance"
          ? appearanceGroupForOption(x.id)
          : undefined,
      advancedGroup:
        x.page === "advanced" ? advancedGroupForOption(x.id) : undefined,
    })),
    ...types.listed.map((id) => ({
      id: `type-card-${id}`,
      page: "nodes" as const,
      title: `${types.label(id)} ${t("settings-types-name")} ${t("settings-types-description-short")} ${t("settings-catalog-color")}`,
      node: id,
    })),
    ...relations.listed.map(
      (id) => ({
        id: `type-card-relation-${id}`,
        page: "relations" as const,
        title: `${relations.label(id)} ${t("settings-catalog-color")}`,
        relation: id,
      }),
    ),
    ...SHORTCUT_ACTIONS.map((action) => ({
      id: `shortcut-${action}`,
      page: "advanced" as const,
      title: t(`shortcut-${action}`) + " " + t("settings-tab-shortcuts"),
      advancedGroup: "shortcuts" as const,
    })),
    {
      id: "settings-shortcuts",
      page: "advanced",
      title: t("settings-tab-shortcuts"),
      advancedGroup: "shortcuts",
    },
    ...(featureOn(settings, "shortcut-tools") ? [{
      id: "settings-quick-shortcuts",
      page: "usage" as const,
      title: `${t("feature-shortcut-tools")} · ${t("settings-tab-shortcuts")}`,
      plugin: "shortcut-tools",
    }] : []),
    {
      id: "settings-ai",
      page: "advanced",
      title: t("settings-tab-ai"),
      advancedGroup: "ai",
    },
    {
      id: "settings-json",
      page: "advanced",
      title: t("settings-dev-json"),
      advancedGroup: "json",
    },
    {
      id: "settings-features",
      page: "usage",
      title:
        t("settings-tab-usage") +
        " " +
        t("settings-plugins") +
        " " +
        pluginList(settings)
          .map((p) => p.manifest?.name ?? t(`feature-${p.id}`))
          .join(" "),
    },
    ...pluginList(settings).map((item) => ({
      id: `settings-select-plugin-${item.id}`,
      page: "usage" as const,
      title:
        (item.manifest?.name ?? t(`feature-${item.id}`)) +
        " " +
        (item.manifest?.description ?? t(`feature-${item.id}-desc`)),
      plugin: item.id,
    })),
  ];
  useEffect(() => {
    if (!target) return;
    const el =
      document.querySelector<HTMLElement>(`[data-setting-id="${target}"]`) ??
      document.querySelector<HTMLElement>(`[data-testid="${target}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.style.outline = "2px solid var(--rg-accent)";
    const timer = setTimeout(() => {
      el.style.outline = "";
      setTarget(undefined);
    }, 2500);
    return () => {
      clearTimeout(timer);
      el.style.outline = "";
    };
  }, [target, tab, node, relation, plugin, appearanceGroup, advancedGroup]);

  return (
      <Modal title={t("settings-title")} onClose={props.onClose}>
        <div
          className="rg-settings"
          data-testid="settings-dialog"
        >
          <label
            className="rg-field"
              >
            <span>{t("settings-search")}</span>
            <input
              type="search"
              data-testid="settings-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {query.trim() && (
            <div
              role="list"
              data-testid="settings-search-results"
                  >
              {searchEntries
                .filter((entry) =>
                  (entry.title + " " + t(`settings-tab-${entry.page}`))
                    .toLocaleLowerCase()
                    .includes(query.trim().toLocaleLowerCase()),
                )
                .map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    style={{ display: "block", width: "100%", textAlign: "left" }}
                    onClick={() => {
                      setTab(entry.page);
                      if (entry.node) setNode(entry.node);
                      if (entry.relation) setRelation(entry.relation);
                      if (entry.plugin) setPlugin(entry.plugin);
                      if (entry.appearanceGroup) {
                        setAppearanceGroup(entry.appearanceGroup);
                      }
                      if (entry.advancedGroup) {
                        setAdvancedGroup(entry.advancedGroup);
                      }
                      setQuery("");
                      setTarget(entry.id);
                    }}
                  >
                    {t(`settings-tab-${entry.page}`)} · {entry.title}
                  </button>
                ))}
            </div>
          )}
          <div
            className="rg-tabs"
            role="tablist"
              >
            {TABS.map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                aria-selected={tab === name}
                className={tab === name ? "is-active" : ""}
                data-testid={`settings-tab-${name}`}
                onClick={() => {
                  setTab(name);
                }}
              >
                {t(`settings-tab-${name}`)}
              </button>
            ))}
          </div>
          <div className="rg-settings-body">
            {tab === "usage" && (
              <PluginsTab selectedId={plugin} onSelect={setPlugin} />
            )}
            {tab === "appearance" && (
              <AppearanceTab
                selectedGroup={appearanceGroup}
                onSelectGroup={setAppearanceGroup}
              />
            )}
            {tab === "nodes" && (
              <SettingsCatalog
                kind="nodes"
                selected={node}
                onSelect={setNode}
                actions={<TypeSchemeActions kind="nodes" />}
                render={(id) => (
                  <>
                    <NodeTypesTab
                      key={id}
                      selected={id}
                      onUsage={() => setTab("usage")}
                    />
                    {specialNodeTypes(settings).includes(id as NodeType) && (
                      <>
                        {SPECIAL_TYPE_PANELS.filter((p) => p.nodeType === id).map((p) => (
                          <p.Panel key={p.id} />
                        ))}
                      </>
                    )}{" "}
                  </>
                )}
              />
            )}
            {tab === "relations" && (
              <SettingsCatalog
                kind="relations"
                selected={relation}
                onSelect={setRelation}
                actions={<TypeSchemeActions kind="relations" />}
                render={(id) => {
                  const panel = SPECIAL_RELATION_PANELS.find((p) => p.id === id);
                  return panel ? (
                    <panel.Panel />
                  ) : (
                    <RelationsTab key={id} relation={id as RelationType} />
                  );
                }}
              />
            )}
            {tab === "advanced" && (
              <AdvancedTab
                selectedGroup={advancedGroup}
                onSelectGroup={setAdvancedGroup}
                onOpenProject={props.onOpenProject}
                onResetPanels={props.onResetPanels}
              />
            )}
          </div>
        </div>
      </Modal>
  );
}
