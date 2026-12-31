/**
 * MCP 的 JSON-RPC 层（Streamable HTTP 的无状态 JSON 响应模式）。
 * 不依赖 Zotero，可以直接做单元测试。官方 SDK 依赖 Node，无法在插件环境运行，
 * 这里只实现用到的部分；与 SDK 的兼容性由 test/zotero/p2 里的真实客户端验证。
 */

export const SERVER_NAME = "researchgraph";

/** 从新到旧。这几个版本里 tools 相关的部分没有区别。 */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  run(args: Record<string, unknown>): Promise<unknown>;
}

export interface McpServerInfo {
  version: string;
  instructions: string;
  tools: readonly McpTool[];
  describeError(error: unknown): string;
}

type JsonRpcId = string | number | null;

const failure = (id: JsonRpcId, code: number, message: string) => ({
  jsonrpc: "2.0" as const,
  id,
  error: { code, message },
});

const success = (id: JsonRpcId, result: unknown) => ({ jsonrpc: "2.0" as const, id, result });

async function handleOne(message: unknown, server: McpServerInfo): Promise<unknown | null> {
  if (typeof message !== "object" || message === null || Array.isArray(message)) {
    return failure(null, -32600, "Invalid request");
  }
  const { id, method, params } = message as {
    id?: JsonRpcId;
    method?: unknown;
    params?: Record<string, any>;
  };
  // 没有 method 的是客户端发来的响应；没有 id 的是通知。两者都不用回复。
  if (typeof method !== "string" || id === undefined) return null;

  switch (method) {
    case "initialize": {
      const requested = params?.protocolVersion;
      return success(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(requested)
          ? requested
          : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: server.version },
        instructions: server.instructions,
      });
    }
    case "ping":
      return success(id, {});
    case "tools/list":
      return success(id, {
        tools: server.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: { readOnlyHint: tool.readOnly },
        })),
      });
    case "tools/call": {
      const tool = server.tools.find((candidate) => candidate.name === params?.name);
      if (!tool) return failure(id, -32602, `Unknown tool: ${String(params?.name)}`);
      try {
        const result = await tool.run(params?.arguments ?? {});
        return success(id, {
          content: [{ type: "text", text: JSON.stringify(result) }],
        });
      } catch (error) {
        // 工具自身的失败放进结果，AI 才能看到原因并修正。
        return success(id, {
          content: [{ type: "text", text: server.describeError(error) }],
          isError: true,
        });
      }
    }
    default:
      return failure(id, -32601, `Method not found: ${method}`);
  }
}

export interface McpClientInfo {
  name: string;
  version: string;
}

const CLIENT_TEXT_LIMIT = 80;

/**
 * 找出握手消息里客户端自报的名字。名字是客户端自己写的，只用于显示，不作身份依据。
 * 服务器没有会话，所以这是能知道“谁连接过”的唯一时机。
 */
export function clientsInBody(body: unknown): McpClientInfo[] {
  const clients: McpClientInfo[] = [];
  for (const message of Array.isArray(body) ? body : [body]) {
    const { method, params } = (message ?? {}) as { method?: unknown; params?: any };
    if (method !== "initialize") continue;
    const name = params?.clientInfo?.name;
    if (typeof name !== "string" || !name.trim()) continue;
    const version = params?.clientInfo?.version;
    clients.push({
      name: name.trim().slice(0, CLIENT_TEXT_LIMIT),
      version: typeof version === "string" ? version.slice(0, CLIENT_TEXT_LIMIT) : "",
    });
  }
  return clients;
}

/** 返回要发回的内容；全是通知时返回 null，HTTP 层应回复 202。 */
export async function handleMcpBody(
  body: unknown,
  server: McpServerInfo,
): Promise<unknown | null> {
  if (!Array.isArray(body)) return handleOne(body, server);
  // 2025-03-26 版协议允许批量请求。
  const replies: unknown[] = [];
  for (const message of body) {
    const reply = await handleOne(message, server);
    if (reply !== null) replies.push(reply);
  }
  return replies.length > 0 ? replies : null;
}
