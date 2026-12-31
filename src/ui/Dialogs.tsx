import {useShortcutOrder} from "./useShortcutOrder";
import { connectionEndpoints } from "../domain/connect";
import { DEFAULT_LAYER, defaultLayerId, layersFor, projectLayer } from "../domain/layers";
import { isSourceNodeType } from "../domain/vocabulary";
import { rootNodeType } from "../domain/nodeTypes";
import { hierarchyRelation } from "../domain/structure";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { childPosition } from "../domain/layout";
import {
  paperKeyId,
  type GraphNode,
  type LayoutPosition,
  type Operation,
  type PaperRef,
  type Project,
} from "../domain/model";
import type { EvidenceDraft } from "../domain/source";
import type { RelationType, ReviewStatus } from "../domain/vocabulary";
import type { ProjectGraph } from "../shared/api";
import { call, describeError, newId } from "./api";
import { positionsFor } from "./Canvas";
import { Modal, SelectField, relationOptions, reviewOptions } from "./common";
import { t } from "./l10n";
import { Select } from "./Select";
import { useFeatures, useNodeTypes, useRelations, useSettings } from "./settings";
import { FIELD_VALUE_LIMIT, isBuiltinEvidenceField } from "../domain/evidenceFields";

const isSourceNode = (node: GraphNode) => isSourceNodeType(node.type);

export interface DialogResult {
  projectId: string;
  selectNodeId: string | null;
  layerId?: string;
  addedPapers?: number;
}

/** 对话框顶部的小字下拉：看起来是一行路径，点开才是选择框。 */
const TARGET_CRUMB = {
  width: "auto",
  maxWidth: 200,
  padding: "1px 2px",
  border: "none",
  background: "transparent",
  color: "inherit",
  fontSize: 12,
  cursor: "pointer",
} as const;

/** 选择目标项目和节点。还没有项目时可以就地新建，从 Zotero 出发的流程不会卡住。 */
function useTarget(
  projects: readonly Project[],
  initialProject: string | null,
  initialNode: string | null,
  initialLayer: string = DEFAULT_LAYER,
  connectNode: boolean | "optional" = true,
) {
  const [projectId, setProjectId] = useState(
    initialProject ?? projects[projects.length - 1]?.id ?? "",
  );
  const [nodeId, setNodeId] = useState(initialNode ?? "");
  const types = useNodeTypes();
  const [rawGraph, setGraph] = useState<ProjectGraph | null>(null);
  const [selectedLayer,setLayer]=useState(initialLayer);
  const layersOn=useFeatures().layers;
  const rootType=rootNodeType(useSettings().settings);
  // 项目切换后，旧项目的数据不能继续作为新项目的写入目标。
  const loadedGraph = rawGraph?.project.id === projectId ? rawGraph : null;
  const layerId = loadedGraph && layersOn && layersFor(loadedGraph).layers.some((layer) => layer.id === selectedLayer)
    ? selectedLayer
    : loadedGraph ? defaultLayerId(loadedGraph) : DEFAULT_LAYER;
  const graph = useMemo(() => loadedGraph ? projectLayer(loadedGraph, layerId) : null, [loadedGraph, layerId]);
  const [newTitle, setNewTitle] = useState("");

  useEffect(() => {
    let current = true;
    if (!projectId) {
      setGraph(null);
      return;
    }
    void call("getGraph", { projectId }).then((loaded) => {
      if (current) setGraph(loaded);
    });
    return () => {
      current = false;
    };
  }, [projectId]);

  const nodes = useMemo(() => (graph?.nodes ?? []).filter((n) => !isSourceNode(n)), [graph]);

  // 默认选中第一个节点（根节点）；项目切换后旧的节点已不在列表里。
  useEffect(() => {
    if (connectNode === "optional") {
      if (graph && nodeId && !nodes.some(n => n.id === nodeId)) setNodeId("");
      return;
    }
    if (nodes.length > 0 && !nodes.some((n) => n.id === nodeId)) {
      setNodeId(nodes[0]!.id);
    }
  }, [nodes, nodeId, graph, connectNode]);

  const picker = projects.length > 0 ? (
    <>
      {/* 项目和图层几乎不用改，缩成一行小字，真要换时点开即可。 */}
      <div style={{ display: "flex", alignItems: "center", gap: 2, fontSize: 12, color: "var(--rg-muted)" }}>
        <Select
          aria-label={t("label-project")}
          title={t("label-project")}
          data-testid="target-project"
          value={projectId}
          style={TARGET_CRUMB}
          onChange={(event) => {
            const id = event.target.value;
            setProjectId(id);
            setLayer(id === initialProject ? initialLayer : DEFAULT_LAYER);
          }}
        >
          {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
        </Select>
        {layersOn && rawGraph && layersFor(rawGraph).layers.length > 1 && (
          <>
            <span aria-hidden="true">›</span>
            <Select
              aria-label={t("layer-active")}
              title={t("layer-active")}
              data-testid="target-layer"
              value={layerId}
              style={TARGET_CRUMB}
              onChange={(event) => setLayer(event.target.value)}
            >
              {layersFor(rawGraph).layers.map((layer) => (
                <option key={layer.id} value={layer.id}>{layer.title || t("layer-default")}</option>
              ))}
            </Select>
          </>
        )}
      </div>
      {connectNode && <SelectField
        label={t("label-target-node")}
        value={nodeId}
        testId="target-node"
        options={connectNode === "optional" ? [{value:"",label:t("evidence-target-none")}, ...nodes.map(n => ({value:n.id,label:`${types.label(n.type)} · ${n.title}`}))] : nodes.length ? nodes.map((n) => ({
          value: n.id,
          label: `${types.label(n.type)} · ${n.title}`,
        })) : [{value:"",label:t("layer-new-root")}]}
        onChange={setNodeId}
      />}
    </>
  ) : (
    <label className="rg-field">
      <span>{t("label-new-project")}</span>
      <input
        type="text"
        value={newTitle}
        data-testid="target-new-project"
        placeholder={t("placeholder-project-title")}
        onChange={(event) => setNewTitle(event.target.value)}
      />
    </label>
  );

  /** 返回写入目标；没有项目时生成建项目的操作。 */
  const resolve = () => {
    if (projects.length > 0) {
      if(!graph)throw new Error(t("error-layer-data"));
      if (!connectNode || (connectNode === "optional" && !nodeId)) return {projectId, layerId, nodeId:"", graph, setup:[] as Operation[], layout:[] as LayoutPosition[]};
      const targetNode=nodes.find(n=>n.id===nodeId);
      if(!targetNode && nodes.length)throw new Error(t("error-layer-endpoint"));
      const id=targetNode?.id??newId();
      return { projectId, layerId, nodeId:id, graph,
        setup: targetNode?[] as Operation[]:[{kind:"node.create",value:{id,projectId,type:rootType,title:graph.project.title}}] as Operation[],
        layout: [] as LayoutPosition[] };

    }
    const title=newTitle.trim()||t("project-untitled");
    const id = newId();
    if (!connectNode || connectNode === "optional") return {projectId:id, layerId:DEFAULT_LAYER, nodeId:"", graph:null, setup:[{kind:"project.create",value:{id,title}}] as Operation[],layout:[] as LayoutPosition[]};
    const rootId = newId();
    return {
      projectId: id,
      layerId:DEFAULT_LAYER,
      nodeId: rootId,
      graph: null,
      setup: [
        { kind: "project.create", value: { id, title } },
        {
          kind: "node.create",
          value: { id: rootId, projectId: id, type: rootType, title },
        },
      ] as Operation[],
      layout: [{ nodeId: rootId, x: 0, y: 0 }] as LayoutPosition[],
    };
  };
  // 目标项目的数据还在读取时不能提交，否则会报“图层数据不可用”。
  const ready = projects.length === 0 || !projectId || graph !== null;
  return { picker, resolve, ready };
}

/** 依次给新节点找不重叠的位置。 */
function placer(graph: ProjectGraph | null, parentId: string | null, seed: LayoutPosition[]) {
  const positions = graph ? positionsFor(graph) : new Map<string, { x: number; y: number }>();
  for (const { nodeId, x, y } of seed) positions.set(nodeId, { x, y });
  const taken = [...positions.values()];
  const parent = parentId ? positions.get(parentId) : undefined;
  return (nodeId: string): LayoutPosition => {
    const position = childPosition(parent, taken);
    taken.push(position);
    return { nodeId, ...position };
  };
}

/** 默认选中的关系；用户在设置里删掉了它时，换成剩下的第一个。 */
function preferredRelation(
  relations: { label: (relation: RelationType) => string; listed: readonly RelationType[] },
  preferred: RelationType,
  exclude: readonly RelationType[],
): RelationType {
  if (relations.listed.includes(preferred) && !exclude.includes(preferred)) return preferred;
  return relationOptions(relations, exclude)[0]?.value ?? preferred;
}

export function RelationDialog(props: {
  source: GraphNode;
  sources?: GraphNode[];
  target: GraphNode;
  onSubmit: (relation: RelationType, rationale: string) => void;
  onClose: () => void;
}): ReactNode {
  const { source, target } = props;
  const directions = (props.sources ?? [source]).map(node => connectionEndpoints(node, target));
  const outgoing = directions.filter(direction => direction.source.id !== target.id);
  const incoming = directions.filter(direction => direction.source.id === target.id);
  const nodeLabel = (nodes: GraphNode[]) => nodes.length === 1
    ? nodes[0]!.title
    : t("batch-connect-sources", { count: nodes.length });
  const relations = useRelations();
  const [rationale, setRationale] = useState("");
  const sorting=useShortcutOrder("relations");
  const choices=relationOptions(relations,["cites"]);
  useEffect(()=>{if(!sorting.numbered)return;const choose=(event:KeyboardEvent)=>{
    if(event.ctrlKey||event.altKey||event.metaKey||event.isComposing||event.repeat)return;
    if((event.target as HTMLElement)?.closest?.("input,textarea,[contenteditable=true]"))return;
    const choice=choices.find(choice=>sorting.numberFor(choice.value)===Number(event.key));
    if(/^[1-9]$/.test(event.key) && choice){event.preventDefault();event.stopPropagation();props.onSubmit(choice.value,rationale);}
  };window.addEventListener("keydown",choose,true);return()=>window.removeEventListener("keydown",choose,true);},[choices,props.onSubmit,rationale,sorting.numbered,sorting.catalogue]);

  return (
    <Modal title={t("dialog-relation-title")} onClose={props.onClose} back={{ onClick: props.onClose }}>
      <div className="rg-muted" data-testid="relation-direction">
        {outgoing.length > 0 && <p>{nodeLabel(outgoing.map(direction => direction.source))} → {target.title}</p>}
        {incoming.length > 0 && <p>{target.title} → {nodeLabel(incoming.map(direction => direction.target))}</p>}
      </div>
      <div className="rg-relation-choices">{choices.map((choice,index)=><button key={choice.value} className="rg-relation-choice" {...sorting.handlers(choice.value,true)} type="button" data-testid={`quick-relation-${index+1}`} onClick={()=>{if(!sorting.consumeClick())props.onSubmit(choice.value,rationale);}}>{sorting.numbered && sorting.numberFor(choice.value)!==null && <kbd>{sorting.numberFor(choice.value)}</kbd>}<span>{choice.label}</span></button>)}</div>
      <label className="rg-field">
        <span>{t("label-rationale")}</span>
        <textarea
          rows={3}
          value={rationale}
          data-testid="relation-rationale"
          onChange={(event) => setRationale(event.target.value)}
        />
      </label>
    </Modal>
  );
}

export function LinkPapersDialog(props: {
  papers: PaperRef[];
  projects: readonly Project[];
  projectId: string | null;
  layerId?: string;
  nodeId: string | null;
  onDone: (result: DialogResult) => void;
  onClose: () => void;
  onBack: () => void;
}): ReactNode {
  const [papers,setPapers] = useState(props.papers);
  const relations = useRelations();
  const target = useTarget(props.projects, props.projectId, props.nodeId, props.layerId);
  // 不能未经核查就把所有文献标为“支持”（PRD 5.2），默认只是关联。
  const [relation, setRelation] = useState<RelationType>("cites");
  const [createNodes, setCreateNodes] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError("");
    setBusy(true);
    try {
      const { projectId, layerId, nodeId, graph, setup, layout } = target.resolve();
      const ops: Operation[] = [...setup];
      const positions = [...layout];
      const place = placer(graph, nodeId, layout);
      const linked = new Set(
        (graph?.paperLinks ?? [])
          .filter((link) => link.nodeId === nodeId)
          .map((link) => paperKeyId(link)),
      );
      const paperNodes = new Set(
        (graph?.nodes ?? []).flatMap((n) =>
          n.paperLibrary && n.paperItemKey
            ? [paperKeyId({ library: n.paperLibrary, itemKey: n.paperItemKey })]
            : [],
        ),
      );
      const addedPapers = new Set<string>();
      for (const paper of papers) {
        const id = paperKeyId(paper);
        if (!linked.has(id)) {
          addedPapers.add(id);
          linked.add(id);
          ops.push({
            kind: "paperLink.create",
            value: {
              projectId,
              nodeId,
              library: paper.library,
              itemKey: paper.itemKey,
              relation,
            },
          });
        }
        if (createNodes && !paperNodes.has(id)) {
          addedPapers.add(id);
          paperNodes.add(id);
          const paperNodeId = newId();
          ops.push({
            kind: "node.create",
            value: {
              id: paperNodeId,
              projectId,
              type: "Paper",
              title: paper.snapshot.title || paper.itemKey,
              paperLibrary: paper.library,
              paperItemKey: paper.itemKey,
            },
          });
          positions.push(place(paperNodeId));
        }
      }
      if (ops.length > 0) {
        await call("applyOps", { projectId, layerId, ops, layout: positions });
      }
      props.onDone({ projectId, layerId, selectNodeId: nodeId, addedPapers: addedPapers.size });
    } catch (e) {
      setError(describeError(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t("dialog-link-title", { count: papers.length })}
      onClose={props.onClose}
      back={{ onClick: props.onBack, disabled: busy }}
      confirm={{
        label: t("action-link"),
        testId: "link-submit",
        disabled: busy || !target.ready,
        onClick: () => void submit(),
      }}
    >
      <button type="button" disabled={busy} onClick={()=>void call("pickPapers",{multiple:true}).then(items=>{if(items.length)setPapers(items);}).catch(e=>setError(describeError(e)))}>{t("action-choose-papers")}</button>
      <ul className="rg-paper-preview" data-testid="link-papers-list">
        {papers.map((paper) => (
          <li key={paperKeyId(paper)}>{paper.snapshot.title || paper.itemKey}</li>
        ))}
      </ul>
      {target.picker}
      <SelectField
        label={t("label-relation")}
        value={relation}
        testId="link-relation"
        options={relationOptions(relations)}
        onChange={setRelation}
      />
      <label className="rg-check">
        <input
          type="checkbox"
          checked={createNodes}
          data-testid="link-create-nodes"
          onChange={(event) => setCreateNodes(event.target.checked)}
        />
        <span>{t("label-create-paper-nodes")}</span>
      </label>
      {error && <p className="rg-error">{error}</p>}
    </Modal>
  );
}

/** 默认字段沿用原来的测试 ID，已有的界面用例不用改。 */
const LEGACY_TEST_IDS: Record<string, string> = {
  population: "evidence-population",
  design: "evidence-design",
  outcome: "evidence-outcome",
  resultValue: "evidence-value",
};

/** 把字段值分到证据的列：默认字段各有一列，自己加的合成 fields（JSON）。 */
function evidenceColumns(values: Record<string, string>) {
  const columns = { population: "", design: "", outcome: "", resultValue: "" };
  const custom: Record<string, string> = {};
  for (const [id, raw] of Object.entries(values)) {
    const value = raw.trim().slice(0, FIELD_VALUE_LIMIT);
    if (!value) continue;
    if (isBuiltinEvidenceField(id)) columns[id] = value;
    else custom[id] = value;
  }
  return { ...columns, fields: JSON.stringify(custom) };
}

export function EvidenceDialog(props: {
  draft: EvidenceDraft;
  remaining: number;
  projects: readonly Project[];
  projectId: string | null;
  layerId?: string;
  nodeId: string | null;
  /** 拖到画布空白处：证据节点放在这里，不连到别的节点。 */
  dropAt?: { x: number; y: number };
  onDone: (result: DialogResult) => void;
  onClose: () => void;
}): ReactNode {
  const { draft } = props;
  const target = useTarget(props.projects, props.projectId, props.nodeId, props.layerId, "optional");
  const relations = useRelations();
  const [relation, setRelation] = useState<RelationType | "">("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const defaultName = draft.quote.trim() || draft.title;
  const [reviewStatus, setReviewStatus] = useState<ReviewStatus>("suggested");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError("");
    setBusy(true);
    try {
      const resolved = target.resolve();
      const dropped = resolved.projectId === props.projectId && resolved.layerId === props.layerId ? props.dropAt : null;
      const { projectId, layerId, nodeId, graph, setup, layout } = resolved;
      const evidenceId = newId();
      const evidenceNodeId = newId();
      const title = name.trim() || defaultName;
      const place = dropped ? (id: string): LayoutPosition => ({ nodeId: id, ...dropped }) : placer(graph, nodeId, layout);
      const ops: Operation[] = [
        ...setup,
        {
          kind: "evidence.create",
          value: {
            id: evidenceId,
            library: draft.paper.library,
            itemKey: draft.paper.itemKey,
            attachmentKey: draft.attachmentKey,
            annotationKey: draft.annotationKey,
            pageIndex: draft.pageIndex,
            pageLabel: draft.pageLabel,
            quote: draft.quote,
            finding: draft.quote.trim() ? "" : draft.title,
            extractedBy: "human",
            reviewStatus,
          },
        },
        {
          kind: "node.create",
          value: {
            id: evidenceNodeId,
            projectId,
            type: "EvidenceRecord",
            title,
            body: description,
            evidenceId,
            provenance: "source",
          },
        },
        ...(nodeId && relation ? [{kind:"evidenceLink.create" as const,value:{projectId,evidenceId,nodeId,relation,rationale:""}}] : []),
      ];
      await call("applyOps", {
        projectId,
        layerId,
        ops,
        layout: [...layout, place(evidenceNodeId)],
      });
      props.onDone({ projectId, layerId, selectNodeId: evidenceNodeId });
    } catch (e) {
      setError(describeError(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={
        props.remaining > 0
          ? t("dialog-evidence-title-more", { remaining: props.remaining })
          : t("dialog-evidence-title")
      }
      onClose={props.onClose}
      back={{ onClick: props.onClose, disabled: busy }}
      confirm={{
        label: t("action-save-evidence"),
        testId: "evidence-submit",
        disabled: busy || !target.ready,
        onClick: () => void submit(),
      }}
    >
      <label className="rg-field">
        <span>{t("evidence-name-label")}</span>
        <input type="text" data-testid="evidence-name" value={name} placeholder={defaultName}
          onChange={event => setName(event.target.value)}/>
      </label>
      <label className="rg-field">
        <span>{t("label-body")}</span>
        <textarea data-testid="evidence-description" value={description} rows={3}
          onChange={event => setDescription(event.target.value)}/>
      </label>
      <blockquote className="rg-quote" data-testid="evidence-quote">
        {draft.quote || t("evidence-no-quote")}
      </blockquote>
      <p className="rg-muted">
        {draft.title}
        {draft.pageLabel ? ` · ${t("evidence-page", { page: draft.pageLabel })}` : ""}
      </p>
      {target.picker}
      {props.projects.length === 0 && <SelectField label={t("label-target-node")} value="" testId="target-node"
        options={[{value:"",label:t("evidence-target-none")}]} onChange={() => {}}/>}
      <div className="rg-grid-2">
        <SelectField label={t("label-relation")} value={relation} testId="evidence-relation"
          options={[{value:"",label:t("evidence-target-none")},...relationOptions(relations,["cites"])]} onChange={setRelation}/>

        <SelectField
          label={t("label-review-status")}
          value={reviewStatus}
          testId="evidence-review"
          options={reviewOptions().filter((option) => option.value !== "broken_source")}
          onChange={setReviewStatus}
        />
      </div>
      {error && <p className="rg-error">{error}</p>}
    </Modal>
  );
}
