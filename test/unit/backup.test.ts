import { beforeEach, describe, expect, it } from "vitest";
import { validateExport } from "../../src/domain/exchange";
import { createEnv, seedProject, type Env } from "./_helpers";

async function fill(env: Env) {
  await seedProject(env);
  await env.mutation.apply(
    [
      {
        kind: "evidence.create",
        value: {
          id: "ev",
          library: "g:42",
          itemKey: "ITEM0001",
          annotationKey: "ANNO0001",
          pageIndex: 3,
          quote: "原文",
          finding: "发现",
          reviewStatus: "source_checked",
        },
      },
      { kind: "node.create", value: { id: "c", projectId: "p1", type: "Idea", title: "主张", body: "说明" } },
      { kind: "node.create", value: { id: "en", projectId: "p1", type: "EvidenceRecord", title: "证据", evidenceId: "ev" } },
      {
        kind: "node.create",
        value: { id: "pn", projectId: "p1", type: "Paper", title: "文献", paperLibrary: "u", paperItemKey: "ITEM0002" },
      },
      { kind: "edge.create", value: { id: "e1", projectId: "p1", sourceId: "q", targetId: "c", type: "contains", rationale: "层级" } },
      { kind: "paperLink.create", value: { id: "l1", projectId: "p1", nodeId: "c", library: "u", itemKey: "ITEM0002", relation: "qualifies" } },
      { kind: "evidenceLink.create", value: { id: "el", projectId: "p1", evidenceId: "ev", nodeId: "c", relation: "supports", rationale: "理由" } },
    ],
    { projectId: "p1" },
  );
  await env.repository.saveSnapshots([
    {
      library: "u",
      itemKey: "ITEM0002",
      snapshot: { title: "T", creators: "A", year: "2020", publication: "J", doi: "" },
    },
  ]);
  await env.repository.setLayout("p1", [
    { nodeId: "q", x: 1.5, y: 2 },
    { nodeId: "c", x: 100, y: 200 },
  ]);
}

describe("BackupService", () => {
  let env: Env;

  beforeEach(async () => {
    env = await createEnv();
    await fill(env);
  });

  it("导出 → 清空 → 导入，数据完全相同", async () => {
    const exported = await env.backup.exportProject("p1");
    const empty = await createEnv();
    const result = await empty.backup.importProject(JSON.parse(JSON.stringify(exported)));
    expect(result).toEqual({ projectId: "p1", copied: false });

    const again = await empty.backup.exportProject("p1");
    expect({ ...again, exportedAt: 0 }).toEqual({ ...exported, exportedAt: 0 });
  });

  it("导出文件不含本机的显示信息（连接面、修改者）", async () => {
    const exported = await env.backup.exportProject("p1");
    expect(exported).not.toHaveProperty("anchors");
    expect(exported).not.toHaveProperty("editors");
  });

  it("导出文件通过完整性校验，且带 schemaVersion", async () => {
    const exported = await env.backup.exportProject("p1");
    expect(exported.schemaVersion).toBe("1.0");
    expect(validateExport(exported)).toEqual([]);
  });

  it("导入可以撤销", async () => {
    const exported = await env.backup.exportProject("p1");
    const empty = await createEnv();
    await empty.backup.importProject(exported);
    await empty.mutation.undo("p1");
    expect(await empty.repository.getGraph("p1")).toBeNull();
  });

  it("项目已存在时导入为副本，不覆盖现有数据", async () => {
    const before = await env.repository.getGraph("p1");
    const exported = await env.backup.exportProject("p1");
    const { projectId, copied } = await env.backup.importProject(exported);
    expect(copied).toBe(true);
    expect(projectId).not.toBe("p1");
    expect(await env.repository.getGraph("p1")).toEqual(before);

    const copy = (await env.repository.getGraph(projectId))!;
    expect(copy.project.title).toBe("项目 (2)");
    expect(copy.nodes).toHaveLength(before!.nodes.length);
    expect(copy.edges[0]!.sourceId).not.toBe("q");
    // 引用都指向副本内部。
    const ids = new Set(copy.nodes.map((n) => n.id));
    expect(ids.has(copy.edges[0]!.sourceId)).toBe(true);
    expect(ids.has(copy.evidenceLinks[0]!.nodeId)).toBe(true);
    expect(copy.layout.every((p) => ids.has(p.nodeId))).toBe(true);
    // 证据全局共享，不复制。
    expect(copy.evidenceLinks[0]!.evidenceId).toBe("ev");
  });

  it("生成副本：用给定名称，内容和布局、连接面都复制，原项目不变，可以撤销", async () => {
    await env.repository.setAnchor("p1", "edge:e1", "bottom", "top");
    const before = await env.repository.getGraph("p1");
    const { projectId } = await env.backup.duplicateProject("p1", "项目 副本");
    expect(await env.repository.getGraph("p1")).toEqual(before);

    const copy = (await env.repository.getGraph(projectId))!;
    expect(copy.project.title).toBe("项目 副本");
    expect(copy.nodes.map((n) => n.title).sort()).toEqual(before!.nodes.map((n) => n.title).sort());
    const ids = new Set(copy.nodes.map((n) => n.id));
    expect(copy.nodes.some((n) => before!.nodes.some((o) => o.id === n.id))).toBe(false);
    expect(copy.layout).toHaveLength(before!.layout.length);
    expect(copy.anchors).toEqual([
      { edgeKey: `edge:${copy.edges[0]!.id}`, sourceSide: "bottom", targetSide: "top" },
    ]);
    expect(ids.has(copy.edges[0]!.targetId)).toBe(true);
    expect(copy.evidenceLinks[0]!.evidenceId).toBe("ev");

    await env.mutation.undo(projectId);
    expect(await env.repository.getGraph(projectId)).toBeNull();
    expect(await env.repository.getGraph("p1")).toEqual(before);
  });

  it("已存在的证据保留库里的版本", async () => {
    const exported = await env.backup.exportProject("p1");
    exported.evidence[0]!.finding = "文件里被改过";
    await env.backup.importProject(exported);
    expect(await env.store.get("evidence", "ev")).toMatchObject({ finding: "发现" });
  });

  it("已软删除的项目也不会被覆盖", async () => {
    const exported = await env.backup.exportProject("p1");
    await env.mutation.apply([{ kind: "project.delete", id: "p1" }], { projectId: "p1" });
    const { copied } = await env.backup.importProject(exported);
    expect(copied).toBe(true);
  });

  it("撤销导入后可以再次导入，证据不会指向已删除的行", async () => {
    const exported = JSON.parse(JSON.stringify(await env.backup.exportProject("p1")));
    const empty = await createEnv();
    await empty.backup.importProject(exported);
    await empty.mutation.undo("p1");

    const { projectId, copied } = await empty.backup.importProject(exported);
    expect(copied).toBe(true);
    const copy = (await empty.repository.getGraph(projectId))!;
    expect(copy.evidence).toHaveLength(1);
    expect(copy.evidence[0]!.finding).toBe("发现");
    expect(copy.evidenceLinks[0]!.evidenceId).toBe(copy.evidence[0]!.id);
    const node = copy.nodes.find((n) => n.type === "EvidenceRecord")!;
    expect(node.evidenceId).toBe(copy.evidence[0]!.id);
    // 软删除的行保持原样，重做原来的导入不受影响。
    expect(copy.evidence[0]!.id).not.toBe("ev");
  });

  describe("完整性校验", () => {
    const mutate = async (change: (file: any) => void) => {
      const file = JSON.parse(JSON.stringify(await env.backup.exportProject("p1")));
      change(file);
      return validateExport(file);
    };

    it("拒绝不认识的版本和格式", async () => {
      expect(await mutate((f) => (f.schemaVersion = "9.9"))).not.toEqual([]);
      expect(await mutate((f) => (f.format = "other"))).not.toEqual([]);
      expect(validateExport(null)).not.toEqual([]);
      expect(validateExport({})).not.toEqual([]);
    });

    it("拒绝词汇表以外的值", async () => {
      expect(await mutate((f) => (f.nodes[0].type = "Nope"))).toEqual([
        expect.stringContaining("type Nope"),
      ]);
      expect(await mutate((f) => (f.edges[0].type = "Nope"))).not.toEqual([]);
      expect(await mutate((f) => (f.evidence[0].reviewStatus = "good"))).not.toEqual([]);
    });

    it("拒绝断开的引用", async () => {
      expect(await mutate((f) => (f.edges[0].targetId = "gone"))).not.toEqual([]);
      expect(await mutate((f) => (f.evidenceLinks[0].evidenceId = "gone"))).not.toEqual([]);
      expect(await mutate((f) => (f.paperLinks[0].nodeId = "gone"))).not.toEqual([]);
      expect(await mutate((f) => (f.layout[0].nodeId = "gone"))).not.toEqual([]);
      expect(await mutate((f) => (f.nodes[0].projectId = "other"))).not.toEqual([]);
    });

    it("拒绝重复 ID 和本机编号形式的文献库", async () => {
      expect(await mutate((f) => f.nodes.push(f.nodes[0]))).not.toEqual([]);
      expect(await mutate((f) => (f.paperLinks[0].library = 1))).not.toEqual([]);
    });

    it("校验失败时什么都不写入", async () => {
      const file: any = JSON.parse(JSON.stringify(await env.backup.exportProject("p1")));
      file.edges[0].targetId = "gone";
      const empty = await createEnv();
      await expect(empty.backup.importProject(file)).rejects.toMatchObject({
        code: "error-import-invalid",
      });
      expect(await empty.repository.listProjects()).toEqual([]);
    });
  });
});
