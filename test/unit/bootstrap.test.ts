import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const APP_SHUTDOWN = 2;
const ADDON_DISABLE = 4;

function loadBootstrap() {
  const hooks = {
    onAppQuit: vi.fn(async () => undefined),
    onShutdown: vi.fn(async () => undefined),
  };
  const context: Record<string, any> = {
    APP_SHUTDOWN,
    Zotero: { __addonInstance__: { hooks } },
  };
  runInNewContext(readFileSync("addon/bootstrap.js", "utf8"), context);
  return { hooks, shutdown: context.shutdown as (data: object, reason: number) => Promise<void> };
}

describe("bootstrap shutdown", () => {
  it("Zotero 退出时关闭数据库，否则下次启动会做完整性检查", async () => {
    const { hooks, shutdown } = loadBootstrap();
    await shutdown({}, APP_SHUTDOWN);
    expect(hooks.onAppQuit).toHaveBeenCalledOnce();
    expect(hooks.onShutdown).not.toHaveBeenCalled();
  });

  it("停用插件时走完整清理", async () => {
    const { hooks, shutdown } = loadBootstrap();
    await shutdown({}, ADDON_DISABLE);
    expect(hooks.onShutdown).toHaveBeenCalledOnce();
    expect(hooks.onAppQuit).not.toHaveBeenCalled();
  });
});
