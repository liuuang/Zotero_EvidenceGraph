import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type WorkbenchSettings } from "../../src/domain/settings";
import { handleMcpBody, type McpServerInfo } from "../../src/mcp/protocol";
import {
  SERVER_INSTRUCTIONS,
  createMcpTools,
  describeToolError,
} from "../../src/mcp/tools";
import type { ZoteroAdapter } from "../../src/zotero/ZoteroAdapter";
import { createEnv, seedProject, type Env } from "./_helpers";

const PAPER = { library: "u", itemKey: "PAPER1" } as const;
const SNAPSHOT = { title: "论文", creators: "张", year: "2024", publication: "", doi: "" };

const fakeAdapter = {
  getSnapshot: async (paper: { itemKey: string }) =>
    paper.itemKey === PAPER.itemKey ? SNAPSHOT : null,
  checkSource: async (locator: { annotationKey?: string | null }) =>
    locator.annotationKey === "GONE"
      ? { status: "erased", scope: "annotation" }
      : { status: "ok", scope: "paper" },
  searchPapers: async () => [{ ...PAPER, ...SNAPSHOT }],
  getSelectedPapers: async () => [PAPER],
  getPaperDetails: async () => null,
  readPaperText: async () => ({ attachmentKey: "ATT", text: "abcdefghij" }),
  previewSource: async () => null,
} as unknown as ZoteroAdapter;

let env: Env;
let server: McpServerInfo;
let nextRpcId = 0;

async function rpc(method: string, params?: unknown): Promise<any> {
  return handleMcpBody({ jsonrpc: "2.0", id: ++nextRpcId, method, params }, server);
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const { result } = await rpc("tools/call", { name, arguments: args });
  const text = result.content[0].text as string;
  return result.isError ? { error: text } : { value: JSON.parse(text) };
}

async function apply(changes: unknown[], projectId = "p1") {
  return call("apply_changes", { projectId, changes, reason: "用户要求" });
}

const createdBy = async (projectId = "p1") => (await env.repository.getGraph(projectId))!;

beforeEach(async () => {
  env = await createEnv();
  await seedProject(env);
  server = {
    version: "1",
    instructions: SERVER_INSTRUCTIONS,
    describeError: describeToolError,
    tools: createMcpTools({
      mutation: env.mutation,
      repository: env.repository,
      adapter: fakeAdapter,
      versions: env.versions,
      newId: env.newId,
      checkSources: async () => ({ papers: {}, evidence: {} }),
      settings: async () => settings,
    }),
  };
});

let settings: WorkbenchSettings = DEFAULT_SETTINGS;
beforeEach(() => {
  settings = DEFAULT_SETTINGS;
});

describe("自定义节点类型", () => {
  const scale = {
    id: "custom:scale01" as const,
    label: "量表",
    color: "#123456",
    description: "研究中用到的量表",
  };

  it("list_node_types 列出内置类型和用户定义的类型", async () => {
    settings = {
      ...DEFAULT_SETTINGS,
      nodeTypes: {
        ...DEFAULT_SETTINGS.nodeTypes,
        labels: { Idea: "论点" },
        descriptions: { Idea: "我们组的论点" },
        hidden: ["Method"],
        removed: ["Concept"],
        custom: [scale],
      },
    };
    const { value } = await call("list_node_types");
    expect(value.builtin).toContainEqual({ id: "Idea", label: "论点", description: "我们组的论点" });
    expect(value.builtin.find((t: { id: string }) => t.id === "Method").hiddenFromMenus).toBe(true);
    expect(value.builtin.some((t: { id: string }) => t.id === "Warrant")).toBe(false);
    const ids = value.builtin.map((t: { id: string }) => t.id);
    expect(ids).not.toContain("Paper");
    expect(ids).not.toContain("Concept");
    expect(value.custom).toEqual([{ id: scale.id, label: "量表", description: "研究中用到的量表" }]);
  });

  it("list_relation_types 给出可用关系，带用户改的名称和说明", async () => {
    settings = {
      ...DEFAULT_SETTINGS,
      relations: {
        labels: { supports: "佐证" },
        descriptions: { supports: "只用于有原文依据的支持" },
        removed: ["derived_from"],
        custom: [{ id: "custom:causes1", label: "导致", color: "#abcdef", description: "因果" }],
      },
    };
    const { value } = await call("list_relation_types");
    // 自己加的关系也提供给 AI。
    expect(value).toContainEqual({ id: "custom:causes1", label: "导致", description: "因果" });
    value.pop();
    // 用户删掉的关系不再提供。
    expect(value).toHaveLength(6);
    expect(value.map((r: { id: string }) => r.id)).not.toContain("derived_from");
    expect(value).toContainEqual({ id: "supports", label: "佐证", description: "只用于有原文依据的支持" });
    expect(value.find((r: { id: string }) => r.id === "qualifies").description).toContain("limits");
    expect(value.find((r: { id: string }) => r.id === "cites").onlyFor).toBe("link_paper");
  });

  it("AI 不能用用户删掉的关系，整批都不写入", async () => {
    settings = {
      ...DEFAULT_SETTINGS,
      relations: { ...DEFAULT_SETTINGS.relations, removed: ["informs"] },
    };
    const before = (await createdBy()).nodes.length;
    const result = await apply([
      { op: "create_node", ref: "a", type: "Idea", title: "甲" },
      { op: "create_node", ref: "b", type: "Idea", title: "乙" },
      { op: "create_edge", source: "a", target: "b", relation: "informs" },
    ]);
    expect(result.error).toContain("list_relation_types");
    expect((await createdBy()).nodes.length).toBe(before);
    settings = DEFAULT_SETTINGS;
  });

  it("AI 可以用已定义的自定义类型", async () => {
    settings = { ...DEFAULT_SETTINGS, nodeTypes: { ...DEFAULT_SETTINGS.nodeTypes, custom: [scale] } };
    const result = await apply([{ op: "create_node", type: scale.id, title: "PHQ-9" }]);
    expect(result.error).toBeUndefined();
    const graph = await createdBy();
    expect(graph.nodes.find((n) => n.title === "PHQ-9")?.type).toBe(scale.id);
  });

  it("AI 不能用没定义的自定义类型，整批都不写入", async () => {
    const before = (await createdBy()).nodes.length;
    const result = await apply([
      { op: "create_node", type: "Idea", title: "正常的" },
      { op: "create_node", type: "custom:nothere", title: "乱造的" },
    ]);
    expect(result.error).toContain("list_node_types");
    expect((await createdBy()).nodes.length).toBe(before);
  });
});

describe("MCP 协议", () => {
  it("initialize 回应客户端支持的版本，不认识的版本回应最新版", async () => {
    const known = await rpc("initialize", { protocolVersion: "2025-03-26" });
    expect(known.result.protocolVersion).toBe("2025-03-26");
    expect(known.result.capabilities).toEqual({ tools: {} });
    const unknown = await rpc("initialize", { protocolVersion: "1999-01-01" });
    expect(unknown.result.protocolVersion).toBe("2025-11-25");
  });

  it("通知不回复；未知方法和未知工具返回协议错误", async () => {
    expect(
      await handleMcpBody({ jsonrpc: "2.0", method: "notifications/initialized" }, server),
    ).toBeNull();
    expect((await rpc("nope")).error.code).toBe(-32601);
    expect((await rpc("tools/call", { name: "nope" })).error.code).toBe(-32602);
  });

  it("批量请求逐条回复，全是通知时不回复", async () => {
    const replies = (await handleMcpBody(
      [
        { jsonrpc: "2.0", id: 1, method: "ping" },
        { jsonrpc: "2.0", method: "notifications/x" },
        { jsonrpc: "2.0", id: 2, method: "ping" },
      ],
      server,
    )) as unknown[];
    expect(replies).toHaveLength(2);
    expect(
      await handleMcpBody([{ jsonrpc: "2.0", method: "notifications/x" }], server),
    ).toBeNull();
  });

  it("工具列表都带输入结构，只读工具有标注", async () => {
    const { result } = await rpc("tools/list");
    const byName = new Map<string, any>(result.tools.map((tool: any) => [tool.name, tool]));
    expect(byName.get("get_project").annotations.readOnlyHint).toBe(true);
    expect(byName.get("apply_changes").annotations.readOnlyHint).toBe(false);
    for (const tool of result.tools) expect(tool.inputSchema.type).toBe("object");
  });
});

describe("AI 直接修改图谱", () => {
  it("修改立即写入，历史标为 AI，并记录原因", async () => {
    const { value } = await apply([
      { op: "create_node", ref: "c", type: "Idea", title: "主张", parent: "q" },
    ]);
    const graph = await createdBy();
    const claim = graph.nodes.find((node) => node.title === "主张")!;
    expect(claim.id).toBe(value.refs.c);
    expect(claim.provenance).toBe("ai");
    expect(graph.edges[0]).toMatchObject({
      sourceId: "q",
      targetId: claim.id,
      type: "contains",
      provenance: "ai",
    });
    const { entries } = await env.mutation.history("p1");
    expect(entries[0]).toMatchObject({ origin: "ai", reason: "用户要求" });
  });

  it("修改完成后通知工作台刷新", async () => {
    const changed: string[] = [];
    env.mutation.onChange((id) => changed.push(id));
    await apply([{ op: "create_node", type: "Method", title: "任务" }]);
    // 写入和自动保存版本各通知一次，界面才能同时看到内容和版本记录。
    expect(new Set(changed)).toEqual(new Set(["p1"]));
  });

  it("一次调用要么全部成功，要么全部不写入", async () => {
    const { error } = await apply([
      { op: "create_node", type: "Method", title: "会被回滚" },
      { op: "create_node", type: "NotAType", title: "无效" },
    ]);
    expect(error).toContain("error-node-type");
    const graph = await createdBy();
    expect(graph.nodes.map((node) => node.title)).toEqual(["问题"]);
  });

  it("同一批里可以引用刚建的对象", async () => {
    const { value } = await apply([
      { op: "create_node", ref: "a", type: "Idea", title: "A" },
      { op: "create_node", ref: "b", type: "Idea", title: "B" },
      { op: "create_edge", source: "a", target: "b", relation: "supports" },
    ]);
    const graph = await createdBy();
    expect(graph.edges[0]).toMatchObject({ sourceId: value.refs.a, targetId: value.refs.b });
  });

  it("AI 修改人工草稿后，来源改为 AI", async () => {
    await apply([{ op: "update_node", id: "q", title: "新问题" }]);
    const graph = await createdBy();
    expect(graph.nodes[0]).toMatchObject({ title: "新问题", provenance: "ai", body: "" });
  });

  it("create_project 建的项目可以马上使用", async () => {
    const { value } = await call("create_project", { title: "AI 项目" });
    const { error } = await apply(
      [{ op: "create_node", type: "Question", title: "问题" }],
      value.projectId,
    );
    expect(error).toBeUndefined();
    expect((await createdBy(value.projectId)).project.title).toBe("AI 项目");
  });
});

describe("AI 的权限已放开，靠记录兜底", () => {
  const confirmNode = () =>
    env.mutation.apply([{ kind: "node.update", id: "q", patch: { status: "confirmed" } }], {
      projectId: "p1",
    });

  it("可以确认节点，也可以改和删已确认的节点", async () => {
    expect((await apply([{ op: "update_node", id: "q", status: "confirmed" }])).error).toBeUndefined();
    expect((await createdBy()).nodes[0]).toMatchObject({ status: "confirmed", provenance: "human" });
    expect((await apply([{ op: "update_node", id: "q", title: "改" }])).error).toBeUndefined();
    expect((await createdBy()).nodes[0]).toMatchObject({ title: "改", provenance: "ai" });
    expect((await apply([{ op: "delete_node", id: "q" }])).error).toBeUndefined();
    expect((await createdBy()).nodes).toEqual([]);
  });

  it("可以设置和修改审核状态", async () => {
    const { value } = await apply([
      { op: "create_node", ref: "c", type: "Idea", title: "主张" },
      { op: "create_edge", ref: "e", source: "q", target: "c", relation: "derives", reviewStatus: "appraised" },
      { op: "create_evidence", ref: "ev", node: "c", ...PAPER, quote: "原文", reviewStatus: "source_checked" },
    ]);
    const graph = await createdBy();
    expect(graph.edges[0]!.reviewStatus).toBe("appraised");
    expect(graph.evidence[0]).toMatchObject({ reviewStatus: "source_checked", reviewer: "AI" });
    await apply([{ op: "update_edge", id: value.refs.e, reviewStatus: "disputed" }]);
    expect((await createdBy()).edges[0]).toMatchObject({ reviewStatus: "disputed" });
  });

  it("可以改写人工创建的证据，来源随之标为 AI", async () => {
    await env.mutation.apply(
      [
        { kind: "evidence.create", value: { id: "human-ev", ...PAPER, quote: "人工摘录" } },
        { kind: "evidenceLink.create", value: { projectId: "p1", evidenceId: "human-ev", nodeId: "q" } },
      ],
      { projectId: "p1" },
    );
    expect((await apply([{ op: "update_evidence", id: "human-ev", quote: "改写" }])).error).toBeUndefined();
    expect((await createdBy()).evidence[0]).toMatchObject({ quote: "改写", extractedBy: "ai" });
  });

  it("可以改名和删除项目，删除后能恢复", async () => {
    await call("update_project", { projectId: "p1", title: "新名字", reason: "用户要求" });
    expect((await createdBy()).project.title).toBe("新名字");
    await call("delete_project", { projectId: "p1", reason: "用户要求" });
    expect(await env.repository.getGraph("p1")).toBeNull();
    const { value } = await call("list_deleted_projects");
    expect(value).toMatchObject([{ id: "p1", title: "新名字" }]);
    expect((await call("restore_project", { projectId: "p1" })).error).toBeUndefined();
    expect((await createdBy()).nodes[0]!.id).toBe("q");
  });

  it("可以撤销和重做任何人的修改", async () => {
    await env.mutation.apply([{ kind: "node.update", id: "q", patch: { title: "人工修改" } }], {
      projectId: "p1",
    });
    await call("undo", { projectId: "p1" });
    expect((await createdBy()).nodes[0]!.title).toBe("问题");
    await call("redo", { projectId: "p1" });
    expect((await createdBy()).nodes[0]!.title).toBe("人工修改");
  });

  it("每次修改都记入历史，并自动成为一个版本", async () => {
    const { value } = await apply([{ op: "update_node", id: "q", status: "confirmed" }]);
    const { entries } = await env.mutation.history("p1");
    expect(entries[0]).toMatchObject({ batchId: value.batchId, origin: "ai", reason: "用户要求" });
    expect(await env.versions.listCommits("p1")).toMatchObject([
      { batchId: value.batchId, message: "用户要求", author: "ai" },
    ]);
  });

  it("没写原因的修改不接受：记录要能回答为什么改", async () => {
    const { error } = await call("apply_changes", {
      projectId: "p1",
      changes: [{ op: "create_node", type: "Method", title: "x" }],
    });
    expect(error).toContain("reason");
  });

  it("记录不能伪造：ID、时间和来源标记不能由 AI 指定", async () => {
    for (const field of ["provenance", "extractedBy", "id", "projectId", "createdAt", "deletedAt"]) {
      const { error } = await apply([
        { op: "create_node", type: "Method", title: "x", [field]: "x" },
      ]);
      expect(error).toContain("error-ai-input");
      expect(error).toContain(field);
    }
  });

  it("不能操作别的项目的对象：否则撤销和版本记录会错乱", async () => {
    await env.mutation.apply(
      [
        { kind: "project.create", value: { id: "p2", title: "别的项目" } },
        {
          kind: "node.create",
          value: { id: "other", projectId: "p2", type: "Idea", title: "别的节点" },
        },
      ],
      { projectId: "p2" },
    );
    for (const change of [
      { op: "update_node", id: "other", title: "改" },
      { op: "delete_node", id: "other" },
      { op: "create_edge", source: "q", target: "other", relation: "derives" },
    ]) {
      expect((await apply([change])).error).toContain("error-entity-missing");
    }
    expect((await createdBy("p2")).nodes[0]!.title).toBe("别的节点");
  });

  it("不能引用 Zotero 里不存在的文献或标注", async () => {
    const base = { library: "u", node: "q", quote: "原文" };
    expect(
      (await apply([{ op: "link_paper", node: "q", library: "u", itemKey: "FAKE" }])).error,
    ).toContain("error-entity-missing");
    expect((await apply([{ op: "create_evidence", ...base, itemKey: "FAKE" }])).error).toContain(
      "error-entity-missing",
    );
    expect(
      (await apply([{ op: "create_evidence", ...base, itemKey: "PAPER1", annotationKey: "GONE" }]))
        .error,
    ).toContain("annotation is not usable");
    expect(
      (await apply([{ op: "create_evidence", node: "q", library: "bad", itemKey: "PAPER1", quote: "x" }]))
        .error,
    ).toContain("not a library");
  });

  it("版本工具：比较、查看、恢复都能用，恢复也写入历史", async () => {
    const before = await apply([{ op: "update_node", id: "q", title: "版本一" }]);
    await apply([{ op: "update_node", id: "q", title: "版本二" }]);
    const diff = await call("diff_versions", { projectId: "p1", fromBatch: before.value.batchId });
    expect(diff.value[0].fields[0]).toMatchObject({ field: "title", before: "版本一", after: "版本二" });
    const old = await call("get_version", { projectId: "p1", batchId: before.value.batchId });
    expect(old.value.nodes[0].title).toBe("版本一");
    expect((await createdBy()).nodes[0]!.title).toBe("版本二");
    await call("restore_version", {
      projectId: "p1",
      batchId: before.value.batchId,
      reason: "回到版本一",
    });
    expect((await createdBy()).nodes[0]!.title).toBe("版本一");
    const { value } = await call("list_versions", { projectId: "p1" });
    expect(value[0].message).toBe("回到版本一");
    const history = await call("get_history", { projectId: "p1", entityId: "q" });
    expect(history.value[0].reason).toBe("回到版本一");
  });
});

describe("证据字段", () => {
  const grade = {
    id: "f:grade001",
    label: "证据等级",
    kind: "choice" as const,
    options: ["等级 1", "等级 2"],
    description: "按牛津分级",
  };

  it("list_evidence_fields 给出模式和字段；纯文本模式没有字段", async () => {
    settings = {
      ...DEFAULT_SETTINGS,
      evidence: { mode: "fields", fields: [...DEFAULT_SETTINGS.evidence.fields, grade] },
    };
    const { value } = await call("list_evidence_fields");
    expect(value.mode).toBe("fields");
    expect(value.fields).toContainEqual({
      id: "f:grade001",
      label: "证据等级",
      kind: "choice",
      options: ["等级 1", "等级 2"],
      description: "按牛津分级",
    });
    expect(value.fields[0]).toMatchObject({ id: "population", label: "Population / sample" });
    settings = { ...DEFAULT_SETTINGS, evidence: { mode: "text", fields: [] } };
    expect((await call("list_evidence_fields")).value).toEqual({ mode: "text", fields: [] });
  });

  it("创建和更新证据时可以写字段：默认字段进原有的列，自定义字段进 fields，空字符串清空", async () => {
    const created = await apply([
      {
        op: "create_evidence",
        ref: "ev",
        node: "q",
        ...PAPER,
        quote: "原文",
        fields: { population: "成人", "f:grade001": "等级 2" },
      },
    ]);
    expect(created.error).toBeUndefined();
    const id = created.value.refs.ev;
    const row = (await createdBy()).evidence.find((e) => e.id === id)!;
    expect(row.population).toBe("成人");
    expect(JSON.parse(row.fields)).toEqual({ "f:grade001": "等级 2" });

    await apply([{ op: "update_evidence", id, fields: { "f:note0001": "补充" } }]);
    const merged = (await createdBy()).evidence.find((e) => e.id === id)!;
    expect(JSON.parse(merged.fields)).toEqual({ "f:grade001": "等级 2", "f:note0001": "补充" });

    await apply([{ op: "update_evidence", id, fields: { "f:grade001": "" } }]);
    const cleared = (await createdBy()).evidence.find((e) => e.id === id)!;
    expect(JSON.parse(cleared.fields)).toEqual({ "f:note0001": "补充" });
  });

  it("字段 ID 不对或值不是文字时整批拒绝", async () => {
    const bad = await apply([
      { op: "create_evidence", node: "q", ...PAPER, quote: "x", fields: { "bad id": "x" } },
    ]);
    expect(bad.error).toContain("list_evidence_fields");
    const notText = await apply([
      { op: "create_evidence", node: "q", ...PAPER, quote: "x", fields: { "f:grade001": 2 } },
    ]);
    expect(notText.error).toContain("list_evidence_fields");
  });
});

describe("证据和文献", () => {
  it("和人工一样：证据、图上的证据节点、证据关联一起创建", async () => {
    const { value } = await apply([
      {
        op: "create_evidence",
        ref: "ev",
        node: "q",
        ...PAPER,
        quote: "原文句子",
        finding: "发现",
        relation: "supports",
        pageIndex: 3,
      },
    ]);
    const graph = await createdBy();
    expect(graph.evidence[0]).toMatchObject({
      id: value.refs.ev,
      quote: "原文句子",
      extractedBy: "ai",
      reviewStatus: "suggested",
      pageIndex: 3,
    });
    expect(graph.nodes.find((node) => node.type === "EvidenceRecord")).toMatchObject({
      evidenceId: value.refs.ev,
      title: "发现",
      provenance: "ai",
    });
    expect(graph.evidenceLinks[0]).toMatchObject({ nodeId: "q", relation: "supports" });
    expect(graph.paperRefs[0]).toMatchObject({ ...PAPER, snapshot: SNAPSHOT });
  });

  it("关联文献默认是 cites，并保存快照", async () => {
    await apply([{ op: "link_paper", node: "q", ...PAPER }]);
    const graph = await createdBy();
    expect(graph.paperLinks[0]).toMatchObject({
      relation: "cites",
      reviewStatus: "suggested",
      provenance: "ai",
    });
    expect(graph.paperRefs[0]!.snapshot).toEqual(SNAPSHOT);
  });

  it("读原文可以分段，单次有上限", async () => {
    const { value } = await call("read_paper_text", { ...PAPER, offset: 2, limit: 3 });
    expect(value).toEqual({ attachmentKey: "ATT", totalChars: 10, offset: 2, text: "cde" });
    expect((await call("read_paper_text", { ...PAPER, offset: -1 })).error).toContain(
      "error-ai-input",
    );
  });

  it("get_project 返回节点坐标", async () => {
    await env.repository.setLayout("p1", [{ nodeId: "q", x: 12, y: 34 }]);
    const { value } = await call("get_project", { projectId: "p1" });
    expect(value.layout).toEqual([{ nodeId: "q", x: 12, y: 34 }]);
    expect(value.nodes[0].id).toBe("q");
    expect((await call("get_project", { projectId: "nope" })).error).toContain(
      "error-entity-missing",
    );
  });

  it("get_layout 报告缺失位置和重叠，apply_layout 写入可撤销坐标", async () => {
    await env.mutation.apply(
      [{
        kind: "node.create",
        value: { id: "q2", projectId: "p1", type: "Idea", title: "第二个节点" },
      }],
      { projectId: "p1" },
    );
    let layout = (await call("get_layout", { projectId: "p1" })).value;
    expect(layout.missingNodeIds.sort()).toEqual(["q", "q2"]);

    const applied = (
      await call("apply_layout", {
        projectId: "p1",
        positions: [
          { nodeId: "q", x: 0, y: 0 },
          { nodeId: "q2", x: 100, y: 40 },
        ],
        reason: "AI 整理节点位置",
      })
    ).value;
    expect(applied.moved).toBe(2);
    layout = (await call("get_layout", { projectId: "p1" })).value;
    expect(layout.missingNodeIds).toEqual([]);
    expect(layout.overlaps).toEqual([{ nodeIds: ["q", "q2"] }]);

    await env.mutation.undo("p1");
    expect(await env.repository.getLayout("p1")).toEqual([]);
  });
});

describe("stdio 桥接", () => {
  const BRIDGE = "addon/content/ai/researchgraph-mcp.mjs";

  /** 向桥接脚本发送几行消息，收集它输出的所有行。 */
  function runBridge(env: Record<string, string>, lines: string[]): Promise<any[]> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [BRIDGE], {
        env: { ...process.env, ...env },
        stdio: ["pipe", "pipe", "inherit"],
      });
      let output = "";
      child.stdout.on("data", (chunk) => (output += chunk));
      child.on("error", reject);
      child.on("close", () =>
        resolve(
          output
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line)),
        ),
      );
      child.stdin.end(lines.join("\n") + "\n");
    });
  }

  it("原样转发，带上令牌，通知不输出；非 ASCII 不损坏", async () => {
    const seen: { auth?: string; body: any }[] = [];
    const http = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        const message = JSON.parse(body);
        seen.push({ auth: request.headers.authorization, body: message });
        if (message.id === undefined) {
          response.writeHead(202).end();
          return;
        }
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { text: "中文" } }));
      });
    });
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    const { port } = http.address() as AddressInfo;
    try {
      const output = await runBridge(
        { RESEARCHGRAPH_URL: `http://127.0.0.1:${port}/`, RESEARCHGRAPH_TOKEN: "secret" },
        [
          JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
          JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
        ],
      );
      expect(output).toEqual([{ jsonrpc: "2.0", id: 1, result: { text: "中文" } }]);
      expect(seen[0]!.auth).toBe("Bearer secret");
      expect(seen.map((entry) => entry.body.id)).toEqual([undefined, 1]);
    } finally {
      http.close();
    }
  });

  it("Zotero 没开或令牌失效时，给出 AI 能看懂的错误", async () => {
    const http = createServer((_request, response) => response.writeHead(401).end());
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    const { port } = http.address() as AddressInfo;
    const ping = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "ping" });
    const unauthorized = await runBridge(
      { RESEARCHGRAPH_URL: `http://127.0.0.1:${port}/`, RESEARCHGRAPH_TOKEN: "bad" },
      [ping],
    );
    expect(unauthorized[0].error.message).toContain("Reconnect AI");
    await new Promise((resolve) => http.close(resolve));
    const refused = await runBridge(
      { RESEARCHGRAPH_URL: `http://127.0.0.1:${port}/`, RESEARCHGRAPH_TOKEN: "x" },
      [ping],
    );
    expect(refused[0]).toMatchObject({ id: 7 });
    expect(refused[0].error.message).toContain("Is it running");
  });
});
