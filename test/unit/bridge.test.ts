import { describe, expect, it, vi } from "vitest";
import { config } from "../../package.json";
import { Bridge } from "../../src/host/bridge";
import { BRIDGE_CHANNEL } from "../../src/shared/api";

function frame() {
  return { contentWindow: { postMessage: vi.fn() } };
}

function harness(handlers: Record<string, (args: any) => unknown>) {
  let currentFrame: ReturnType<typeof frame> | null = frame();
  const window = {
    document: { getElementById: () => currentFrame },
  } as unknown as Window;
  const bridge = new Bridge(() => handlers, () => null);
  return {
    current: () => currentFrame,
    replace: (next: ReturnType<typeof frame> | null) => { currentFrame = next; },
    // 直接等待消息处理结束，以确定性控制 dispatch 尚未回包时的关闭与重开。
    request: (id: number, method: string, sessionId?: string) => (bridge as any).onMessage(window, {
      origin: `chrome://${config.addonRef}`,
      data: JSON.stringify({ channel: BRIDGE_CHANNEL, id, sessionId, method, args: null }),
    }) as Promise<void>,
  };
}

describe("工作台消息桥生命周期", () => {
  it("将正常结果回传给发起请求的当前工作台", async () => {
    const test = harness({ status: () => ({ ready: true }) });
    const current = test.current()!;
    await test.request(1, "status");
    expect(current.contentWindow.postMessage).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ channel: BRIDGE_CHANNEL, id: 1, ok: true, result: { ready: true } }),
      "*",
    );
  });

  it("重开后即使请求编号相同，也不会把旧图谱回包交给新工作台", async () => {
    let release!: (graph: object) => void;
    const pendingGraph = new Promise<object>(resolve => { release = resolve; });
    const getGraph = vi.fn(() => pendingGraph);
    const test = harness({ getGraph, status: () => ({ ready: true }) });
    const previous = test.current()!;
    const oldRequest = test.request(1, "getGraph");
    expect(getGraph).toHaveBeenCalledOnce();

    test.replace(null);
    const reopened = frame();
    test.replace(reopened);
    await test.request(1, "status");
    release({ project: { id: "old-project" }, nodes: [] });
    await oldRequest;

    expect(previous.contentWindow.postMessage).not.toHaveBeenCalled();
    expect(reopened.contentWindow.postMessage).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ channel: BRIDGE_CHANNEL, id: 1, ok: true, result: { ready: true } }),
      "*",
    );
  });

  it("工作台关闭后丢弃仍在等待的回包", async () => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const test = harness({ getGraph: () => pending });
    const previous = test.current()!;
    const request = test.request(2, "getGraph");
    test.replace(null);
    release();
    await request;
    expect(previous.contentWindow.postMessage).not.toHaveBeenCalled();
  });

  it("消息到达时工作台已经关闭，仍完成已经发出的写入", async () => {
    const setLayout = vi.fn(() => ({ moved: 1 }));
    const test = harness({ setLayout });
    const previous = test.current()!;
    test.replace(null);
    await test.request(3, "setLayout");
    expect(setLayout).toHaveBeenCalledOnce();
    expect(previous.contentWindow.postMessage).not.toHaveBeenCalled();
  });

  it("回包保留发起文档的 session，供客户端识别重开前排队的消息", async () => {
    const test = harness({ status: () => ({ ready: true }) });
    const current = test.current()!;
    await test.request(1, "status", "previous-document");
    expect(current.contentWindow.postMessage).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ channel: BRIDGE_CHANNEL, id: 1, sessionId: "previous-document", ok: true, result: { ready: true } }),
      "*",
    );
  });
});
