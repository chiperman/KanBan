import assert from "node:assert/strict";
import test from "node:test";

import {
  ReadSession, validateIntrospection, type Grant, type IntrospectionRead, type SessionDeps,
} from "../../../plugins/tzzb/src/oauth";
import { AuthorizationError, QueryError, type Sample } from "../../../plugins/tzzb/src/positions";
import { issuer, resource } from "../../../plugins/tzzb/src/mcp";
import type { TzzbCredentials } from "@/shared/tzzb-credentials";
import type { TzzbSnapshot } from "@/shared/tzzb-preview";

const now = 1_800_000_000_000;
const metadata = {
  issuer,
  authorization_endpoint: issuer + "oauth2/authorize",
  token_endpoint: issuer + "oauth2/token",
  registration_endpoint: issuer + "oauth2/register",
  revocation_endpoint: issuer + "oauth2/revoke",
  introspection_endpoint: issuer + "oauth2/introspect",
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["client_secret_basic"],
  revocation_endpoint_auth_methods_supported: ["client_secret_basic"],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { "content-type": "application/json" },
  });
}

function snapshot(): TzzbSnapshot {
  return {
    brokerNamed: true, syncedAt: now - 60_000, asset: "1000", market: "800", available: "200",
    holdings: [{ code: "600000", name: "浦发银行", quantity: "10", price: "80", cost: "70", value: "800", profit: "100" }],
    holdingsCheck: { status: "verified", issues: [], reportedRows: 1 },
  };
}

function sample(accountId = "account"): Sample {
  return {
    accountId, syncedAt: now - 60_000, asset: "1000", market: "800", available: "200",
    balances: new Map(), positions: new Map([["600000", { quantity: "10", price: "80", cost: "70", profit: "100" }]]),
  };
}

function report(complete = true) {
  return { lines: [], complete, sample: sample(), snapshot: snapshot() };
}

function credentials(): TzzbCredentials {
  return {
    clientId: "client", auth: "Basic client", accountId: "account",
    access: "access-old", refresh: "refresh-old",
    validUntil: now + 3_600_000, refreshUntil: now + 86_400_000, scope: "tools.read",
  };
}

function grant(): Grant {
  return {
    state: "state", authorizationUrl: new URL("https://example.invalid/authorize"),
    codeVerifier: "verifier", auth: "Basic client", redirectUri: "http://127.0.0.1/callback",
    metadata: metadata as Grant["metadata"], name: "KanBan TZZB Local", clientId: "client",
  };
}

function fakeFetch(handler: (request: {
  url: string;
  method: string;
  body: URLSearchParams;
  headers: Headers;
}) => Response | Promise<Response>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body instanceof URLSearchParams
      ? new URLSearchParams(init.body)
      : typeof init?.body === "string" ? new URLSearchParams(init.body) : new URLSearchParams();
    return handler({
      url: String(input), method: init?.method ?? "GET", body, headers: new Headers(init?.headers),
    });
  }) as typeof fetch;
}

function baseFetch(options: {
  active?: (token: string) => boolean;
  offline?: boolean;
  tokenResponse?: (body: URLSearchParams) => Response | Promise<Response>;
  revoked?: () => boolean;
} = {}) {
  return fakeFetch(({ url, body }) => {
    if (url.endsWith(".well-known/oauth-authorization-server")) return json(metadata);
    if (url === issuer + "oauth2/token") {
      if (body.get("grant_type") === "authorization_code") {
        return json({
          access_token: "access-old", refresh_token: "refresh-old", token_type: "Bearer",
          expires_in: 3600, scope: "tools.read",
        });
      }
      return options.tokenResponse?.(body) ?? json({
        access_token: "access-new", refresh_token: "refresh-new", token_type: "Bearer",
        expires_in: 3600, scope: "tools.read",
      });
    }
    if (url === issuer + "oauth2/revoke") return new Response(null, { status: 200 });
    if (url === issuer + "oauth2/introspect") {
      if (options.offline) return new Response(null, { status: 503 });
      const token = body.get("token") ?? "";
      if (options.revoked?.() || options.active?.(token) === false) return json({ active: false });
      return json({
        active: true, scope: "tools.read", exp: Math.floor((now + 3_600_000) / 1000),
      });
    }
    throw new Error("unexpected URL: " + url);
  });
}

function deps(fetcher: typeof fetch, reader: SessionDeps["reader"]): Partial<SessionDeps> {
  return { fetcher, reader, now: () => now };
}

test("授权 introspection 必须明确 active、tools.read 和有效期", () => {
  assert.deepEqual(validateIntrospection({ ok: false }, now, { label: "访问令牌" }), {
    ok: false, issue: "connection", reason: "unavailable", message: "未能确认访问令牌状态，未查询账户。",
  });
  const inactive = validateIntrospection({ ok: true, data: { active: false } }, now, { label: "访问令牌" });
  assert.ok(!inactive.ok); assert.equal(inactive.issue, "reauthorize");
  const extraScope = validateIntrospection({ ok: true, data: { active: true, expiry: now + 1000, scope: "tools.read tools.write" } }, now, { label: "访问令牌" });
  assert.ok(!extraScope.ok); assert.equal(extraScope.issue, "reauthorize");
  const expired = validateIntrospection({ ok: true, data: { active: true, expiry: now - 1, scope: "tools.read" } }, now, { label: "访问令牌" });
  assert.ok(!expired.ok); assert.equal(expired.issue, "reauthorize");
  const noScope = validateIntrospection({ ok: true, data: { active: true, expiry: now + 1000 } }, now, { label: "访问令牌" });
  assert.ok(!noScope.ok); assert.equal(noScope.issue, "connection");
  const noExpiry = validateIntrospection({ ok: true, data: { active: true, scope: "tools.read" } }, now, { label: "访问令牌" });
  assert.ok(!noExpiry.ok); assert.equal(noExpiry.issue, "connection");
  assert.deepEqual(validateIntrospection({ ok: true, data: { active: true, expiry: now + 1000, scope: "tools.read" } }, now, { label: "访问令牌" }), {
    ok: true, expiresAt: now + 1000,
  });
});

test("初次授权在无法确认或明确失效时不查询持仓", async () => {
  for (const active of [undefined, false]) {
    let readerCalls = 0;
    const fetcher = baseFetch({ active: () => active === undefined ? true : active, offline: active === undefined });
    const session = new ReadSession(grant(), deps(fetcher, async () => {
      readerCalls++;
      return report();
    }));
    await assert.rejects(session.open(grant(), "code", new AbortController().signal, []),
      (error: unknown) => error instanceof AuthorizationError && error.issue === (active === undefined ? "connection" : "reauthorize"));
    assert.equal(readerCalls, 0);
  }
});

test("初次授权验证通过后才查询持仓", async () => {
  let readerCalls = 0;
  const session = new ReadSession(grant(), deps(baseFetch(), async () => {
    readerCalls++;
    return report();
  }));
  const result = await session.open(grant(), "code", new AbortController().signal, []);
  assert.equal(readerCalls, 1);
  assert.equal(result?.asset, "1000");
});

test("同步在 access 验证失败时不查询，也不误触发续期", async () => {
  let readerCalls = 0;
  let exchanges = 0;
  const session = ReadSession.restore(credentials(), deps(baseFetch({ offline: true }), async () => {
    readerCalls++;
    return report();
  }));
  const result = await session.synchronize(credentials(), new AbortController().signal, async () => {
    exchanges++;
  }, async () => { exchanges++; });
  assert.deepEqual(result, { issue: "connection" });
  assert.equal(readerCalls, 0);
  assert.equal(exchanges, 0);
});

test("只读查询的网络异常与超时保持可重试分类", async () => {
  for (const issue of ["network", "timeout"] as const) {
    const session = ReadSession.restore(credentials(), deps(baseFetch(), async () => {
      throw new QueryError(issue, issue);
    }));
    const result = await session.synchronize(credentials(), new AbortController().signal, async () => {}, async () => {});
    assert.deepEqual(result, { issue });
  }
});

test("有效刷新授权续期后先持久化新凭证，再查询持仓", async () => {
  const order: string[] = [];
  let saved: TzzbCredentials | undefined;
  let readerCalls = 0;
  const fetcher = baseFetch({ active: token => token !== "access-old" });
  const session = ReadSession.restore(credentials(), deps(fetcher, async () => {
    readerCalls++;
    order.push("read");
    return report();
  }));
  const result = await session.synchronize(credentials(), new AbortController().signal, async () => {
    order.push("marker");
  }, async value => {
    saved = value;
    order.push("save");
  });
  assert.ok("snapshot" in result);
  assert.deepEqual(order, ["marker", "save", "read"]);
  assert.equal(readerCalls, 1);
  assert.equal(saved?.access, "access-new");
  assert.equal(saved?.refresh, "refresh-new");
});

test("刷新请求结果未确认时撤销新令牌且不再查询", async () => {
  let readerCalls = 0;
  let revoked = false;
  const fetcher = baseFetch({
    active: token => token !== "access-old" && !revoked,
  });
  const session = ReadSession.restore(credentials(), deps(fetcher, async () => {
    readerCalls++;
    return report();
  }));
  const result = await session.synchronize(credentials(), new AbortController().signal, async () => {
    revoked = false;
  }, async () => {
    revoked = true;
    throw new Error("storage failed");
  });
  assert.ok("issue" in result);
  assert.equal(result.issue, "reauthorize");
  assert.equal(readerCalls, 0);
});

test("持续观察每次查询前重新验证授权，无法验证时保留上次数据", async () => {
  let readerCalls = 0;
  let offline = false;
  const stateful = new ReadSession(grant(), deps(fakeFetch(({ url, body }) => {
    if (url.endsWith(".well-known/oauth-authorization-server")) return json(metadata);
    if (url === issuer + "oauth2/token") return json({
      access_token: "access-old", refresh_token: "refresh-old", token_type: "Bearer",
      expires_in: 3600, scope: "tools.read",
    });
    if (url === issuer + "oauth2/introspect") return offline
      ? new Response(null, { status: 503 })
      : json({ active: true, scope: "tools.read", exp: Math.floor((now + 3_600_000) / 1000) });
    throw new Error(url);
  }), async () => {
    readerCalls++;
    return report();
  }));
  await stateful.open(grant(), "code", new AbortController().signal, []);
  assert.equal(readerCalls, 1);
  offline = true;
  const failed = await stateful.check(new AbortController().signal);
  assert.equal(failed.ok, false);
  assert.equal(failed.issue, "connection");
  assert.equal(readerCalls, 1);
  offline = false;
  const passed = await stateful.check(new AbortController().signal);
  assert.equal(passed.ok, true);
  assert.equal(readerCalls, 2);
});

test("刷新令牌轮换失败后不重放可能已消耗的刷新令牌", async () => {
  let readerCalls = 0;
  let tokenCalls = 0;
  let activeAccess = true;
  const fetcher = fakeFetch(({ url, body }) => {
    if (url.endsWith(".well-known/oauth-authorization-server")) return json(metadata);
    if (url === issuer + "oauth2/token") {
      tokenCalls++;
      if (body.get("grant_type") === "authorization_code") return json({
        access_token: "access-old", refresh_token: "refresh-old", token_type: "Bearer",
        expires_in: 3600, scope: "tools.read",
      });
      return new Response(null, { status: 503 });
    }
    if (url === issuer + "oauth2/introspect") {
      const token = body.get("token") ?? "";
      return json({
        active: token === "refresh-old" || (token === "access-old" && activeAccess),
        scope: "tools.read", exp: Math.floor((now + 3_600_000) / 1000),
      });
    }
    throw new Error(url);
  });
  const session = new ReadSession(grant(), deps(fetcher, async () => {
    readerCalls++;
    return report();
  }));
  await session.open(grant(), "code", new AbortController().signal, []);
  activeAccess = false;
  const failed = await session.check(new AbortController().signal);
  assert.equal(failed.ok, false);
  assert.equal(failed.issue, "reauthorize");
  assert.equal(readerCalls, 1);
  const callsAfterFailure = tokenCalls;
  await session.check(new AbortController().signal);
  assert.equal(tokenCalls, callsAfterFailure);
});
