import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { featureOn } from "../domain/features";
import { quickShortcutKey, usableQuickShortcut } from "../domain/quickShortcuts";
import { useSettings } from "./settings";
import type { LibraryKey, PaperKey, PaperSnapshot } from "../domain/model";
import { paperKeyId } from "../domain/model";
import type { SourceHealth } from "../domain/source";
import { REVIEW_STATUSES, type RelationType } from "../domain/vocabulary";
import type { ProjectGraph } from "../shared/api";
import {
  ReviewAppraisedIcon,
  ReviewBrokenIcon,
  ReviewCheckedIcon,
  ReviewDisputedIcon,
  ReviewSuggestedIcon,
} from "./Icons";
import { t } from "./l10n";
import { Select } from "./Select";

/**
 * 全插件统一的展开/收起三角：同一个字形、同一个大小，只靠旋转表示状态。
 * 原生 <details> 的三角也用同一个样式（见 workbench.css 的 summary 规则）。
 * 另一种三角只有右键菜单里表示“有子菜单”的 ›。
 */
export function Caret(props: { open: boolean }): ReactNode {
  return (
    <span
      aria-hidden="true"
      className="rg-caret"
      style={{
        display: "inline-block",
        width: 12,
        flex: "none",
        textAlign: "center",
        fontSize: 10,
        lineHeight: 1,
        color: "var(--rg-muted)",
        transform: props.open ? "rotate(90deg)" : "none",
        transition: "transform 120ms ease",
      }}
    >
      ▶
    </span>
  );
}

/** 全插件统一的颜色标记：8px 圆点。节点类型、关系、图层里的颜色都用它。 */
export function Swatch(props: { color: string }): ReactNode {
  return (
    <span
      aria-hidden="true"
      style={{ width: 8, height: 8, flex: "none", borderRadius: "50%", background: props.color }}
    />
  );
}

/** 编辑时只改本地草稿，失去焦点或回车时才提交，避免每按一个键都写一次操作日志。 */
export function TextField(props: {
  label: string;
  value: string;
  multiline?: boolean;
  placeholder?: string;
  testId?: string;
  autoFocus?: boolean;
  /** 不显示标题，只把它作为读屏用的名称；用在一行里放不下标题的地方。 */
  compact?: boolean;
  onCommit: (value: string) => void;
}): ReactNode {
  const { label, value, multiline, placeholder, testId, autoFocus, compact, onCommit } = props;
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  const shared = {
    value: draft,
    placeholder,
    autoFocus,
    "data-testid": testId,
    "aria-label": compact ? label : undefined,
    onBlur: commit,
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
  };
  return (
    <label className="rg-field" style={compact ? { flex: 1, minWidth: 0, margin: 0 } : undefined}>
      {!compact && <span>{label}</span>}
      {multiline ? (
        <textarea rows={3} {...shared} />
      ) : (
        <input
          type="text"
          {...shared}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      )}
    </label>
  );
}

export function SelectField<T extends string>(props: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  testId?: string;
  onChange: (value: T) => void;
}): ReactNode {
  return (
    <label className="rg-field">
      <span>{props.label}</span>
      <Select
        value={props.value}
        data-testid={props.testId}
        onChange={(event) => props.onChange(event.target.value as T)}
      >
        {props.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </label>
  );
}

/**
 * 关系下拉框的选项。名称可以在设置里改，删掉的关系不出现，所以由调用方传入 useRelations()。
 * current 是这条连线现在的关系：即使已被删除也要留在选项里，否则下拉框显示不出当前值。
 */
export const relationOptions = (
  relations: {
    label: (relation: RelationType) => string;
    listed: readonly RelationType[];
  },
  exclude: readonly RelationType[] = [],
  current?: RelationType,
): { value: RelationType; label: string }[] =>
  [
    ...relations.listed,
    ...(current && !relations.listed.includes(current) ? [current] : []),
  ].filter((relation) => !exclude.includes(relation)).map((relation) => ({
    value: relation,
    label: relations.label(relation),
  }));

export const reviewOptions = () =>
  REVIEW_STATUSES.map((status) => ({ value: status, label: t(`review-${status}`) }));

export function snapshotOf(graph: ProjectGraph, paper: PaperKey): PaperSnapshot | null {
  const id = paperKeyId(paper);
  return graph.paperRefs.find((ref) => paperKeyId(ref) === id)?.snapshot ?? null;
}

export function paperLabel(snapshot: PaperSnapshot | null, paper: PaperKey): string {
  if (!snapshot) return paper.itemKey;
  const meta = [snapshot.creators, snapshot.year].filter(Boolean).join(", ");
  return meta ? `${snapshot.title || paper.itemKey} (${meta})` : snapshot.title || paper.itemKey;
}

/** 来源失效时展示的状态。证据的 broken_source 由校验结果派生，来源恢复后自动消失。 */
export function HealthBadge({ health }: { health?: SourceHealth }): ReactNode {
  if (!health || health.status === "ok") return null;
  return (
    <span className="rg-pill rg-pill-broken" data-testid="source-broken">
      {t("review-broken_source")} · {t(`source-${health.scope}`)}
      {t(`source-status-${health.status}`)}
    </span>
  );
}

const REVIEW_ICONS: Record<string, ReactNode> = {
  suggested: <ReviewSuggestedIcon />,
  source_checked: <ReviewCheckedIcon />,
  appraised: <ReviewAppraisedIcon />,
  disputed: <ReviewDisputedIcon />,
  broken_source: <ReviewBrokenIcon />,
};

export function ReviewBadge({ status }: { status: string }): ReactNode {
  const icon = REVIEW_ICONS[status];
  const label = t(`review-${status}`);
  if (!icon) return <span className="rg-pill">{label}</span>;
  return (
    <span className={`rg-review-icon rg-review-${status}`} role="img" aria-label={label} title={label}>
      {icon}
    </span>
  );
}

export function Modal(props: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  back?: { onClick: () => void; disabled?: boolean };
  confirm?: {
    label: string;
    testId: string;
    disabled?: boolean;
    onClick: () => void;
  };
}): ReactNode {
  const { settings } = useSettings();
  const { back, confirm } = props;
  const shortcuts = featureOn(settings, "shortcut-tools");
  const confirmKeys = Boolean(confirm && shortcuts);
  const actionKeys = Boolean((back || confirm) && shortcuts);
  const confirmLetter = usableQuickShortcut(settings.quickShortcuts, "dialog", "dialogConfirm");
  const backLetter = usableQuickShortcut(settings.quickShortcuts, "dialog", "back");
  const dialog = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (actionKeys && panel && !panel.contains(panel.ownerDocument.activeElement)) {
      returnTo.current = panel.ownerDocument.activeElement as HTMLElement | null;
      panel.focus({ preventScroll: true });
    }
  }, [actionKeys]);

  return (
    <div className="rg-modal-backdrop" role="presentation">
      <div
        className="rg-modal"
        ref={dialog}
        role="dialog"
        aria-label={props.title}
        aria-keyshortcuts={shortcuts && back && !back.disabled ? backLetter : undefined}
        tabIndex={actionKeys ? -1 : undefined}
        onKeyDown={(event) => {
          if (!actionKeys || event.defaultPrevented || event.repeat ||
              event.nativeEvent.isComposing || event.keyCode === 229 ||
              event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
          const target = event.target as HTMLElement;
          if (target.closest("select, textarea, [contenteditable]:not([contenteditable=false])")) return;
          const enter = event.key === "Enter";
          const key = quickShortcutKey(event.nativeEvent);
          if (!enter && target.closest("input:not([type=checkbox]):not([type=radio])")) return;
          if (key && key === backLetter && back && !back.disabled) {
            event.preventDefault();
            event.stopPropagation();
            back.onClick();
            returnTo.current?.focus({ preventScroll: true });
            return;
          }
          if (!confirmKeys || (!enter && (!key || key !== confirmLetter))) return;
          if (enter && target.closest("button, a[href], summary")) return;

          const button = primary.current;
          if (!button || button.disabled) return;
          event.preventDefault();
          event.stopPropagation();
          button.click();
        }}
      >
        <div className="rg-modal-head">
          <h2>{props.title}</h2>
          <button type="button" className="rg-ghost" onClick={props.onClose}>
            {t("action-close")}
          </button>
        </div>
        {props.children}
        {confirm && (
          <div className="rg-actions">
            <button
              ref={primary}
              type="button"
              className="rg-primary"
              disabled={confirm.disabled}
              data-testid={confirm.testId}
              aria-keyshortcuts={confirmKeys ? ["Enter", confirmLetter].filter(Boolean).join(" ") : undefined}
              title={confirmKeys ? t("dialog-confirm-keys", { keys: confirmLetter ? `Enter / ${confirmLetter}` : "Enter" }) : undefined}
              onClick={confirm.onClick}
            >
              {confirm.label}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export type LibraryNames = Record<string, string | null>;
export const libraryLabel = (names: LibraryNames, key: LibraryKey) => names[key] ?? key;
