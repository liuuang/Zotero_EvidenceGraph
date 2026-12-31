import { config, version } from "../../package.json";
import { parseSettings } from "../domain/settings";
import { clientsInBody, handleMcpBody, type McpServerInfo } from "../mcp/protocol";
import type { AiClientRecord, AiStatus } from "../shared/api";
import { SERVER_INSTRUCTIONS, createMcpTools, describeToolError } from "../mcp/tools";
import type { App } from "./app";
import { t } from "./l10n";

const Z = () => Zotero as unknown as Record<string, any>;

export const MCP_PATH = `/${config.addonRef}/mcp`;
const TOKEN_PREF = `${config.prefsPrefix}.mcpToken`;
const AI_FOLDER = `${config.addonRef}-ai`;
const BRIDGE_FILE = "researchgraph-mcp.mjs";
const CONTENT_URL = `chrome://${config.addonRef}/content/ai`;

const CLIENTS_PREF = `${config.prefsPrefix}.aiClients`;
const MAX_CLIENTS = 20;

export const getMcpToken = (): string => Z().Prefs.get(TOKEN_PREF, true) || "";

/** 连接过的客户端，最近的在前。只有通过令牌校验的握手才会记录。 */
export function listAiClients(): AiClientRecord[] {
  try {
    const stored = JSON.parse(Z().Prefs.get(CLIENTS_PREF, true) || "[]");
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function recordAiClients(body: unknown): void {
  const seen = clientsInBody(body);
  if (seen.length === 0) return;
  const now = Date.now();
  const merged = new Map(listAiClients().map((client) => [client.name, client]));
  for (const client of seen) merged.set(client.name, { ...client, lastSeen: now });
  const list = [...merged.values()]
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .slice(0, MAX_CLIENTS);
  Z().Prefs.set(CLIENTS_PREF, JSON.stringify(list), true);
}

export const aiFolderPath = (): string => PathUtils.join(Z().DataDirectory.dir, AI_FOLDER);

/** 给设置页看的连接状态。令牌留在插件这边，不发给工作台页面。 */
export function getAiStatus(): AiStatus {
  const port: number | undefined = Z().Server.port;
  return {
    connected: getMcpToken() !== "",
    url: port ? `http://127.0.0.1:${port}${MCP_PATH}` : null,
    folder: aiFolderPath(),
    clients: listAiClients(),
  };
}

function newToken(): string {
  const bytes = new Uint8Array(32);
  (Zotero.getMainWindow() as unknown as Window).crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function createServerInfo(app: App): McpServerInfo {
  return {
    version,
    instructions: SERVER_INSTRUCTIONS,
    tools: createMcpTools({
      mutation: app.mutation,
      repository: app.repository,
      adapter: app.adapter,
      versions: app.versions,
      newId: app.newId,
      checkSources: async (projectId) => app.handlers.checkSources({ projectId }),
      settings: async () =>
        parseSettings((await app.handlers.getUiState({ key: "settings" })) ?? null),
    }),
    describeError: describeToolError,
  };
}

const JSON_TYPE = "application/json";
const jsonError = (status: number, message: string) =>
  [status, JSON_TYPE, JSON.stringify({ error: message })] as const;

/**
 * 注册到 Zotero 的本地服务器。Host 校验和浏览器请求拦截由 Zotero 完成（server.js:325、412），
 * 这里只负责令牌：没有点过“连接 AI”时不存在令牌，所有请求都被拒绝。
 */
export function registerMcpEndpoint(getApp: () => App | null): () => void {
  function Endpoint(this: Record<string, unknown>) {}
  Endpoint.prototype = {
    supportedMethods: ["GET", "POST", "DELETE"],
    supportedDataTypes: [JSON_TYPE],
    // 参数个数决定 Zotero 用哪种调用方式（server.js:478），必须只有一个。
    async init(request: {
      method: string;
      headers: Record<string, string | undefined>;
      data: unknown;
    }) {
      const token = getMcpToken();
      if (!token || request.headers.authorization !== `Bearer ${token}`) {
        return jsonError(401, "Invalid or missing token");
      }
      // 不提供服务器主动推送，也没有会话。客户端看到 405 就只用 POST（MCP 规范）。
      if (request.method !== "POST") return 405;
      const app = getApp();
      if (!app) return jsonError(503, "ResearchGraph is not ready");
      if (request.data === null || request.data === undefined) {
        return jsonError(400, "Expected a JSON body");
      }
      try {
        recordAiClients(request.data);
      } catch (error) {
        // 只是显示用的记录，不能影响请求本身。
        Zotero.logError(error as Error);
      }
      const reply = await handleMcpBody(request.data, createServerInfo(app));
      return reply === null ? 202 : [200, JSON_TYPE, JSON.stringify(reply)];
    },
  };
  const endpoints = Z().Server.Endpoints;
  endpoints[MCP_PATH] = Endpoint;
  return () => {
    delete endpoints[MCP_PATH];
  };
}

function connectionGuide(url: string, token: string, bridgePath: string, skillDir: string) {
  const http = {
    mcpServers: {
      researchgraph: {
        type: "http",
        url,
        headers: { Authorization: `Bearer ${token}` },
      },
    },
  };
  const stdio = {
    mcpServers: {
      researchgraph: {
        command: "node",
        args: [bridgePath],
        env: { RESEARCHGRAPH_URL: url, RESEARCHGRAPH_TOKEN: token },
      },
    },
  };
  return [
    `# ${t("ai-guide-title")}`,
    "",
    t("ai-guide-warning"),
    "",
    `## ${t("ai-guide-http")}`,
    "",
    "```json",
    JSON.stringify(http, null, 2),
    "```",
    "",
    `## ${t("ai-guide-stdio")}`,
    "",
    "```json",
    JSON.stringify(stdio, null, 2),
    "```",
    "",
    `## ${t("ai-guide-skill")}`,
    "",
    skillDir,
    "",
  ].join("\n");
}

/** 生成令牌，并把连接说明、桥接脚本和 Skill 写到数据目录，用户才能从外部使用。 */
export async function connectAi(): Promise<string> {
  const port: number = Z().Server.port;
  const token = getMcpToken() || newToken();
  Z().Prefs.set(TOKEN_PREF, token, true);

  const folder = PathUtils.join(Z().DataDirectory.dir, AI_FOLDER);
  const skillDir = PathUtils.join(folder, "skills", config.addonRef);
  const io = (globalThis as any).IOUtils;
  await io.makeDirectory(skillDir, { createAncestors: true, ignoreExisting: true });
  const copy = async (name: string, target: string) => {
    const content = await Z().File.getContentsFromURLAsync(`${CONTENT_URL}/${name}`);
    await io.writeUTF8(target, content);
  };
  const bridgePath = PathUtils.join(folder, BRIDGE_FILE);
  await copy(BRIDGE_FILE, bridgePath);
  await copy("SKILL.md", PathUtils.join(skillDir, "SKILL.md"));
  await io.writeUTF8(
    PathUtils.join(folder, "CONNECT.md"),
    connectionGuide(`http://127.0.0.1:${port}${MCP_PATH}`, token, bridgePath, skillDir),
  );
  return folder;
}

/** 清除令牌后接口立即拒绝请求。说明文件里有令牌，一并删除。 */
export async function disconnectAi(): Promise<void> {
  Z().Prefs.clear(TOKEN_PREF, true);
  Z().Prefs.clear(CLIENTS_PREF, true);
  const path = PathUtils.join(Z().DataDirectory.dir, AI_FOLDER, "CONNECT.md");
  await (globalThis as any).IOUtils.remove(path, { ignoreAbsent: true });
}
