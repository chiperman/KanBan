import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { complete, normalizeBaseURL } from "./gateway";

test("助手只向已配置端点发送最小摘要，拒绝重定向、泄密回显和异常响应", async t => {
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(body);
    if (req.url !== "/v1/chat/completions" || req.headers.authorization !== "Bearer private-key") {
      res.writeHead(401).end();
    } else if (body.includes("redirect")) {
      res.writeHead(307, { location: "/leak" }).end();
    } else if (body.includes("busy")) {
      res.writeHead(429).end("private-key");
    } else {
      res.end(JSON.stringify({ choices: [{ message: { content: body.includes("echo") ? "private-key" : "ok" } }] }));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const service = {
    id: "private-id", keyReference: "private-reference", name: "private-name",
    model: "fixture", temperature: 0.15, baseURL: "http://127.0.0.1:" + address.port,
  };
  const ask = (summary: string) => complete(service, "private-key", summary, [], null, AbortSignal.timeout(4000));
  assert.equal(await ask("summary"), "ok");
  assert.equal(JSON.parse(requests[0]).temperature, 0.15);
  assert.doesNotMatch(requests[0], /private/);
  await assert.rejects(ask("redirect"), /未能完成/);
  await assert.rejects(ask("busy"), /额度/);
  await assert.rejects(ask("echo"), /文字/);
  assert.equal(requests.length, 4);
  for (const url of ["http://169.254.169.254", "http://example.org", "https://a:b@example.org", "https://example.org/?key=x"]) {
    assert.throws(() => normalizeBaseURL(url));
  }
});
