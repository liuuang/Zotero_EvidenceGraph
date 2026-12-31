import { afterEach, describe, expect, it, vi } from "vitest";
import { PluginUpdateService } from "../../src/host/updateService";
import { UPDATE_MANIFEST_URL, UPDATE_REPOSITORY } from "../../src/domain/updates";
import pkg from "../../package.json";

const next = `${pkg.version.split(".").slice(0, 2).join(".")}.${Number(pkg.version.split(".")[2]) + 1}`;
const entry = (version = next) => ({
  version,
  update_link: `https://github.com/${UPDATE_REPOSITORY}/releases/download/v${version}/research-graph-for-zotero.xpi`,
});
const manifest = (updates: unknown = [entry()]) => ({
  addons: { [pkg.config.addonID]: { updates } },
});
function mockResponse(body: unknown, status = 200) {
  const fetcher = vi.fn(async () => ({
    ok: status === 200, status, json: async () => body,
  }));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("PluginUpdateService", () => {
  it("插件作用域没有 AbortController 时使用主窗口 API", async () => {
    const controller = globalThis.AbortController;
    const fetcher = mockResponse(manifest());
    vi.stubGlobal("Zotero", { getMainWindow: () => ({ AbortController: controller, fetch: fetcher, setTimeout, clearTimeout }) });
    vi.stubGlobal("AbortController", undefined);
    vi.stubGlobal("fetch", undefined);
    expect(await new PluginUpdateService().check()).toMatchObject({ status: "available" });
  });
  it("直接读取公开清单，不请求 GitHub API", async () => {
    const fetcher = mockResponse(manifest());
    const result = await new PluginUpdateService().check();
    expect(result).toMatchObject({ latestVersion: next, status: "available", updateAvailable: true, assetUrl: entry().update_link });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(UPDATE_MANIFEST_URL, expect.objectContaining({ cache: "no-store" }));
    expect(UPDATE_MANIFEST_URL).not.toContain("api.github.com");
  });
  it.each([pkg.version, "0.0.1"])("相同或旧版 %s 不提示升级", async (version) => {
    mockResponse(manifest([entry(version)]));
    expect(await new PluginUpdateService().check()).toMatchObject({ status: "current", updateAvailable: false });
  });
  it("清单包含多个版本时选择最新版本", async () => {
    mockResponse(manifest([entry(pkg.version), entry(next), entry("0.0.1")]));
    expect(await new PluginUpdateService().check()).toMatchObject({ latestVersion: next });
  });
  it("清单不存在时给出明确状态", async () => {
    mockResponse(null, 404);
    expect(await new PluginUpdateService().check()).toMatchObject({ status: "no-release", updateAvailable: false });
  });
  it("缺少安装包时不允许升级", async () => {
    mockResponse(manifest([{ version: next }]));
    expect(await new PluginUpdateService().check()).toMatchObject({ status: "no-asset", updateAvailable: false });
  });
  it.each([null, {}, manifest([]), manifest([null]), manifest([{ version: "latest" }])])("拒绝无效清单 %j", async (body) => {
    mockResponse(body);
    await expect(new PluginUpdateService().check()).rejects.toThrow("error-update-invalid");
  });
  it.each([
    "https://example.com/plugin.xpi",
    "https://github.com/other/repo/releases/download/v1/plugin.xpi",
    entry().update_link + "?redirect=other",
    entry(pkg.version).update_link,
  ])("拒绝其他来源或版本不匹配的安装包 %s", async (url) => {
    mockResponse(manifest([{ version: next, update_link: url }]));
    await expect(new PluginUpdateService().install()).rejects.toThrow("error-update-invalid");
  });
  it.each([403, 429, 500])("HTTP %s 返回可识别的检查错误", async (status) => {
    mockResponse(null, status);
    await expect(new PluginUpdateService().check()).rejects.toThrow("error-update-check");
  });
  it("网络异常返回可识别的检查错误", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Network error")));
    await expect(new PluginUpdateService().check()).rejects.toThrow("error-update-check");
  });
  it("十五秒后取消挂起请求", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new Error("aborted")));
    })));
    const check = expect(new PluginUpdateService().check()).rejects.toThrow("error-update-check");
    await vi.advanceTimersByTimeAsync(15000);
    await check;
  });
  it("安装时使用重新校验后的清单地址", async () => {
    mockResponse(manifest());
    let listener: { onInstallEnded(): void };
    const installer = {
      addListener: vi.fn((value) => { listener = value; }),
      removeListener: vi.fn(),
      install: vi.fn(() => listener.onInstallEnded()),
    };
    const getInstallForURL = vi.fn(async () => installer);
    vi.stubGlobal("ChromeUtils", { importESModule: () => ({ AddonManager: { getInstallForURL } }) });
    expect(await new PluginUpdateService().install()).toEqual({ version: next, restartRequired: true });
    expect(getInstallForURL).toHaveBeenCalledWith(entry().update_link, expect.objectContaining({ version: next }));
  });
});
