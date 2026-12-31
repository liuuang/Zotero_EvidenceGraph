import {
  BRIDGE_CHANNEL,
  type RpcArgs,
  type RpcMethod,
  type RpcResult,
} from "../shared/api";
import { t } from "./l10n";

/** 消息桥客户端。这里是 UI 与插件之间的唯一通道，UI 不接触 Zotero 全局对象。 */

export class RpcError extends Error {
  constructor(
    readonly code: string,
    readonly detail: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

let nextId = 1;
const sessionId = crypto.randomUUID();
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
const eventListeners = new Set<(event: string) => void>();

window.addEventListener("message", (event) => {
  // 不能比较 event.source：消息由插件沙箱发出，source 是发送方的全局对象，不是父窗口。
  // 这个页面只运行在 chrome:// 权限下，靠频道名过滤即可。
  if (typeof event.data !== "string") return;
  let message: any;
  try {
    message = JSON.parse(event.data);
  } catch {
    return;
  }
  if (message?.channel !== BRIDGE_CHANNEL) return;
  if (message.event) {
    for (const listener of eventListeners) listener(message.event);
    return;
  }
  if (message.sessionId !== sessionId) return;
  const pending = waiting.get(message.id);
  if (!pending) return;
  waiting.delete(message.id);
  if (message.ok) pending.resolve(message.result);
  else pending.reject(new RpcError(message.code, message.detail));
});

export function call<M extends RpcMethod>(
  method: M,
  ...args: RpcArgs<M> extends undefined ? [] : [RpcArgs<M>]
): Promise<Awaited<RpcResult<M>>> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    window.parent.postMessage(
      JSON.stringify({ channel: BRIDGE_CHANNEL, id, sessionId, method, args: args[0] ?? null }),
      "*",
    );
  });
}

export function onBridgeEvent(listener: (event: string) => void): () => void {
  eventListeners.add(listener);
  return () => eventListeners.delete(listener);
}

export function newId(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 16);
}

export function describeError(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  const detail = (error as { detail?: unknown })?.detail;
  if (typeof code === "string") {
    const message = t(code);
    return detail ? `${message} (${String(detail)})` : message;
  }
  return String(error);
}
