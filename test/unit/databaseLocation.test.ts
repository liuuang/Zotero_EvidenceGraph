import { describe, expect, it } from "vitest";
import { DatabaseLocationService, type DatabaseLocationChange } from "../../src/services/DatabaseLocationService";

function setup() {
  let current = "original.sqlite";
  let pending: DatabaseLocationChange | null = null;
  const files = new Map([[current, "最初数据"], ["other.sqlite", "另一份数据"]]);
  const service = new DatabaseLocationService({
    current: () => current,
    pending: () => pending,
    savePending: value => { pending = value; },
    saveCurrent: path => { current = path; },
    exists: async path => files.has(path),
    validate: async path => {
      if (!files.has(path) || files.get(path) === "损坏") throw new Error("无效数据库");
    },
    copyClosed: async (source, target) => {
      if (!files.has(source) || files.has(target)) throw new Error("不能复制");
      files.set(target, files.get(source)!);
    },
  });
  return { service, files, current: () => current, pending: () => pending };
}

describe("数据库位置切换", () => {
  it("迁移在重启阶段复制最新数据，保留原文件", async () => {
    const state = setup();
    await state.service.schedule("move", "new.sqlite");
    expect(state.current()).toBe("original.sqlite");
    expect(state.files.has("new.sqlite")).toBe(false);
    state.files.set("original.sqlite", "选择位置之后继续编辑的数据");
    expect(await state.service.applyAtStartup()).toBe("new.sqlite");
    expect(state.files.get("new.sqlite")).toBe("选择位置之后继续编辑的数据");
    expect(state.files.get("original.sqlite")).toBe(state.files.get("new.sqlite"));
    expect(state.pending()).toBeNull();
  });

  it("选择已有数据库不覆盖或合并任一文件", async () => {
    const state = setup();
    await state.service.schedule("select", "other.sqlite");
    expect(state.current()).toBe("original.sqlite");
    await state.service.applyAtStartup();
    expect(state.current()).toBe("other.sqlite");
    expect(state.files.get("other.sqlite")).toBe("另一份数据");
    expect(state.files.get("original.sqlite")).toBe("最初数据");
  });

  it("可以取消尚未生效的变更", async () => {
    const state = setup();
    await state.service.schedule("move", "new.sqlite");
    state.service.cancel();
    expect(await state.service.applyAtStartup()).toBe("original.sqlite");
    expect(state.files.has("new.sqlite")).toBe(false);
  });

  it("不覆盖已存在的目标文件", async () => {
    const state = setup();
    await expect(state.service.schedule("move", "other.sqlite")).rejects.toThrow();
    expect(state.pending()).toBeNull();
    await state.service.schedule("move", "new.sqlite");
    state.files.set("new.sqlite", "其他程序新建的数据");
    await expect(state.service.applyAtStartup()).rejects.toThrow();
    expect(state.current()).toBe("original.sqlite");
    expect(state.files.get("new.sqlite")).toBe("其他程序新建的数据");
  });

  it("拒绝损坏或不存在的数据库", async () => {
    const state = setup();
    state.files.set("bad.sqlite", "损坏");
    await expect(state.service.schedule("select", "bad.sqlite")).rejects.toThrow();
    await expect(state.service.schedule("select", "missing.sqlite")).rejects.toThrow();
    expect(state.pending()).toBeNull();
  });

  it("目标在重启前丢失时继续保留当前位置与待处理记录", async () => {
    const state = setup();
    await state.service.schedule("select", "other.sqlite");
    state.files.delete("other.sqlite");
    await expect(state.service.applyAtStartup()).rejects.toThrow();
    expect(state.current()).toBe("original.sqlite");
    expect(state.pending()?.target).toBe("other.sqlite");
  });
});
