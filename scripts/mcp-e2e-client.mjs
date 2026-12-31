// 用官方 MCP SDK 作为真实客户端，由 test/zotero/p2 启动，验证插件的实现能被它接受。
// 依次调用 RG_CALLS 里的工具，把结果以 JSON 输出。
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const { RG_MODE, RG_URL, RG_TOKEN, RG_BRIDGE, RG_CALLS } = process.env;

const transport =
  RG_MODE === "stdio"
    ? new StdioClientTransport({
        command: process.execPath,
        args: [RG_BRIDGE],
        env: { RESEARCHGRAPH_URL: RG_URL, RESEARCHGRAPH_TOKEN: RG_TOKEN },
      })
    : new StreamableHTTPClientTransport(new URL(RG_URL), {
        requestInit: { headers: { Authorization: `Bearer ${RG_TOKEN}` } },
      });

const client = new Client({ name: "researchgraph-e2e", version: "1" });
const output = {};
try {
  await client.connect(transport);
  output.server = client.getServerVersion();
  output.instructions = client.getInstructions();
  output.tools = (await client.listTools()).tools.map((tool) => tool.name);
  output.calls = [];
  for (const { name, arguments: args } of JSON.parse(RG_CALLS)) {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0].text;
    output.calls.push(result.isError ? { error: text } : { value: JSON.parse(text) });
  }
} catch (error) {
  output.failure = String(error);
} finally {
  await client.close().catch(() => undefined);
}
process.stdout.write(JSON.stringify(output));
process.exit(0);
