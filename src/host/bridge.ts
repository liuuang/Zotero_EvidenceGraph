import { config } from "../../package.json";
import { ValidationError } from "../domain/model";
import { BRIDGE_CHANNEL, type RpcRequest, type RpcResponse } from "../shared/api";
import { TAB_ID } from "./workbenchTab";

type Handler = (args: any) => unknown;

const WORKBENCH_ORIGIN = `chrome://${config.addonRef}`;

/**
 * 消息桥服务端。工作台在 iframe 里，两边只传 JSON 字符串：
 * 容器换成独立窗口时 UI 不用改，也不会碰到跨权限域对象的问题。
 */
export class Bridge {
  private readonly listeners = new WeakMap<Window, (event: MessageEvent) => void>();

  constructor(
    private readonly getHandlers: () => Record<string, Handler> | null,
    private readonly getStartupError: () => string | null,
  ) {}

  private frameWindow(window: Window): Window | null {
    const frame = window.document.getElementById(`${TAB_ID}-frame`) as
      | HTMLIFrameElement
      | null;
    return frame?.contentWindow ?? null;
  }

  attach(window: Window): void {
    if (this.listeners.has(window)) return;
    const listener = (event: MessageEvent) => {
      void this.onMessage(window, event);
    };
    this.listeners.set(window, listener);
    window.addEventListener("message", listener);
  }

  detach(window: Window): void {
    const listener = this.listeners.get(window);
    if (listener) {
      window.removeEventListener("message", listener);
      this.listeners.delete(window);
    }
  }

  private async onMessage(window: Window, event: MessageEvent): Promise<void> {
    // chrome 文档之间 event.source 是 null，不能用来判断来源。origin 由浏览器填写，
    // 网页快照等非特权内容伪造不了，它们发到主窗口的消息会在这里被挡掉。
    if (event.origin !== WORKBENCH_ORIGIN || typeof event.data !== "string") return;
    let request: RpcRequest;
    try {
      request = JSON.parse(event.data);
    } catch {
      return;
    }
    if (request?.channel !== BRIDGE_CHANNEL) return;
    const requestingFrame = this.frameWindow(window);
    const response = await this.dispatch(request);
    // 新工作台的请求编号会重新开始，旧工作台的回包只能交给原来的窗口。
    if (!requestingFrame || this.frameWindow(window) !== requestingFrame) return;
    requestingFrame.postMessage(JSON.stringify(response), "*");
  }

  private async dispatch(request: RpcRequest): Promise<RpcResponse> {
    const base = {
      channel: BRIDGE_CHANNEL,
      id: request.id,
      ...(typeof request.sessionId === "string" ? { sessionId: request.sessionId } : {}),
    } as const;
    try {
      const startupError = this.getStartupError();
      if (startupError) {
        if (request.method === "status") {
          return { ...base, ok: true, result: { ready: false, error: startupError } };
        }
        throw new ValidationError("error-database", startupError);
      }
      const handler = this.getHandlers()?.[request.method];
      if (!handler) throw new ValidationError("error-unknown-method", request.method);
      const result = await handler(request.args);
      // 结果必须能序列化，不让 Zotero 对象穿过消息桥。
      return { ...base, ok: true, result: JSON.parse(JSON.stringify(result ?? null)) };
    } catch (error) {
      if (error instanceof ValidationError) {
        return { ...base, ok: false, code: error.code, detail: error.detail };
      }
      Zotero.logError(error as Error);
      return { ...base, ok: false, code: "error-internal", detail: String(error) };
    }
  }

  pushEvent(window: Window, event: "changed" | "sources" | "action"): void {
    this.frameWindow(window)?.postMessage(
      JSON.stringify({ channel: BRIDGE_CHANNEL, event }),
      "*",
    );
  }
}
