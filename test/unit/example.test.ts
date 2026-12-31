import { describe, expect, it } from "vitest";
import {
  EXAMPLE_TITLE,
  exampleLinearLayout,
  exampleOps,
} from "../../src/domain/example";
import { createEnv } from "./_helpers";

let counter = 0;
const newId = () => `ex${(counter++).toString().padStart(6, "0")}`;

describe("默认示例", () => {
  it("附带 PDF 导入后，示例只保留一条主线和一条证据链", async () => {
    const env = await createEnv();
    const { projectId, ops } = exampleOps(newId, { library: "u", itemKey: "GUIDE001", title: "ResearchGraph 设计说明", attachmentKey: "PDF00001" });
    await env.mutation.apply(ops, { projectId });
    const graph = (await env.repository.getGraph(projectId))!;
    expect(graph.project.title).toBe(EXAMPLE_TITLE);
    expect(new Set(graph.nodes.map((n) => n.type))).toEqual(
      new Set([
        "Question",
        "Idea",
        "Method",
        "Paper",
        "EvidenceRecord",
      ]),
    );
    expect(graph.evidence).toHaveLength(1);
    expect(graph.nodes.find((node) => node.type === "Question")?.title).toBe(
      "研究问题：怎样把研究思路整理成一条主线？",
    );
    expect(graph.evidence.every((evidence) => evidence.attachmentKey === "PDF00001")).toBe(true);
    expect(graph.evidence.map((evidence) => evidence.pageIndex)).toEqual([0]);

    // 一条证据直接支持想法；文献由证据自动派生引用，不再重复建立 paperLink。
    expect(graph.evidenceLinks.filter((l) => l.relation === "supports")).toHaveLength(1);
    expect(graph.paperLinks).toHaveLength(0);
    // 只有一个根：问题。
    const targets = new Set(graph.edges.filter((e) => e.type === "contains").map((e) => e.targetId));
    expect(graph.nodes.filter((n) => n.type === "Question" && !targets.has(n.id))).toHaveLength(1);

    const layout = Object.fromEntries(
      exampleLinearLayout(ops).map((position) => [position.nodeId, position]),
    );
    const idOf = (title: string) => graph.nodes.find((node) => node.title === title)!.id;
    const question = layout[idOf("研究问题：怎样把研究思路整理成一条主线？")]!;
    const idea = layout[idOf("想法：把研究阶段排成一条主线，能更容易发现空缺")]!;
    const method = layout[idOf("行动：为自己的问题建立一条主线")]!;
    expect(question.x).toBeLessThan(idea.x);
    expect(idea.x).toBeLessThan(method.x);

  });

  it("库里没有时不建文献和证据，改加一个说明怎么补上的任务", async () => {
    const env = await createEnv();
    const { projectId, ops } = exampleOps(newId, null);
    await env.mutation.apply(ops, { projectId });
    const graph = (await env.repository.getGraph(projectId))!;
    const types = new Set(graph.nodes.map((n) => n.type));
    expect(types.has("Paper")).toBe(false);
    expect(types.has("EvidenceRecord")).toBe(false);
    expect(types.size).toBe(3);
    expect(graph.nodes.some((n) => n.type === "Method" && n.title.includes("文献"))).toBe(true);
    expect(graph.evidence).toHaveLength(0);
  });

  it("每次生成都是新的项目，不动已有的", async () => {
    const env = await createEnv();
    const first = exampleOps(newId, null);
    await env.mutation.apply(first.ops, { projectId: first.projectId });
    const second = exampleOps(newId, null);
    await env.mutation.apply(second.ops, { projectId: second.projectId });
    expect(first.projectId).not.toBe(second.projectId);
    expect(await env.repository.getGraph(first.projectId)).not.toBeNull();
  });
});
