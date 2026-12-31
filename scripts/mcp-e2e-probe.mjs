// 发送 fetch 无法构造的请求（伪造 Host、带 Origin），由 test/zotero/p2 启动。
// 带着正确的令牌也要被拒绝：这些防的是网页和 DNS 重绑定，不是缺令牌。
import { request } from "node:http";

const { RG_URL, RG_TOKEN } = process.env;

function probe(headers) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
    const client = request(
      RG_URL,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${RG_TOKEN}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          ...headers,
        },
      },
      (response) => {
        response.resume();
        response.on("end", () => resolve({ status: response.statusCode }));
        response.on("error", () => resolve({ status: response.statusCode }));
      },
    );
    client.on("error", (error) => resolve({ dropped: true, error: error.code }));
    client.end(body);
  });
}

process.stdout.write(
  JSON.stringify({
    plain: await probe({}),
    evilHost: await probe({ Host: "evil.example" }),
    origin: await probe({ Origin: "https://evil.example" }),
    browserAgent: await probe({ "User-Agent": "Mozilla/5.0" }),
  }),
);
