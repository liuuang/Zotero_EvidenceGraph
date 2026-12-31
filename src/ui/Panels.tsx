import { isSourceNodeType } from "../domain/vocabulary";
import { specialNodeTypes, sourceTypeEnabled } from "../domain/nodeTypes";
import { useEffect, useMemo, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { SIDE_NAMES, type EdgeAnchor, type Side } from "../domain/edgeRouting";
import { inheritedSources, linkStance, papersForNode, type SourceStance } from "../domain/graph";
import {
  paperKeyId,
  type Evidence,
  type GraphNode,
  type LibraryKey,
  type OpLogEntry,
  type Operation,
  type PaperKey,
} from "../domain/model";
import { rebindPaperOps } from "../domain/repair";
import type { EvidenceLocator, LocateReport, SourceHealth } from "../domain/source";
import {
  toCsv,
  type VersionChange,
  type VersionCommit,
  type VersionState,
} from "../domain/version";
import {
  type NodeType,
  type RelationType,
  type ReviewStatus,
} from "../domain/vocabulary";
import type { ProjectGraph, SourceReport } from "../shared/api";
import { call, describeError } from "./api";
import {
  HealthBadge,
  ReviewBadge,
  SelectField,
  TextField,
  libraryLabel,
  paperLabel,
  relationOptions,
  reviewOptions,
  snapshotOf,
  Caret,
  type LibraryNames,
} from "./common";
import { t } from "./l10n";
import { DevId, Hint, useNodeTypes, useRelations, useSettings } from "./settings";
import type { WorkbenchSettings } from "../domain/settings";
import { ProjectNameInput } from "./ProjectNameInput";
import { Select } from "./Select";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import {
  fieldPatch,
  fieldValue,
  isBuiltinEvidenceField,
  type EvidenceFieldDef,
} from "../domain/evidenceFields";

export interface PanelActions {
  apply: (ops: Operation[]) => void;
  setEdgeAnchor: (anchor: EdgeAnchor) => void;
  locate: (papers: PaperKey[], library?: LibraryKey) => void;
  open: (locator: EvidenceLocator) => void;
  linkSelected: (nodeId: string) => void;
  /** 打开 Zotero 文献选择器，用于人工改绑。 */
  pickPaper: () => Promise<PaperKey | null>;
  addChild: (nodeId: string, type: NodeType) => void;
  remove: (nodeIds: string[]) => void;
  /** 在画布上选中这条证据的节点并移到视野中间，右侧仍停在证据页。 */
  focusEvidence: (evidenceId: string) => void;
  focusNode: (nodeId: string) => void;
}

const evidenceLocator = (evidence: Evidence): EvidenceLocator => ({
  paper: { library: evidence.library, itemKey: evidence.itemKey },
  attachmentKey: evidence.attachmentKey,
  annotationKey: evidence.annotationKey,
  pageIndex: evidence.pageIndex,
});

/** 卡片双击打开原文，但在输入框、下拉框、按钮上双击不算。 */
const isControl = (target: EventTarget) => Boolean((target as Element).closest?.("input,select,textarea,button"));

export function LocateResult(props: {
  report: LocateReport;
  graph: ProjectGraph;
  names: LibraryNames;
  onLocate: PanelActions["locate"];
}): ReactNode {
  const { report, graph, names, onLocate } = props;
  const list = (title: string, papers: PaperKey[], testId: string, extra?: ReactNode) =>
    papers.length > 0 && (
      <div className="rg-report-group" data-testid={testId}>
        <strong>
          {title} ({papers.length})
        </strong>
        {extra}
        <ul>
          {papers.map((paper) => (
            <li key={paperKeyId(paper)}>{paperLabel(snapshotOf(graph, paper), paper)}</li>
          ))}
        </ul>
      </div>
    );
  const otherByLibrary = new Map<LibraryKey, PaperKey[]>();
  for (const paper of report.otherLibrary) {
    otherByLibrary.set(paper.library, [
      ...(otherByLibrary.get(paper.library) ?? []),
      paper,
    ]);
  }
  return (
    <div className="rg-report" data-testid="locate-report">
      {list(t("report-selected"), report.selected, "report-selected")}
      {[...otherByLibrary].map(([library, papers]) =>
        list(
          t("report-other-library", { library: libraryLabel(names, library) }),
          papers,
          `report-other-${library}`,
          <button
            type="button"
            data-testid="report-locate-other"
            onClick={() => onLocate(papers, library)}
          >
            {t("action-locate-in-library")}
          </button>,
        ),
      )}
      {list(t("report-trashed"), report.trashed, "report-trashed")}
      {list(t("report-not-visible"), report.notVisible, "report-not-visible")}
      {list(t("report-missing"), report.missing, "report-missing")}
    </div>
  );
}

interface SourceRepairProps {
  graph: ProjectGraph;
  paper: PaperKey;
  health?: SourceHealth;
  evidence?: Evidence;
  actions: PanelActions;
}

/** 失效来源只能在用户确认后改绑。按钮和右键菜单共用修复操作。 */
function sourceRepairItems(
  { graph, paper, health, evidence, actions }: SourceRepairProps,
  projectWideLabel = false,
): MenuItem[] {
  if (!health || health.status === "ok") return [];
  const rebind = (to: PaperKey, keepAnnotation: boolean) =>
    actions.apply(rebindPaperOps(graph, paper, to, { keepAnnotation }));
  const replacedBy = health.replacedBy;
  const items: MenuItem[] = [];
  if (replacedBy) {
    items.push({
      id: "repair-merged",
      label: t("repair-rebind-merged", {
        title: paperLabel(snapshotOf(graph, replacedBy), replacedBy),
      }),
      onSelect: () => rebind(replacedBy, true),
    });
  }
  items.push({
    id: "repair-selected",
    label: t(projectWideLabel ? "repair-rebind-project" : "repair-rebind-selected"),
    onSelect: () => {
      void actions.pickPaper().then((selected) => {
        if (selected) rebind(selected, false);
      });
    },
  });
  if (evidence?.annotationKey && health.scope === "annotation") {
    items.push({
      id: "repair-drop-annotation",
      label: t("repair-drop-annotation"),
      onSelect: () => actions.apply([
        { kind: "evidence.update", id: evidence.id, patch: { annotationKey: null } },
      ]),
    });
  }
  // 文献还在、只是附件失效时，用户可以清除旧附件引用。
  if (evidence?.attachmentKey && health.scope === "attachment") {
    items.push({
      id: "repair-drop-attachment",
      label: t("repair-drop-attachment"),
      onSelect: () => actions.apply([
        { kind: "evidence.update", id: evidence.id, patch: { attachmentKey: null } },
      ]),
    });
  }
  return items;
}

function RepairBox(props: SourceRepairProps): ReactNode {
  const items = sourceRepairItems(props);
  if (!items.length) return null;
  return (
    <div className="rg-repair" data-testid="repair-box">
      <HealthBadge health={props.health} />
      {items.map(({ id, label, onSelect }) => (
        <button key={id} type="button" data-testid={id} onClick={() => onSelect?.()}>{label}</button>
      ))}
    </div>
  );
}

const stanceRelation = (stance: SourceStance) =>
  stance === 1 ? "supports" : stance === -1 ? "contradicts" : "qualifies";

/** 直接关联的卡片用边框表达关系，文本选择和输入保留原菜单。 */
function SourceCard({
  relation,
  menuItems,
  title,
  style,
  children,
  ...props
}: ComponentPropsWithoutRef<"div"> & {
  relation?: RelationType;
  menuItems?: readonly MenuItem[];
}): ReactNode {
  const relations = useRelations();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const relationLabel = relation ? relations.label(relation) : undefined;
  return (
    <div
      {...props}
      role={relationLabel ? "group" : undefined}
      aria-label={relationLabel}
      tabIndex={menuItems?.length ? 0 : props.tabIndex}
      title={[relationLabel, title].filter(Boolean).join(" · ") || undefined}
      style={{ ...style, borderColor: relation ? relations.color(relation) : style?.borderColor }}
      onContextMenu={menuItems?.length ? (event) => {
        const target = event.target as HTMLElement;
        const card = event.currentTarget;
        if (!card.contains(target) || isControl(target) || target.closest("[contenteditable=true]")) return;
        const selection = card.ownerDocument.getSelection();
        if (selection && !selection.isCollapsed && selection.containsNode(target, true)) return;
        event.preventDefault();
        event.stopPropagation();
        setMenu({ x: event.clientX, y: event.clientY });
      } : undefined}
    >
      {children}
      {menu && menuItems && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}

/** Project-wide repair entry, including sources outside the current layer. */
export function BrokenSourcesPanel({graph,sources,actions}: {graph:ProjectGraph;sources:SourceReport;actions:PanelActions}): ReactNode {
  const papers = new Map<string,PaperKey>();
  for (const paper of [...graph.paperRefs,...graph.paperLinks,...graph.evidence]) papers.set(paperKeyId(paper),paper);
  for (const node of graph.nodes) if(node.paperLibrary && node.paperItemKey) {
    const paper={library:node.paperLibrary,itemKey:node.paperItemKey};papers.set(paperKeyId(paper),paper);
  }
  return <section className="rg-panel-body" data-testid="broken-sources-panel">
    <h3>{t("repair-list-title")}</h3>
    {graph.evidence.filter(e=>sources.evidence[e.id] && sources.evidence[e.id]?.status!=="ok").map(e=><div className="rg-card" key={e.id}>
      <strong>{graph.nodes.find(n=>n.evidenceId===e.id)?.title || e.finding || e.quote}</strong>
      <p className="rg-muted">{paperLabel(snapshotOf(graph,e),e)}</p>
      <RepairBox graph={graph} paper={e} evidence={e} health={sources.evidence[e.id]} actions={actions}/>
    </div>)}
    {[...papers].filter(([id])=>sources.papers[id] && sources.papers[id].status!=="ok").map(([id,paper])=><div className="rg-card" key={id}>
      <strong>{paperLabel(snapshotOf(graph,paper),paper)}</strong>
      <RepairBox graph={graph} paper={paper} health={sources.papers[id]} actions={actions}/>
      {graph.paperLinks.filter(link=>paperKeyId(link)===id).map(link=><div className="rg-card-row" key={link.id}>
        <span>{graph.nodes.find(node=>node.id===link.nodeId)?.title}</span>
        <button type="button" data-testid={`repair-unlink-${link.id}`} onClick={()=>actions.apply([{kind:"paperLink.delete",id:link.id}])}>{t("action-unlink")}</button>
      </div>)}
    </div>)}
  </section>;
}

/** 请当前详情面板进入“改标题”状态。证据节点没有单独的标题框，由证据卡响应。 */
export const EDIT_TITLE_EVENT = "researchgraph-edit-title";

/** 三行之后省略，收起的卡片不至于被一大段原文撑长。 */
const clampStyle = (lines: number) =>
  ({
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: lines,
    overflow: "hidden",
  }) as const;

/**
 * 证据卡：证据节点详情、节点“关联节点”分块中的证据、证据标签页共用。
 * 收起时只有发现、原文（最多三行）、出处和审核状态；右上角小三角展开审核、打开原文、
 * 证据内容（发现和字段）以及调用方附加的内容（比如这条证据和节点的关系）。
 * 给了 onSelect 时，点卡片空白处会选中并聚焦画布上的证据节点。
 */
function EvidenceCard(props: {
  evidence: Evidence;
  graph: ProjectGraph;
  sources: SourceReport;
  actions: PanelActions;
  footer?: ReactNode;
  /** 仅关联卡可以解除这条关系，也用关系颜色标注边框。 */
  link?: { id: string; relation: RelationType };
  /** 记住展开状态用的名字：同名的卡片在切换节点后保持上次的展开或收起。 */
  rememberAs?: string;
  /**
   * 证据节点详情里，卡片标题就是节点标题：双击或右键“编辑”、F2 就地修改。
   * 不给时标题显示证据的发现，不能在这里改。
   */
  title?: { value: string; onRename: (title: string) => void };
  selected?: boolean;
  onSelect?: () => void;
}): ReactNode {
  const {
    evidence,
    graph,
    sources,
    actions,
    footer,
    link,
    selected,
    onSelect,
    rememberAs,
    title,
  } = props;
  const { settings } = useSettings();
  const [editing, setEditing] = useState(false);
  // 右键“编辑”和 F2 发出这个事件：证据节点没有单独的标题框，由卡片接着改。
  useEffect(() => {
    if (!title) return;
    const start = () => setEditing(true);
    document.addEventListener(EDIT_TITLE_EVENT, start);
    return () => document.removeEventListener(EDIT_TITLE_EVENT, start);
  }, [title]);
  const [open, setOpenState] = useState(() =>
    rememberAs ? openSections.has(rememberAs) : false,
  );
  const setOpen = (next: boolean) => {
    if (rememberAs) {
      if (next) openSections.add(rememberAs);
      else openSections.delete(rememberAs);
    }
    setOpenState(next);
  };
  const paper = { library: evidence.library, itemKey: evidence.itemKey };
  const health = sources.evidence[evidence.id];
  const repair = { graph, paper, evidence, health, actions };
  return (
    <SourceCard
      relation={link?.relation}
      menuItems={link ? [
        { id: "source-open", label: t("action-open-source"), onSelect: () => actions.open(evidenceLocator(evidence)) },
        { id: "source-locate", label: t("action-show-in-zotero"), onSelect: () => actions.locate([paper]) },
        ...sourceRepairItems(repair),
        {
          id: "source-unlink",
          label: t("action-unlink"),
          danger: true,
          separated: true,
          onSelect: () => actions.apply([{ kind: "evidenceLink.delete", id: link.id }]),
        },
      ] : undefined}
      className={`rg-card${selected ? " is-selected" : ""}`}
      data-testid={`evidence-card-${evidence.id}`}
      title={t("hint-double-click-open")}
      onDoubleClick={(event) => {
        if (!isControl(event.target)) actions.open(evidenceLocator(evidence));
      }}
      aria-selected={selected}
      style={{
        cursor: onSelect ? "pointer" : undefined,
        ...(selected
          ? { borderColor: "var(--rg-accent)", boxShadow: "0 0 0 1px var(--rg-accent)" }
          : {}),
      }}
      onClick={(event) => {
        // 点在按钮、输入框上时是在操作，不是在选卡片。
        if (
          (event.target as HTMLElement).closest(
            "button, input, select, textarea, a, label",
          )
        )
          return;
        onSelect?.();
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
        {title && editing ? (
          <div style={{ flex: 1, minWidth: 0 }}>
            <ProjectNameInput
              value={title.value}
              selectAll={false}
              testId="node-title"
              label={t("label-title")}
              onDone={(next) => {
                setEditing(false);
                if (next !== null && next.trim() !== title.value)
                  title.onRename(next.trim());
              }}
            />
          </div>
        ) : (
          <div
            className="rg-card-title"
            data-testid={title ? "node-title-display" : undefined}
            title={title ? t("evidence-title-edit") : undefined}
            style={{
              flex: 1,
              minWidth: 0,
              ...clampStyle(2),
              cursor: title ? "text" : undefined,
            }}
            onDoubleClick={() => title && setEditing(true)}
          >
            {title?.value || evidence.finding || evidence.quote || t("evidence-no-quote")}
          </div>
        )}
        <ReviewBadge status={evidence.reviewStatus} />
        <button
          type="button"
          aria-expanded={open}
          data-testid={`evidence-toggle-${evidence.id}`}
          title={t(open ? "settings-types-collapse" : "evidence-expand")}
          style={{
            flex: "none",
            width: 22,
            padding: 0,
            border: "none",
            background: "transparent",
          }}
          onClick={() => setOpen(!open)}
        >
          <Caret open={open} />
        </button>
      </div>
      {evidence.quote && evidence.quote !== evidence.finding && (
        <blockquote style={{ margin: 0, overflowWrap: "anywhere", ...(open ? undefined : clampStyle(3)) }}>
          {evidence.quote}
        </blockquote>
      )}
      <div className="rg-muted" style={clampStyle(1)}>
        {paperLabel(snapshotOf(graph, paper), paper)}
        {evidence.pageLabel
          ? ` · ${t("evidence-page", { page: evidence.pageLabel })}`
          : ""}
      </div>
      {link ? <HealthBadge health={health} /> : <RepairBox {...repair} />}
      {open && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
          {<SelectField
            label={t("label-review-status")}
            value={evidence.reviewStatus}
            testId="edit-review"
            options={reviewOptions()}
            onChange={(status: ReviewStatus) =>
              actions.apply([
                {
                  kind: "evidence.update",
                  id: evidence.id,
                  patch: { reviewStatus: status },
                },
              ])
            }
          />}
          {<EvidenceContent evidence={evidence} actions={actions} />}
          {footer}
        </div>
      )}
    </SourceCard>
  );
}

/** 证据内容：发现，加上设置里定义的字段（纯文本模式下只有发现）。 */
function EvidenceContent({
  evidence,
  actions,
}: {
  evidence: Evidence;
  actions: PanelActions;
}) {
  const { settings } = useSettings();
  const config = settings.evidence;
  const apply = (patch: Partial<Evidence>) =>
    actions.apply([{ kind: "evidence.update", id: evidence.id, patch }]);
  const labelOf = (field: EvidenceFieldDef) =>
    field.label ||
    (isBuiltinEvidenceField(field.id) ? t(`evidence-field-${field.id}`) : field.id);
  return (
    <>
      <TextField
        label={t("label-finding")}
        value={evidence.finding}
        multiline
        testId="edit-finding"
        onCommit={(finding) => apply({ finding })}
      />
      {config.mode === "fields" &&
        config.fields.map((field) => {
          const value = fieldValue(evidence, field.id);
          if (field.kind === "choice") {
            // 选项改过以后，旧值不在选项里也要能看到。
            const options =
              value && !field.options.includes(value)
                ? [...field.options, value]
                : field.options;
            return (
              <SelectField
                key={field.id}
                label={labelOf(field)}
                value={value}
                testId={`evidence-value-${field.id}`}
                options={[
                  { value: "", label: t("evidence-field-empty") },
                  ...options.map((option) => ({ value: option, label: option })),
                ]}
                onChange={(next: string) => apply(fieldPatch(evidence, field.id, next))}
              />
            );
          }
          return (
            <TextField
              key={field.id}
              label={labelOf(field)}
              value={value}
              placeholder={field.description || undefined}
              testId={`evidence-value-${field.id}`}
              onCommit={(next) => apply(fieldPatch(evidence, field.id, next))}
            />
          );
        })}
    </>
  );
}

/**
 * 文献与证据合成一个板块：自己直接关联的在前（可展开编辑），沿支持、反驳传来的在后。
 * 每条标明支持还是反驳，传来的用倒序地址说明从哪里来。上方两组筛选决定显示什么。
 */
interface DirectSource { key: string; kind: "paper" | "evidence"; stance: SourceStance; element: ReactNode }

function SourcesBoard(props: { graph: ProjectGraph; nodeId: string; actions: PanelActions; inherit: boolean; direct: DirectSource[] }): ReactNode {
  const { graph, nodeId, actions, direct } = props;
  const relations = useRelations();
  const [kind, setKind] = useState<"all" | "paper" | "evidence">("all");
  const [stance, setStance] = useState<"all" | SourceStance>("all");
  const inherited = useMemo(
    () => (props.inherit ? inheritedSources(graph, nodeId) : { papers: [], evidence: [] }),
    [graph, nodeId, props.inherit],
  );
  const titleOf = (id: string) => graph.nodes.find((n) => n.id === id)?.title ?? "";
  const tag = (value: SourceStance) => {
    const relation = stanceRelation(value);
    return <span style={{ flex: "none", fontSize: 11, color: relations.color(relation) }}>{relations.label(relation)}</span>;
  };
  const line = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;
  interface Row { key: string; kind: "paper" | "evidence"; stance: SourceStance; title: string; address: string; focus: () => void; open: () => void }
  const rows: Row[] = [];
  // 直接关联的证据带来的文献，也要能在“文献”里看到。
  const linkedPapers = new Set(graph.paperLinks.filter((l) => l.nodeId === nodeId).map((l) => paperKeyId(l)));
  for (const link of graph.evidenceLinks.filter((l) => l.nodeId === nodeId)) {
    const item = graph.evidence.find((e) => e.id === link.evidenceId);
    if (!item || linkedPapers.has(paperKeyId(item))) continue;
    linkedPapers.add(paperKeyId(item));
    const paper = { library: item.library, itemKey: item.itemKey };
    rows.push({
      key: paperKeyId(paper), kind: "paper", stance: linkStance(link.relation),
      title: paperLabel(snapshotOf(graph, paper), paper), address: t("source-from-evidence"),
      focus: () => actions.focusEvidence(item.id), open: () => actions.open({ paper }),
    });
  }
  const addressOf = (path: string[]) => path.map((id) => `← ${titleOf(id)}`).join(" ");
  for (const { evidence: item, via, path, stance: value } of inherited.evidence) {
    const page = item.pageLabel ? t("evidence-page", { page: item.pageLabel }) : "";
    rows.push({
      key: item.id, kind: "evidence", stance: value, title: item.finding || item.quote,
      address: [page, addressOf(path)].filter(Boolean).join(" · "),
      focus: () => (graph.nodes.some((n) => n.evidenceId === item.id) ? actions.focusEvidence(item.id) : actions.focusNode(via)),
      open: () => actions.open(evidenceLocator(item)),
    });
  }
  for (const { paper, via, path, stance: value } of inherited.papers) {
    if (rows.some((row) => row.key === paperKeyId(paper))) continue;
    rows.push({
      key: paperKeyId(paper), kind: "paper", stance: value, title: paperLabel(snapshotOf(graph, paper), paper),
      address: addressOf(path), focus: () => actions.focusNode(via), open: () => actions.open({ paper }),
    });
  }
  const passes = (item: { kind: "paper" | "evidence"; stance: SourceStance }) =>
    (kind === "all" || item.kind === kind) && (stance === "all" || item.stance === stance);
  const shownDirect = direct.filter(passes);
  const shownRows = rows.filter(passes);
  const total = direct.length + rows.length;
  return (
    <div data-testid="sources-board">
      <h3 style={{ margin: "0 0 6px" }}>{t("section-sources", { count: total })}</h3>
      {total === 0 ? (
        <Hint>{t("evidence-empty-hint")}</Hint>
      ) : (
        <>
          <div className="rg-control-row rg-source-filter-row" role="group" aria-label={t("directory-filter")}>
            <span className="rg-control-label" aria-hidden="true">{t("directory-filter")}</span>
            <div className="rg-filter-controls" data-testid="source-filter-bar">
              <Select
                aria-label={t("source-filter-kind")}
                data-testid="source-filter-kind"
                value={kind}
                onChange={(event) => setKind(event.target.value as typeof kind)}
              >
                <option value="all">{t("source-filter-kind")}</option>
                <option value="paper">{t("source-filter-paper")}</option>
                <option value="evidence">{t("source-filter-evidence")}</option>
              </Select>
              <Select
                aria-label={t("source-filter-stance")}
                data-testid="source-filter-stance"
                value={stance}
                onChange={(event) => setStance(event.target.value === "all" ? "all" : (Number(event.target.value) as SourceStance))}
              >
                <option value="all">{t("source-filter-stance")}</option>
                <option value={1}>{relations.label("supports")}</option>
                <option value={-1}>{relations.label("contradicts")}</option>
                <option value={0}>{relations.label("qualifies")}</option>
              </Select>
            </div>
          </div>
          {shownDirect.length > 0 && (
            <div className="rg-source-cards">
              {shownDirect.map((item) => <div key={item.key}>{item.element}</div>)}
            </div>
          )}
          {shownRows.length > 0 && (
            <ul className="rg-list" data-testid="inherited-sources">
              {shownRows.map((row) => (
                <li key={row.key}>
                  <button
                    type="button"
                    data-testid={`inherited-${row.key}`}
                    title={`${row.address}\n${t("hint-double-click-open")}`}
                    style={{ flexDirection: "column", alignItems: "stretch", gap: 1 }}
                    onClick={row.focus}
                    onDoubleClick={row.open}
                  >
                    <span style={{ display: "flex", gap: 6 }}>
                      <span style={{ ...line, flex: 1 }}>{row.title}</span>
                      {tag(row.stance)}
                    </span>
                    <small className="rg-muted" style={line}>{row.address}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {shownDirect.length + shownRows.length === 0 && <p className="rg-muted">{t("source-filter-none")}</p>}
        </>
      )}
    </div>
  );
}

export function NodePanel(props: {
  node: GraphNode;
  graph: ProjectGraph;
  sources: SourceReport;
  report: LocateReport | null;
  names: LibraryNames;
  actions: PanelActions;
}): ReactNode {
  const { node, graph, sources, report, names, actions } = props;
  const types = useNodeTypes();
  const { settings } = useSettings();
  const customSpecialTypes = specialNodeTypes(settings).filter(
    (type) => type !== "Paper" && type !== "EvidenceRecord",
  );
  const relations = useRelations();
  const papers = useMemo(() => papersForNode(graph, node.id), [graph, node.id]);
  const paperLinks = graph.paperLinks.filter((link) => link.nodeId === node.id);
  const evidenceLinks = graph.evidenceLinks.filter((link) => link.nodeId === node.id);
  const nodeEvidence = node.evidenceId
    ? graph.evidence.find((e) => e.id === node.evidenceId)
    : undefined;
  const nodePaper: PaperKey | null =
    node.paperLibrary && node.paperItemKey
      ? { library: node.paperLibrary, itemKey: node.paperItemKey }
      : null;
  const update = (patch: Partial<GraphNode>) =>
    actions.apply([{ kind: "node.update", id: node.id, patch }]);
  const isSource = isSourceNodeType(node.type);
  // 当前类型被隐藏或在这台电脑上没有定义时也要能显示出来。
  const typeChoices = types.creatable.includes(node.type)
    ? types.creatable
    : [node.type, ...types.creatable];

  const nodeFields = (
    <>
      <TextField
        label={t("label-body")}
        value={node.body}
        multiline
        testId="node-body"
        onCommit={(body) => update({ body })}
      />
    </>
  );

  return (
    <div className="rg-panel-body" data-testid="node-panel">
      <DevId id={node.id} />
      <div className="rg-kicker">{types.label(node.type)}</div>
      {/* 证据节点的标题在证据卡里改（双击、右键“编辑”或 F2），这里不再单独放一个框。 */}
      {!nodeEvidence && (
        <TextField
          label={t("label-title")}
          value={node.title}
          testId="node-title"
          onCommit={(title) => update({ title })}
        />
      )}
      {!isSource && (
        <SelectField
          label={t("label-type")}
          value={node.type}
          testId="node-type"
          options={typeChoices.map((type) => ({ value: type, label: types.label(type) }))}
          onChange={(type) => update({ type })}
        />
      )}
      {/* 证据节点：标题、审核和内容都在证据卡里。 */}
      {nodeEvidence && (
        <EvidenceCard
          evidence={nodeEvidence}
          graph={graph}
          sources={sources}
          actions={actions}
          rememberAs="evidence-detail"
          title={{ value: node.title, onRename: (title) => update({ title }) }}
        />
      )}
      {/* 证据节点的内容就是证据本身（审核状态、发现、字段都在卡片里），不再显示节点自己的状态和说明。 */}
      {!nodeEvidence && nodeFields}

      {nodePaper && (
        <div className="rg-section">
          <h3>{t("section-paper")}</h3>
          <div className="rg-card">
            <div className="rg-card-title">
              {paperLabel(snapshotOf(graph, nodePaper), nodePaper)}
            </div>
            <RepairBox
              graph={graph}
              paper={nodePaper}
              health={sources.papers[paperKeyId(nodePaper)]}
              actions={actions}
            />
          </div>
        </div>
      )}

      {!isSource && (
        <section
          className="rg-section"
          data-testid="section-linked-nodes"
        >
          <div>
            {sourceTypeEnabled(settings, "Paper") && (
              <SourcesBoard
                graph={graph}
                nodeId={node.id}
                actions={actions}
                inherit={settings.inheritSources}
                direct={[
                  ...evidenceLinks.flatMap((link) => {
                    const evidence = graph.evidence.find((e) => e.id === link.evidenceId);
                    return evidence
                      ? [{
                          key: link.id,
                          kind: "evidence" as const,
                          stance: linkStance(link.relation),
                          element: <EvidenceCard
                            evidence={evidence}
                            graph={graph}
                            sources={sources}
                            actions={actions}
                            link={{ id: link.id, relation: link.relation }}
                          />,
                        }]
                      : [];
                  }),
                  ...paperLinks.map((link) => {
                    const health = sources.papers[paperKeyId(link)];
                    const stance = linkStance(link.relation);
                    const rebind = async () => {
                      const paper = await actions.pickPaper();
                      if (!paper) return;
                      const alreadyLinked = graph.paperLinks.some(other =>
                        other.id !== link.id && other.nodeId === link.nodeId && paperKeyId(other) === paperKeyId(paper),
                      );
                      actions.apply(alreadyLinked
                        ? [{ kind: "paperLink.delete", id: link.id }]
                        : [{ kind: "paperLink.update", id: link.id, patch: { library: paper.library, itemKey: paper.itemKey } }],
                      );
                    };
                    return {
                      key: link.id,
                      kind: "paper" as const,
                      stance,
                      element: (
                        <SourceCard
                          className="rg-card"
                          relation={link.relation}
                          data-testid={"paper-link-" + link.itemKey}
                          title={t("hint-double-click-open")}
                          onDoubleClick={(event) => {
                            if (!isControl(event.target)) actions.open({ paper: link });
                          }}
                          menuItems={[
                            { id: "source-open", label: t("action-open-source"), onSelect: () => actions.open({ paper: link }) },
                            { id: "source-locate", label: t("action-show-in-zotero"), onSelect: () => actions.locate([link]) },
                            {
                              id: "source-rebind",
                              label: t(health && health.status !== "ok" ? "repair-rebind-link" : "repair-rebind-selected"),
                              onSelect: () => void rebind(),
                            },
                            ...sourceRepairItems({ graph, paper: link, health, actions }, true),
                            {
                              id: "source-unlink",
                              label: t("action-unlink"),
                              danger: true,
                              separated: true,
                              onSelect: () => actions.apply([{ kind: "paperLink.delete", id: link.id }]),
                            },
                          ]}
                        >
                          <div className="rg-card-title">{paperLabel(snapshotOf(graph, link), link)}</div>
                          <SelectField
                            label={t("label-review-status")}
                            value={link.reviewStatus}
                            testId={"source-review-" + link.id}
                            options={reviewOptions()}
                            onChange={(reviewStatus: ReviewStatus) =>
                              actions.apply([{ kind: "paperLink.update", id: link.id, patch: { reviewStatus } }])
                            }
                          />
                          <HealthBadge health={health} />
                        </SourceCard>
                      ),
                    };
                  }),
                ]}
              />
            )}
            {customSpecialTypes.map((type) => {
              const linked = graph.nodes.filter(
                (candidate) =>
                  candidate.id !== node.id &&
                  candidate.type === type &&
                  graph.edges.some(
                    (edge) =>
                      (edge.sourceId === node.id && edge.targetId === candidate.id) ||
                      (edge.targetId === node.id && edge.sourceId === candidate.id),
                  ),
              );
              return (
                <PanelSection
                  key={type}
                  id={`linked-${type}`}
                  title={t("section-linked-type", {
                    type: types.label(type),
                    count: linked.length,
                  })}
                >
                  {linked.length === 0 && (
                    <p className="rg-muted">{t("linked-nodes-empty")}</p>
                  )}
                  {linked.map((linkedNode) => (
                    <div
                      className="rg-card"
                      key={linkedNode.id}
                      data-testid={`linked-node-${linkedNode.id}`}
                    >
                      <button
                        type="button"
                        onClick={() => actions.focusNode(linkedNode.id)}
                      >
                        {linkedNode.title}
                      </button>
                      {graph.edges
                        .filter(
                          (edge) =>
                            (edge.sourceId === node.id &&
                              edge.targetId === linkedNode.id) ||
                            (edge.targetId === node.id &&
                              edge.sourceId === linkedNode.id),
                        )
                        .map((edge) => (
                          <div key={edge.id} className="rg-muted">
                            {edge.sourceId === node.id
                              ? t("linked-direction-out")
                              : t("linked-direction-in")}{" "}
                            · {relations.label(edge.type)}
                          </div>
                        ))}
                    </div>
                  ))}
                </PanelSection>
              );
            })}
          </div>
        </section>
      )}

      {report && (
        <LocateResult
          report={report}
          graph={graph}
          names={names}
          onLocate={actions.locate}
        />
      )}

      {/* 新建子节点、删除等操作在画布的右键菜单里。 */}
      {isSource && <Hint>{t("delete-source-hint")}</Hint>}
    </div>
  );
}

/** 本次打开工作台期间展开过的分区。换一个节点时保持展开，免得每次都要再点。 */
const openSections = new Set<string>();

/**
 * 详情面板里可以收起的分区：标题一行带数量，右侧小三角，默认收起。
 * 展开状态在切换节点时保留，重新打开工作台后恢复收起。
 */
function PanelSection(props: {
  id: string;
  title: string;
  children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(() => openSections.has(props.id));
  const toggle = () => {
    if (open) openSections.delete(props.id);
    else openSections.add(props.id);
    setOpen(!open);
  };
  return (
    <div className="rg-section" data-testid={`section-${props.id}`}>
      <button
        type="button"
        className="rg-section-toggle"
        aria-expanded={open}
        data-testid={`section-toggle-${props.id}`}
        onClick={toggle}
        style={{
          display: "flex",
          alignItems: "center",
          width: "100%",
          padding: 0,
          border: "none",
          background: "transparent",
          textAlign: "start",
          cursor: "pointer",
        }}
      >
        <h3 style={{ flex: 1, margin: 0 }}>{props.title}</h3>
        <span
          aria-hidden="true"
          style={{
            flex: "none",
            width: 20,
            textAlign: "center",
            color: "var(--rg-muted)",
          }}
        >
          <Caret open={open} />
        </span>
      </button>
      {open && props.children}
    </div>
  );
}

type SideChoice = Side | "auto";

const sideOptions = (): { value: SideChoice; label: string }[] => [
  { value: "auto", label: t("side-auto") },
  ...SIDE_NAMES.map((side) => ({ value: side, label: t(`side-${side}`) })),
];

export function EdgePanel(props: {
  edgeId: string;
  graph: ProjectGraph;
  actions: PanelActions;
}): ReactNode {
  const { edgeId, graph, actions } = props;
  const relations = useRelations();
  const [kind, id] = edgeId.split(":") as ["edge" | "paperLink" | "evidenceLink", string];
  const source =
    kind === "edge"
      ? graph.edges.find((e) => e.id === id)
      : kind === "paperLink"
        ? graph.paperLinks.find((e) => e.id === id)
        : graph.evidenceLinks.find((e) => e.id === id);
  if (!source) return null;
  const anchor = graph.anchors.find((a) => a.edgeKey === edgeId);
  const relation =
    "type" in source ? source.type : (source as { relation: RelationType }).relation;
  const patchRelation = (next: RelationType): Operation =>
    kind === "edge"
      ? { kind: "edge.update", id, patch: { type: next } }
      : kind === "paperLink"
        ? { kind: "paperLink.update", id, patch: { relation: next } }
        : { kind: "evidenceLink.update", id, patch: { relation: next } };
  const patchRationale = (rationale: string): Operation =>
    kind === "edge"
      ? { kind: "edge.update", id, patch: { rationale } }
      : kind === "paperLink"
        ? { kind: "paperLink.update", id, patch: { rationale } }
        : { kind: "evidenceLink.update", id, patch: { rationale } };
  return (
    <div className="rg-panel-body" data-testid="edge-panel">
      <div className="rg-kicker">{t("panel-relation")}</div>
      <DevId id={edgeId} />
      <SelectField
        label={t("label-relation")}
        value={relation}
        testId="edge-relation"
        options={relationOptions(relations, kind === "edge" ? ["cites"] : [], relation)}
        onChange={(next: RelationType) => actions.apply([patchRelation(next)])}
      />
      <TextField
        label={t("label-rationale")}
        value={source.rationale}
        multiline
        testId="edge-rationale"
        onCommit={(rationale) => actions.apply([patchRationale(rationale)])}
      />
      <SelectField
        label={t("label-edge-source-side")}
        value={anchor?.sourceSide ?? "auto"}
        testId="edge-source-side"
        options={sideOptions()}
        onChange={(next: SideChoice) =>
          actions.setEdgeAnchor({
            edgeKey: edgeId,
            sourceSide: next === "auto" ? null : next,
            targetSide: anchor?.targetSide ?? null,
          })
        }
      />
      <SelectField
        label={t("label-edge-target-side")}
        value={anchor?.targetSide ?? "auto"}
        testId="edge-target-side"
        options={sideOptions()}
        onChange={(next: SideChoice) =>
          actions.setEdgeAnchor({
            edgeKey: edgeId,
            sourceSide: anchor?.sourceSide ?? null,
            targetSide: next === "auto" ? null : next,
          })
        }
      />
      {"reviewStatus" in source && (
        <SelectField
          label={t("label-review-status")}
          value={source.reviewStatus}
          options={reviewOptions()}
          onChange={(reviewStatus: ReviewStatus) =>
            actions.apply([
              kind === "edge"
                ? { kind: "edge.update", id, patch: { reviewStatus } }
                : { kind: "paperLink.update", id, patch: { reviewStatus } },
            ])
          }
        />
      )}
    </div>
  );
}

export function EvidenceListPanel(props: {
  graph: ProjectGraph;
  sources: SourceReport;
  actions: PanelActions;
  /** 画布上选中的节点，用来高亮对应的证据卡。 */
  selectedNodeIds: readonly string[];
}): ReactNode {
  const { graph, sources, actions, selectedNodeIds } = props;
  const selectedEvidence = new Set(
    graph.nodes
      .filter((n) => n.evidenceId && selectedNodeIds.includes(n.id))
      .map((n) => n.evidenceId),
  );
  return (
    <div className="rg-panel-body" data-testid="evidence-panel">
      {graph.evidence.length === 0 && <Hint>{t("evidence-empty-hint")}</Hint>}
      {graph.evidence.map((evidence) => (
        <EvidenceCard
          key={evidence.id}
          evidence={evidence}
          graph={graph}
          sources={sources}
          actions={actions}
          selected={selectedEvidence.has(evidence.id)}
          onSelect={() => actions.focusEvidence(evidence.id)}
        />
      ))}
    </div>
  );
}

const showValue = (value: unknown) =>
  value === null || value === undefined || value === "" ? "∅" : String(value);

/** 差异里显示的字段名。以后新增字段没翻译时，显示原名也比空白好。 */
const KNOWN_FIELDS = new Set([
  "title",
  "description",
  "stage",
  "type",
  "body",
  "status",
  "provenance",
  "sourceId",
  "targetId",
  "rationale",
  "reviewStatus",
  "relation",
  "nodeId",
  "library",
  "itemKey",
  "attachmentKey",
  "annotationKey",
  "pageIndex",
  "pageLabel",
  "quote",
  "finding",
  "population",
  "design",
  "outcome",
  "resultValue",
  "extractedBy",
  "reviewer",
  "reviewedBy",
]);
const fieldLabel = (field: string) =>
  KNOWN_FIELDS.has(field) ? t(`field-${field}`) : field;

function ChangeList(props: { changes: readonly VersionChange[] }): ReactNode {
  if (props.changes.length === 0) return <p className="rg-muted">{t("diff-none")}</p>;
  return (
    <ul className="rg-diff" data-testid="version-diff">
      {props.changes.map((change) => (
        <li key={`${change.entity}/${change.id}`} className={`rg-diff-${change.action}`}>
          <div>
            {t(`diff-${change.action}`)} {t(`entity-${change.entity}`)}
            {change.title ? `：${change.title}` : ""}
          </div>
          {change.fields.map(({ field, before, after }) => (
            <div key={field} className="rg-muted">
              {fieldLabel(field)}：{showValue(before)} → {showValue(after)}
            </div>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** 一个版本的详情：这一批改了什么、和当前有什么不同、当时图上有什么。 */
function VersionDetail(props: {
  projectId: string;
  batchId: number;
  onRestore: (batchId: number) => void;
  onClose: () => void;
}): ReactNode {
  const { projectId, batchId } = props;
  const types = useNodeTypes();
  const [data, setData] = useState<{
    changes: VersionChange[];
    toCurrent: VersionChange[];
    state: VersionState;
  } | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      call("versionDiff", { projectId, batchId }),
      call("versionRestorePreview", { projectId, batchId }),
      call("versionState", { projectId, batchId }),
    ]).then(
      ([changes, toCurrent, state]) => {
        if (!cancelled) setData({ changes, toCurrent, state });
      },
      (e) => {
        if (!cancelled) setError(describeError(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [projectId, batchId]);

  if (error) return <p className="rg-error">{error}</p>;
  if (!data) return <p className="rg-muted">{t("loading")}</p>;
  return (
    <div className="rg-version" data-testid="version-detail">
      <h3>{t("version-changes")}</h3>
      <ChangeList changes={data.changes} />
      <h3>{t("version-to-current")}</h3>
      <ChangeList changes={data.toCurrent} />
      <h3>{t("version-preview", { count: data.state.nodes.length })}</h3>
      <ul className="rg-paper-preview" data-testid="version-preview">
        {data.state.nodes.map((node) => (
          <li key={node.id}>
            {types.label(node.type)}：{node.title}
          </li>
        ))}
      </ul>
      <div className="rg-card-row">
        <button
          type="button"
          data-testid="version-restore"
          disabled={data.toCurrent.length === 0}
          onClick={() => {
            if (confirming) props.onRestore(batchId);
            else setConfirming(true);
          }}
          onBlur={() => setConfirming(false)}
        >
          {confirming ? t("action-confirm-restore") : t("action-restore-version")}
        </button>
        <button type="button" className="rg-ghost" onClick={props.onClose}>
          {t("action-close")}
        </button>
      </div>
    </div>
  );
}

export function HistoryPanel(props: {
  projectId: string;
  entries: OpLogEntry[];
  commits: VersionCommit[];
  selectedNodeId: string | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onCommit: (message: string, frozen: boolean) => Promise<void>;
  onRestore: (batchId: number) => void;
  onExportHistory: () => void;
  onExportEvidence: () => void;
}): ReactNode {
  const { entries, commits, selectedNodeId, canUndo, canRedo, onUndo, onRedo } = props;
  const [message, setMessage] = useState("");
  const [frozen, setFrozen] = useState(false);
  const [onlyNode, setOnlyNode] = useState(false);
  const [openBatch, setOpenBatch] = useState<number | null>(null);
  const commitsByBatch = useMemo(() => {
    const map = new Map<number, VersionCommit[]>();
    for (const commit of commits)
      map.set(commit.batchId, [...(map.get(commit.batchId) ?? []), commit]);
    return map;
  }, [commits]);
  const shown =
    onlyNode && selectedNodeId
      ? entries.filter(
          (entry) =>
            entry.ops.some((op) => op.entityId === selectedNodeId) ||
            entry.layoutNodeIds?.includes(selectedNodeId),
        )
      : entries;

  return (
    <div className="rg-panel-body" data-testid="history-panel">
      <form
        className="rg-commit-form"
        onSubmit={(event) => {
          event.preventDefault();
          void props.onCommit(message, frozen).then(() => {
            setMessage("");
            setFrozen(false);
          });
        }}
      >
        <input
          type="text"
          value={message}
          placeholder={t("placeholder-commit")}
          data-testid="commit-message"
          onChange={(event) => setMessage(event.target.value)}
        />
        <label className="rg-check">
          <input
            type="checkbox"
            checked={frozen}
            data-testid="commit-frozen"
            onChange={(event) => setFrozen(event.target.checked)}
          />
          <span>{t("label-commit-frozen")}</span>
        </label>
        <button type="submit" data-testid="commit-submit" disabled={!message.trim()}>
          {t("action-commit")}
        </button>
      </form>
      <div className="rg-card-row">
        <button type="button" disabled={!canUndo} onClick={onUndo}>
          {t("action-undo")}
        </button>
        <button type="button" disabled={!canRedo} onClick={onRedo}>
          {t("action-redo")}
        </button>
        <button
          type="button"
          data-testid="export-history"
          onClick={props.onExportHistory}
        >
          {t("action-export-history")}
        </button>
        {sourceTypeEnabled(useSettings().settings, "EvidenceRecord") && <button
          type="button"
          data-testid="export-evidence"
          onClick={props.onExportEvidence}
        >
          {t("action-export-evidence")}
        </button>}
      </div>
      {selectedNodeId && (
        <label className="rg-check">
          <input
            type="checkbox"
            checked={onlyNode}
            data-testid="history-only-node"
            onChange={(event) => setOnlyNode(event.target.checked)}
          />
          <span>{t("label-history-only-node")}</span>
        </label>
      )}
      <ol className="rg-history">
        {shown.map((entry) => (
          <li
            key={entry.batchId}
            className={entry.revertedBy ? "is-reverted" : ""}
            data-testid="history-entry"
          >
            <div className="rg-muted">
              {new Date(entry.at).toLocaleString()} · {t(`origin-${entry.origin}`)}
            </div>
            {commitsByBatch.get(entry.batchId)?.map((commit) => (
              <div key={commit.id} className="rg-commit" data-testid="version-commit">
                {commit.frozen && <span className="rg-tag">{t("label-frozen")}</span>}{" "}
                {commit.message}
              </div>
            ))}
            {entry.reason && !commitsByBatch.has(entry.batchId) && (
              <div>{entry.reason}</div>
            )}
            {entry.ops.slice(0, 6).map((op, index) => (
              <div key={index}>
                {t(`op-${op.action}`)} {t(`entity-${op.entity}`)}
                {op.title ? `：${op.title}` : ""}
              </div>
            ))}
            {entry.ops.length > 6 && (
              <div className="rg-muted">
                {t("history-more", { count: entry.ops.length - 6 })}
              </div>
            )}
            <button
              type="button"
              className="rg-ghost"
              data-testid="version-open"
              onClick={() =>
                setOpenBatch(openBatch === entry.batchId ? null : entry.batchId)
              }
            >
              {t("action-view-version")}
            </button>
            {openBatch === entry.batchId && (
              <VersionDetail
                projectId={props.projectId}
                batchId={entry.batchId}
                onRestore={(batchId) => {
                  setOpenBatch(null);
                  props.onRestore(batchId);
                }}
                onClose={() => setOpenBatch(null)}
              />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** 证据导出表：供论文写作和存档。 */
/** 设置里正在用的证据字段（纯文本模式下没有）和它们的显示名称。 */
function shownEvidenceFields(config: WorkbenchSettings["evidence"]) {
  if (config.mode === "text") return [];
  return config.fields.map((field) => ({
    id: field.id,
    label:
      field.label ||
      (isBuiltinEvidenceField(field.id) ? t(`evidence-field-${field.id}`) : field.id),
  }));
}

export function evidenceTableCsv(
  graph: ProjectGraph,
  config: WorkbenchSettings["evidence"],
): string {
  const fields = shownEvidenceFields(config);
  const rows: unknown[][] = [
    [
      t("export-header-node"),
      t("export-header-paper"),
      ...fields.map((field) => field.label),
      t("label-finding"),
      t("section-evidence-detail"),
      t("label-relation"),
      t("export-header-location"),
      t("label-review-status"),
      t("label-rationale"),
    ],
  ];
  for (const link of graph.evidenceLinks) {
    const evidence = graph.evidence.find((row) => row.id === link.evidenceId);
    const node = graph.nodes.find((row) => row.id === link.nodeId);
    if (!evidence || !node) continue;
    const paper = { library: evidence.library, itemKey: evidence.itemKey };
    rows.push([
      node.title,
      paperLabel(snapshotOf(graph, paper), paper),
      ...fields.map((field) => fieldValue(evidence, field.id)),
      evidence.finding,
      evidence.quote,
      t(`relation-${link.relation}`),
      evidence.pageLabel ?? "",
      t(`review-${evidence.reviewStatus}`),
      link.rationale,
    ]);
  }
  return toCsv(rows);
}
