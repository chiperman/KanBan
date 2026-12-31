import assert from "node:assert/strict";
import test from "node:test";

import { resource, verifyMcp } from "../../../plugins/tzzb/src/mcp";
import { credentialsFrom } from "@/shared/tzzb-credentials";
import { parseTzzbDiagnostic, tzzbEntry, type TzzbStatus } from "@/shared/tzzb-preview";

test("TZZB 使用真实 MCP 客户端完成初始化，不枚举或调用业务工具", async t => {
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL, init: RequestInit) => {
    assert.equal(String(url), resource);
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer probe");
    if (init.method === "GET") return new Response(null, { status: 405 });
    assert.equal(init.method, "POST");
    const message = JSON.parse(String(init.body));
    methods.push(message.method);
    if (message.method === "notifications/initialized") return new Response(null, { status: 202 });
    assert.equal(message.method, "initialize");
    return Response.json({
      jsonrpc: "2.0", id: message.id,
      result: {
        protocolVersion: message.params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: "test", version: "1" },
      },
    });
  });
  await verifyMcp("probe", new AbortController().signal);
  assert.deepEqual(methods, ["initialize", "notifications/initialized"]);
});

test("凭证只保留 OAuth 字段，拒绝扩大权限，诊断只接受已知连接阶段", () => {
  const credentials = {
    clientId: "client", auth: "Basic client", access: "access", refresh: null,
    validUntil: Date.now() + 60_000, refreshUntil: null, scope: "tools.read",
  };
  assert.deepEqual(credentialsFrom({ ...credentials, accountId: "unused", snapshot: {} }), credentials);
  assert.throws(() => credentialsFrom({ ...credentials, scope: "tools.read tools.write" }));
  assert.equal(parseTzzbDiagnostic({ stage: "positions", category: "invalid" }), undefined);
  assert.deepEqual(parseTzzbDiagnostic({ stage: "mcp", category: "timeout", secret: true }),
    { stage: "mcp", category: "timeout" });
});

test("保存了授权、验证成功、授权过期和验证失败分别显示", () => {
  const saved: TzzbStatus = {
    connected: true, issue: null, running: null, lastVerifiedAt: null,
    lastAttemptAt: null, renewedAt: null, refreshUntil: null,
  };
  assert.equal(tzzbEntry(saved).label, "已保存授权，待验证");
  const verified = { ...saved, lastVerifiedAt: Date.now() };
  assert.equal(tzzbEntry(verified).label, "已连接");
  assert.equal(tzzbEntry({ ...verified, issue: "reauthorize" }).label, "需重新授权");
  assert.equal(tzzbEntry({ ...verified, issue: "network" }).label, "验证失败");
});
