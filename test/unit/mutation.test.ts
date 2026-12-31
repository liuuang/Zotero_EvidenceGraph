import { beforeEach, describe, expect, it } from "vitest";
import type { Operation } from "../../src/domain/model";
import { ValidationError } from "../../src/domain/model";
import { createEnv, seedProject, type Env } from "./_helpers";

const P = { projectId: "p1" };

async function evidenceFixture(env: Env) {
  await env.mutation.apply(
    [
      {
        kind: "evidence.create",
        value: { id: "ev", library: "u", itemKey: "ITEM0001", quote: "原文", finding: "发现" },
      },
    ],
    P,
  );
}

/** 所有实体的可见状态：用它比较“执行 → 撤销 → 还原”。 */
async function snapshot(env: Env) {
  const graph = await env.repository.getGraph("p1");
  return graph && { ...graph, layout: [] };
}

describe("MutationService", () => {
  let env: Env;

  beforeEach(async () => {
    env = await createEnv();
    await seedProject(env);
  });

  it("不认识的操作类型被拒绝，不会被当成删除", async () => {
    await expect(
      env.mutation.apply([{ kind: "node.restore", id: "q" } as unknown as Operation], P),
    ).rejects.toMatchObject({ code: "error-unknown-method" });
    await expect(
      env.mutation.apply([{ kind: "nope.create", value: {} } as unknown as Operation], P),
    ).rejects.toMatchObject({ code: "error-unknown-method" });
    expect((await env.repository.getGraph("p1"))!.nodes).toHaveLength(1);
  });

  it("修改不能把实体移到别的项目", async () => {
    await env.mutation.apply([{ kind: "project.create", value: { id: "p2", title: "另一个" } }], {
      projectId: "p2",
    });
    await env.mutation.apply(
      [{ kind: "node.update", id: "q", patch: { projectId: "p2", title: "改名" } as never }],
      P,
    );
    expect(await env.store.get("node", "q")).toMatchObject({ projectId: "p1", title: "改名" });
  });

  describe("每种操作都能执行 → 撤销 → 还原 → 重做", () => {
    const cases: [string, (env: Env) => Promise<void>, Operation[]][] = [
      ["node.create", async () => {}, [
        { kind: "node.create", value: { id: "c", projectId: "p1", type: "Idea", title: "主张" } },
      ]],
      ["node.update", async () => {}, [
        { kind: "node.update", id: "q", patch: { title: "新标题", status: "confirmed" } },
      ]],
      ["node.delete", async () => {}, [{ kind: "node.delete", id: "q" }]],
      ["edge.create", async (e) => {
        await e.mutation.apply(
          [{ kind: "node.create", value: { id: "c", projectId: "p1", type: "Idea", title: "主张" } }],
          P,
        );
      }, [
        { kind: "edge.create", value: { id: "e1", projectId: "p1", sourceId: "q", targetId: "c", type: "contains" } },
      ]],
      ["paperLink.create", async () => {}, [
        { kind: "paperLink.create", value: { id: "l1", projectId: "p1", nodeId: "q", library: "u", itemKey: "ITEM0001" } },
      ]],
      ["evidenceLink.create", evidenceFixture, [
        { kind: "evidenceLink.create", value: { id: "el", projectId: "p1", evidenceId: "ev", nodeId: "q", relation: "supports" } },
      ]],
      ["project.update", async () => {}, [
        { kind: "project.update", id: "p1", patch: { title: "新项目名" } },
      ]],
    ];

    for (const [name, setup, ops] of cases) {
      it(name, async () => {
        await setup(env);
        const before = await snapshot(env);
        await env.mutation.apply(ops, P);
        const changed = await snapshot(env);
        expect(changed).not.toEqual(before);

        await env.mutation.undo("p1");
        expect(await snapshot(env)).toEqual(before);

        await env.mutation.redo("p1");
        const redone = await snapshot(env);
        expect(strip(redone)).toEqual(strip(changed));
      });
    }

    // 重做写回的是原始行，时间戳与首次执行一致；只有“撤销创建”的软删除时间不同。
    const strip = (value: unknown) => JSON.parse(JSON.stringify(value));

    it("连续撤销多步，再逐步重做", async () => {
      const start = await snapshot(env);
      const op = (id: string): Operation => ({
        kind: "node.create",
        value: { id, projectId: "p1", type: "Method", title: id },
      });
      await env.mutation.apply([op("a")], P);
      const afterA = await snapshot(env);
      await env.mutation.apply([op("b")], P);
      const afterB = await snapshot(env);

      await env.mutation.undo("p1");
      expect(await snapshot(env)).toEqual(afterA);
      await env.mutation.undo("p1");
      expect(await snapshot(env)).toEqual(start);
      await env.mutation.redo("p1");
      expect(await snapshot(env)).toEqual(afterA);
      await env.mutation.redo("p1");
      expect(await snapshot(env)).toEqual(afterB);
      expect((await env.mutation.history("p1")).canRedo).toBe(false);
    });

    it("撤销后有新操作，重做历史作废", async () => {
      const node = (id: string): Operation => ({
        kind: "node.create",
        value: { id, projectId: "p1", type: "Method", title: id },
      });
      await env.mutation.apply([node("a")], P);
      await env.mutation.undo("p1");
      expect((await env.mutation.history("p1")).canRedo).toBe(true);
      await env.mutation.apply([node("b")], P);
      expect((await env.mutation.history("p1")).canRedo).toBe(false);
      expect(await env.mutation.redo("p1")).toBeNull();
    });

    it("没有可撤销的操作时返回 null", async () => {
      await env.mutation.undo("p1");
      expect(await env.mutation.undo("p1")).toBeNull();
    });
  });

  describe("事务", () => {
    it("批次中任意一步失败，全部回滚，也不留下日志", async () => {
      const before = await snapshot(env);
      const history = await env.mutation.history("p1");
      await expect(
        env.mutation.apply(
          [
            { kind: "node.update", id: "q", patch: { title: "改了" } },
            { kind: "edge.create", value: { projectId: "p1", sourceId: "q", targetId: "nope", type: "contains" } },
          ],
          P,
        ),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(await snapshot(env)).toEqual(before);
      expect((await env.mutation.history("p1")).entries).toHaveLength(history.entries.length);
    });

    it("同一批次里后面的操作可以引用前面新建的节点", async () => {
      await env.mutation.apply(
        [
          { kind: "node.create", value: { id: "h", projectId: "p1", type: "Idea", title: "假设" } },
          { kind: "edge.create", value: { projectId: "p1", sourceId: "q", targetId: "h", type: "contains" } },
        ],
        P,
      );
      expect((await env.repository.getGraph("p1"))!.edges).toHaveLength(1);
    });

    it("提交后才通知，失败不通知", async () => {
      const seen: string[] = [];
      env.mutation.onChange((id) => seen.push(id));
      await env.mutation
        .apply([{ kind: "node.update", id: "missing", patch: {} }], P)
        .catch(() => undefined);
      expect(seen).toEqual([]);
      await env.mutation.apply([{ kind: "node.update", id: "q", patch: { title: "x" } }], P);
      expect(seen).toEqual(["p1"]);
    });
  });

  describe("布局历史", () => {
    it("移动节点可以撤销并重做", async () => {
      await env.repository.setLayout("p1", [{ nodeId: "q", x: 10, y: 20 }]);
      const result = await env.mutation.setLayout(
        "p1",
        [{ nodeId: "q", x: 30, y: 40 }],
        { reason: "移动节点" },
      );
      expect(result.moved).toBe(1);
      expect((await env.repository.getLayout("p1"))[0]).toEqual({
        nodeId: "q",
        x: 30,
        y: 40,
      });
      expect((await env.mutation.history("p1")).entries[0].layoutNodeIds).toEqual(["q"]);

      await env.mutation.undo("p1");
      expect((await env.repository.getLayout("p1"))[0]).toEqual({
        nodeId: "q",
        x: 10,
        y: 20,
      });
      expect((await env.mutation.history("p1")).canRedo).toBe(true);

      await env.mutation.redo("p1");
      expect((await env.repository.getLayout("p1"))[0]).toEqual({
        nodeId: "q",
        x: 30,
        y: 40,
      });
      expect((await env.mutation.history("p1")).canRedo).toBe(false);
    });

    it("位置没有变化时不写空历史", async () => {
      await env.repository.setLayout("p1", [{ nodeId: "q", x: 10, y: 20 }]);
      const before = (await env.mutation.history("p1")).entries.length;
      const result = await env.mutation.setLayout("p1", [
        { nodeId: "q", x: 10, y: 20 },
      ]);
      expect(result).toEqual({ batchId: null, moved: 0 });
      expect((await env.mutation.history("p1")).entries).toHaveLength(before);
    });

    it("新建节点时保存的位置和节点一起撤销、重做", async () => {
      const applied = await env.mutation.apply(
        [{
          kind: "node.create",
          value: { id: "c", projectId: "p1", type: "Idea", title: "主张" },
        }],
        { projectId: "p1", layout: [{ nodeId: "c", x: 12, y: 34 }] },
      );
      expect(applied.batchId).toBeGreaterThan(0);
      expect((await env.repository.getLayout("p1"))[0]).toEqual({
        nodeId: "c",
        x: 12,
        y: 34,
      });

      await env.mutation.undo("p1");
      expect(await env.store.get("node", "c")).toMatchObject({ deletedAt: expect.any(Number) });
      expect(await env.repository.getLayout("p1")).toEqual([]);

      await env.mutation.redo("p1");
      expect((await env.store.get("node", "c"))?.deletedAt).toBeNull();
      expect((await env.repository.getLayout("p1"))[0]).toEqual({
        nodeId: "c",
        x: 12,
        y: 34,
      });
    });
  });

  describe("校验", () => {
    const rejects = async (op: Operation, code: string) => {
      await expect(env.mutation.apply([op], P)).rejects.toMatchObject({ code });
    };

    it("节点", async () => {
      await rejects(
        { kind: "node.create", value: { projectId: "p1", type: "Nope" as never, title: "x" } },
        "error-node-type",
      );
      await rejects(
        { kind: "node.create", value: { projectId: "p1", type: "Idea", title: "  " } },
        "error-title-required",
      );
      await rejects(
        { kind: "node.create", value: { projectId: "none", type: "Idea", title: "x" } },
        "error-entity-missing",
      );
      await rejects(
        { kind: "node.create", value: { projectId: "p1", type: "EvidenceRecord", title: "x" } },
        "error-evidence-node-needs-evidence",
      );
      await rejects(
        { kind: "node.create", value: { projectId: "p1", type: "Paper", title: "x" } },
        "error-paper-node-needs-paper",
      );
    });

    it("连线", async () => {
      await rejects(
        { kind: "edge.create", value: { projectId: "p1", sourceId: "q", targetId: "q", type: "supports" } },
        "error-self-loop",
      );
      await env.mutation.apply(
        [{ kind: "node.create", value: { id: "c", projectId: "p1", type: "Idea", title: "c" } }],
        P,
      );
      await rejects(
        { kind: "edge.create", value: { projectId: "p1", sourceId: "q", targetId: "c", type: "cites" } },
        "error-cites-derived",
      );
      await rejects(
        { kind: "edge.create", value: { projectId: "p1", sourceId: "q", targetId: "c", type: "nope" as never } },
        "error-relation-type",
      );
      const edge: Operation = {
        kind: "edge.create",
        value: { projectId: "p1", sourceId: "q", targetId: "c", type: "contains" },
      };
      await env.mutation.apply([edge], P);
      await rejects(edge, "error-duplicate-relation");
    });

    it("证据和文献节点不能用 Edge 连接", async () => {
      await evidenceFixture(env);
      await env.mutation.apply(
        [
          {
            kind: "node.create",
            value: { id: "en", projectId: "p1", type: "EvidenceRecord", title: "e", evidenceId: "ev" },
          },
        ],
        P,
      );
      await rejects(
        { kind: "edge.create", value: { projectId: "p1", sourceId: "en", targetId: "q", type: "supports" } },
        "error-edge-to-source-node",
      );
    });

    it("不能跨项目连接", async () => {
      await env.mutation.apply(
        [
          { kind: "project.create", value: { id: "p2", title: "另一个" } },
          { kind: "node.create", value: { id: "other", projectId: "p2", type: "Idea", title: "x" } },
        ],
        { projectId: "p2" },
      );
      await rejects(
        { kind: "edge.create", value: { projectId: "p1", sourceId: "q", targetId: "other", type: "supports" } },
        "error-cross-project",
      );
    });

    it("同一文献不能重复关联到同一节点；删除后可以重新关联", async () => {
      const link: Operation = {
        kind: "paperLink.create",
        value: { id: "l1", projectId: "p1", nodeId: "q", library: "u", itemKey: "ITEM0001" },
      };
      await env.mutation.apply([link], P);
      await rejects({ ...link, value: { ...link.value, id: "l2" } }, "error-duplicate-relation");
      await env.mutation.apply([{ kind: "paperLink.delete", id: "l1" }], P);
      await env.mutation.apply([{ ...link, value: { ...link.value, id: "l2" } }], P);
    });

    it("批量关联的文献默认是 cites + suggested，不会被标为支持", async () => {
      await env.mutation.apply(
        [{ kind: "paperLink.create", value: { projectId: "p1", nodeId: "q", library: "u", itemKey: "X" } }],
        P,
      );
      const [link] = (await env.repository.getGraph("p1"))!.paperLinks;
      expect(link).toMatchObject({ relation: "cites", reviewStatus: "suggested" });
    });

    it("不能改写主键和创建时间", async () => {
      const before = await env.store.get("node", "q");
      await env.mutation.apply(
        [{ kind: "node.update", id: "q", patch: { id: "hack", createdAt: 1, deletedAt: 1 } }],
        P,
      );
      const after = await env.store.get("node", "q");
      expect(after).toMatchObject({ id: "q", createdAt: before!.createdAt, deletedAt: null });
    });
  });

  describe("删除", () => {
    beforeEach(async () => {
      await evidenceFixture(env);
      await env.mutation.apply(
        [
          { kind: "node.create", value: { id: "c", projectId: "p1", type: "Idea", title: "c" } },
          { kind: "edge.create", value: { id: "e1", projectId: "p1", sourceId: "q", targetId: "c", type: "contains" } },
          { kind: "paperLink.create", value: { id: "l1", projectId: "p1", nodeId: "c", library: "u", itemKey: "ITEM0001" } },
          { kind: "evidenceLink.create", value: { id: "el", projectId: "p1", evidenceId: "ev", nodeId: "c", relation: "supports" } },
          { kind: "node.create", value: { id: "en", projectId: "p1", type: "EvidenceRecord", title: "e", evidenceId: "ev" } },
        ],
        P,
      );
    });

    it("删除节点时一并删除关系，但保留共享证据，撤销能全部找回", async () => {
      const before = await snapshot(env);
      await env.mutation.apply([{ kind: "node.delete", id: "c" }], P);
      const graph = (await env.repository.getGraph("p1"))!;
      expect(graph.edges).toEqual([]);
      expect(graph.paperLinks).toEqual([]);
      expect(graph.evidenceLinks).toEqual([]);
      expect(await env.store.get("evidence", "ev")).toMatchObject({ deletedAt: null });

      await env.mutation.undo("p1");
      expect(await snapshot(env)).toEqual(before);
    });

    it("删除证据节点时移除本项目对它的引用", async () => {
      await env.mutation.apply([{ kind: "node.delete", id: "en" }], P);
      expect((await env.repository.getGraph("p1"))!.evidenceLinks).toEqual([]);
    });

    it("软删除：行还在，只是不再出现", async () => {
      await env.mutation.apply([{ kind: "node.delete", id: "c" }], P);
      expect(await env.store.get("node", "c")).toMatchObject({ id: "c" });
      expect((await env.store.get("node", "c"))!.deletedAt).not.toBeNull();
    });

    it("删除后不能再修改", async () => {
      await env.mutation.apply([{ kind: "node.delete", id: "c" }], P);
      await expect(
        env.mutation.apply([{ kind: "node.update", id: "c", patch: { title: "x" } }], P),
      ).rejects.toMatchObject({ code: "error-entity-missing" });
    });
  });

  describe("AI 操作（权限已放开，靠记录兜底）", () => {
    const AI = { projectId: "p1", origin: "ai" as const, reason: "用户要求" };

    it("可以确认节点、改已确认的节点、设置审核状态、删除项目", async () => {
      await env.mutation.apply([{ kind: "node.update", id: "q", patch: { status: "confirmed" } }], AI);
      await env.mutation.apply([{ kind: "node.update", id: "q", patch: { title: "AI 改的" } }], AI);
      expect(await env.store.get("node", "q")).toMatchObject({
        title: "AI 改的",
        status: "confirmed",
      });
      await evidenceFixture(env);
      await env.mutation.apply(
        [{ kind: "evidence.update", id: "ev", patch: { reviewStatus: "source_checked" } }],
        AI,
      );
      expect(await env.store.get("evidence", "ev")).toMatchObject({
        reviewStatus: "source_checked",
      });
      await env.mutation.apply([{ kind: "project.delete", id: "p1" }], AI);
      expect((await env.store.get("project", "p1"))!.deletedAt).not.toBeNull();
    });

    it("每一批都标明来自 AI 并记录原因，可以撤销", async () => {
      await env.mutation.apply([{ kind: "node.update", id: "q", patch: { title: "AI 改的" } }], AI);
      expect((await env.mutation.history("p1")).entries[0]).toMatchObject({
        origin: "ai",
        reason: "用户要求",
      });
      await env.mutation.undo("p1");
      expect(await env.store.get("node", "q")).toMatchObject({ title: "问题" });
    });

    it("校验照常生效：不认识的类型仍被拒绝", async () => {
      await expect(
        env.mutation.apply(
          [{ kind: "node.create", value: { projectId: "p1", type: "Nope" as never, title: "x" } }],
          AI,
        ),
      ).rejects.toMatchObject({ code: "error-node-type" });
    });
  });

  it("历史记录能看到每一批操作", async () => {
    await env.mutation.apply(
      [{ kind: "node.update", id: "q", patch: { title: "改名" } }],
      { ...P, reason: "调整问题" },
    );
    const { entries, canUndo } = await env.mutation.history("p1");
    expect(canUndo).toBe(true);
    expect(entries[0]).toMatchObject({
      origin: "human",
      reason: "调整问题",
      ops: [{ entity: "node", entityId: "q", action: "update", title: "改名" }],
    });
  });
});
