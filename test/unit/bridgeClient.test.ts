import { afterEach, describe, expect, it, vi } from "vitest";
import { BRIDGE_CHANNEL } from "../../src/shared/api";

async function client() {
  vi.resetModules();
  let listener!: (event: { data: string }) => void;
  const postMessage = vi.fn();
  vi.stubGlobal("window", {
    addEventListener: (_event: string, callback: typeof listener) => { listener = callback; },
    parent: { postMessage },
  });
  vi.stubGlobal("navigator", { language: "en-US" });
  const api = await import("../../src/ui/api");
  return {
    api,
    request: () => JSON.parse(postMessage.mock.calls[postMessage.mock.calls.length - 1]![0]),
    respond: (message: object) => listener({ data: JSON.stringify(message) }),
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("工作台客户端回包关联", () => {
  it("重开后请求编号从 1 开始时，忽略旧文档同编号的排队回包", async () => {
    const previous = await client();
    void previous.api.call("status");
    const oldRequest = previous.request();
    const reopened = await client();
    const result = reopened.api.call("status");
    const newRequest = reopened.request();
    expect(oldRequest.id).toBe(1);
    expect(newRequest.id).toBe(1);
    expect(oldRequest.sessionId).not.toBe(newRequest.sessionId);

    const resolved = vi.fn();
    void result.then(resolved);
    reopened.respond({
      channel: BRIDGE_CHANNEL, id: 1, sessionId: oldRequest.sessionId,
      ok: true, result: { project: { id: "old-project" }, nodes: [] },
    });
    await Promise.resolve();
    expect(resolved).not.toHaveBeenCalled();

    reopened.respond({
      channel: BRIDGE_CHANNEL, id: 1, sessionId: newRequest.sessionId,
      ok: true, result: { ready: true },
    });
    await expect(result).resolves.toEqual({ ready: true });
  });

  it("忽略缺少 session 的旧回包，仍处理当前工作台的推送事件", async () => {
    const current = await client();
    const result = current.api.call("status"), request = current.request();
    const resolved = vi.fn(), event = vi.fn();
    void result.then(resolved);
    current.api.onBridgeEvent(event);
    current.respond({ channel: BRIDGE_CHANNEL, id: request.id, ok: true, result: null });
    current.respond({ channel: BRIDGE_CHANNEL, event: "changed" });
    await Promise.resolve();
    expect(resolved).not.toHaveBeenCalled();
    expect(event).toHaveBeenCalledExactlyOnceWith("changed");
    current.respond({ channel: BRIDGE_CHANNEL, id: request.id, sessionId: request.sessionId, ok: true, result: { ready: true } });
    await expect(result).resolves.toEqual({ ready: true });
  });
});
