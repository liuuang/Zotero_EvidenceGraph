#!/usr/bin/env node
// ResearchGraph 的 stdio 桥接：给只能启动本地命令的 MCP 客户端用。
// 只转发消息，所有逻辑都在 Zotero 插件里。没有依赖，需要 Node 18 或更新版本。
import { createInterface } from "node:readline";

const url = process.env.RESEARCHGRAPH_URL;
const token = process.env.RESEARCHGRAPH_TOKEN;
if (!url || !token) {
  console.error("RESEARCHGRAPH_URL and RESEARCHGRAPH_TOKEN are required. See CONNECT.md.");
  process.exit(1);
}

const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const fail = (id, message) =>
  write({ jsonrpc: "2.0", id: id ?? null, error: { code: -32000, message } });

async function forward(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    fail(null, "Invalid JSON");
    return;
  }
  // 通知没有 id，失败时也不能回复。
  const id = message?.id;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(message),
    });
    if (response.status === 202) return;
    if (!response.ok) {
      if (id !== undefined) {
        const hint =
          response.status === 401 ? "Reconnect AI in Zotero: the token is not valid." : "";
        fail(id, `ResearchGraph returned HTTP ${response.status}. ${hint}`.trim());
      }
      return;
    }
    write(await response.json());
  } catch (error) {
    if (id !== undefined) {
      fail(id, `Cannot reach Zotero. Is it running? (${error.message})`);
    }
  }
}

// 按顺序转发：前一批写入完成后才处理下一条，AI 才能读到自己刚写的内容。
let queue = Promise.resolve();
createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim()) queue = queue.then(() => forward(line));
});
