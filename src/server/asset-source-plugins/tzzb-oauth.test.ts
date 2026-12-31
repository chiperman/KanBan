import assert from "node:assert/strict";
import test from "node:test";

import {
  finishGrant, ReadSession, startGrant, validateIntrospection, type Grant, type SessionDeps,
} from "../../../plugins/tzzb/src/oauth";
import { AuthorizationError, PreviewError, QueryError } from "../../../plugins/tzzb/src/errors";
import { issuer } from "../../../plugins/tzzb/src/mcp";
import type { TzzbCredentials } from "@/shared/tzzb-credentials";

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

function credentials(): TzzbCredentials {
  return {
    clientId: "client", auth: "Basic client",
    access: "access-old", refresh: "refresh-old",
    validUntil: now + 3_600_000, refreshUntil: now + 86_400_000, scope: "tools.read",
  };
}

function grant(): Grant {
  return {
    state: "state", authorizationUrl: new URL("https://example.invalid/authorize"),
    codeVerifier: "verifier", auth: "Basic client", redirectUri: "http://127.0.0.1/callback",
    metadata: metadata as Grant["metadata"], name: "KanBan TZZB", clientId: "client",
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

function deps(fetcher: typeof fetch, probe: SessionDeps["probe"]): Partial<SessionDeps> {
  return { fetcher, probe, now: () => now };
}

test("访问令牌核验必须明确 active、tools.read 和有效期", () => {
  assert.deepEqual(validateIntrospection({ ok: false }, now, "access_token"), {
    ok: false, issue: "connection", reason: "unavailable", message: "未能确认访问令牌状态，未连接 MCP。",
  });
  const inactive = validateIntrospection({ ok: true, data: { active: false } }, now, "access_token");
  assert.ok(!inactive.ok); assert.equal(inactive.issue, "reauthorize");
  const extraScope = validateIntrospection({ ok: true, data: { active: true, expiry: now + 1000, scope: "tools.read tools.write" } }, now, "access_token");
  assert.ok(!extraScope.ok); assert.equal(extraScope.issue, "reauthorize");
  const expired = validateIntrospection({ ok: true, data: { active: true, expiry: now - 1, scope: "tools.read" } }, now, "access_token");
  assert.ok(!expired.ok); assert.equal(expired.issue, "reauthorize");
  const noScope = validateIntrospection({ ok: true, data: { active: true, expiry: now + 1000 } }, now, "access_token");
  assert.ok(!noScope.ok); assert.equal(noScope.issue, "connection");
  const noExpiry = validateIntrospection({ ok: true, data: { active: true, scope: "tools.read" } }, now, "access_token");
  assert.ok(!noExpiry.ok); assert.equal(noExpiry.issue, "connection");
  assert.deepEqual(validateIntrospection({ ok: true, data: { active: true, expiry: now + 1000, scope: "tools.read" } }, now, "access_token"), {
    ok: true, expiresAt: now + 1000,
  });
});

test("初次授权在无法确认或明确失效时不验证 MCP 连接", async () => {
  for (const active of [undefined, false]) {
    let probeCalls = 0;
    const fetcher = baseFetch({ active: () => active === undefined ? true : active, offline: active === undefined });
    const session = new ReadSession(grant(), deps(fetcher, async () => {
      probeCalls++;
    }));
    await assert.rejects(session.open(grant(), "code", new AbortController().signal, []),
      (error: unknown) => error instanceof AuthorizationError && error.issue === (active === undefined ? "connection" : "reauthorize"));
    assert.equal(probeCalls, 0);
  }
});

test("首次授权在 MCP 验证通过后才保存，连接失败则撤销且不保存", async () => {
  for (const scenario of ["success", "offline", "unexpected"]) {
    const events: string[] = [];
    const revoked = new Set<string>();
    const original = baseFetch({ active: token => !revoked.has(token) });
    const fetcher: typeof fetch = async (url, init) => {
      if (String(url).endsWith("/token") && scenario !== "unexpected") {
        return json({ access_token: "access-old", token_type: "Bearer", expires_in: 3600, scope: "tools.read" });
      }
      if (String(url).endsWith("/revoke")) revoked.add((init?.body as URLSearchParams).get("token")!);
      return original(url, init);
    };
    const outcome = await finishGrant(grant(), "code", new AbortController().signal, {
      renewable: false, checkOwner: async () => {}, beforeExchange: async () => { events.push("marker"); },
      save: async value => {
        events.push("save");
        assert.deepEqual(value, { ...credentials(), refresh: null, refreshUntil: null });
      },
    }, deps(fetcher, async token => {
      events.push("probe");
      assert.equal(token, "access-old");
      if (scenario === "offline") throw new QueryError("network", "offline");
    }));
    if (scenario === "unexpected") {
      assert.deepEqual(events, ["marker"]);
      assert.equal(outcome.ok, false);
      assert.deepEqual(outcome.diagnostic, { stage: "refresh", category: "unexpected" });
      assert.deepEqual([...revoked], ["refresh-old", "access-old"]);
    } else if (scenario === "offline") {
      assert.deepEqual(events, ["marker", "probe"]);
      assert.equal(outcome.ok, false);
      assert.deepEqual(outcome.diagnostic, { stage: "mcp", category: "network" });
      assert.deepEqual([...revoked], ["access-old"]);
    } else {
      assert.deepEqual(events, ["marker", "probe", "save"]);
      assert.deepEqual(outcome, { ok: true, lines: [] });
      assert.equal(revoked.size, 0);
    }
  }
});

test("访问令牌验证失败时不验证连接，也不误触发续期", async () => {
  let probeCalls = 0;
  let exchanges = 0;
  const session = ReadSession.restore(credentials(), deps(baseFetch({ offline: true }), async () => {
    probeCalls++;
  }));
  const result = await session.verifyConnection(credentials(), new AbortController().signal, async () => {
    exchanges++;
  }, async () => { exchanges++; });
  assert.deepEqual(result, { issue: "connection" });
  assert.equal(probeCalls, 0);
  assert.equal(exchanges, 0);
});

test("验证连接时的网络异常与超时保持可重试分类", async () => {
  for (const issue of ["network", "timeout"] as const) {
    const session = ReadSession.restore(credentials(), deps(baseFetch(), async () => {
      throw new QueryError(issue, issue);
    }));
    const result = await session.verifyConnection(credentials(), new AbortController().signal, async () => {}, async () => {});
    assert.deepEqual(result, { issue });
  }
});

test("有效刷新授权续期后先持久化新凭证，再验证 MCP 连接", async () => {
  const order: string[] = [];
  let saved: TzzbCredentials | undefined;
  let probeCalls = 0;
  const fetcher = baseFetch({ active: token => token !== "access-old" });
  const session = ReadSession.restore(credentials(), deps(fetcher, async () => {
    probeCalls++;
    order.push("probe");
  }));
  const result = await session.verifyConnection(credentials(), new AbortController().signal, async () => {
    order.push("marker");
  }, async value => {
    saved = value;
    order.push("save");
  });
  assert.deepEqual(result, { verified: true });
  assert.deepEqual(order, ["marker", "save", "probe"]);
  assert.equal(probeCalls, 1);
  assert.equal(saved?.access, "access-new");
  assert.equal(saved?.refresh, "refresh-new");
});

test("轮换保存失败时撤销新令牌，旧续期凭据仍有效则要求核对撤销", async () => {
  let probeCalls = 0;
  let revoked = false;
  const fetcher = baseFetch({
    active: token => token !== "access-old" && !revoked,
  });
  const session = ReadSession.restore(credentials(), deps(fetcher, async () => {
    probeCalls++;
  }));
  const result = await session.verifyConnection(credentials(), new AbortController().signal, async () => {
    revoked = false;
  }, async () => {
    revoked = true;
    throw new Error("storage failed");
  });
  assert.ok("issue" in result);
  assert.equal(result.issue, "revokeLocal");
  assert.equal(probeCalls, 0);
});

test("持续观察每次验证连接前重新验证授权，无法验证时停止连接", async () => {
  let probeCalls = 0;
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
    probeCalls++;
  }));
  await stateful.open(grant(), "code", new AbortController().signal, []);
  assert.equal(probeCalls, 1);
  offline = true;
  const failed = await stateful.check(new AbortController().signal);
  assert.equal(failed.ok, false);
  assert.equal(failed.issue, "connection");
  assert.equal(probeCalls, 1);
  offline = false;
  const passed = await stateful.check(new AbortController().signal);
  assert.equal(passed.ok, true);
  assert.equal(probeCalls, 2);
});

test("刷新令牌轮换失败后不重放可能已消耗的刷新令牌", async () => {
  let probeCalls = 0;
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
    probeCalls++;
  }));
  await session.open(grant(), "code", new AbortController().signal, []);
  activeAccess = false;
  const failed = await session.check(new AbortController().signal);
  assert.equal(failed.ok, false);
  assert.equal(failed.issue, "reauthorize");
  assert.equal(probeCalls, 1);
  const callsAfterFailure = tokenCalls;
  await session.check(new AbortController().signal);
  assert.equal(tokenCalls, callsAfterFailure);
});

test("同花顺注册不带 scope，授权明确只读并按用户选择申请续期，拒绝范围或类型不符", async t => {
  const redirect = grant().redirectUri;
  let override: Record<string, unknown> = {};
  let requested: unknown;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (String(url).endsWith(".well-known/oauth-authorization-server")) return json(metadata);
    assert.equal(String(url), metadata.registration_endpoint);
    const registration = JSON.parse(String(init.body));
    requested = registration.grant_types;
    if (Object.hasOwn(registration, "scope")) return json({ error: "invalid_client_metadata" }, 400);
    return json({ ...registration, client_id: "mock-client", client_secret: "mock-secret", ...override }, 201);
  });
  for (const renewable of [false, true]) {
    const mode = { renewable, checkOwner: async () => {}, beforeExchange: async () => {}, save: async () => {} };
    const start = () => startGrant(redirect, new AbortController().signal, mode);
    override = {};
    const { authorizationUrl } = await start();
    assert.deepEqual(requested, renewable ? ["authorization_code", "refresh_token"] : ["authorization_code"]);
    assert.equal(authorizationUrl.searchParams.get("scope"), "tools.read");
    assert.equal(authorizationUrl.searchParams.get("resource"), issuer + "mcp");
    assert.equal(authorizationUrl.searchParams.get("code_challenge_method"), "S256");
    override = { scope: "tools.read" };
    assert.equal((await start()).authorizationUrl.searchParams.get("scope"), "tools.read");
    override = { scope: "tools.read tools.write" };
    await assert.rejects(start);
    override = { grant_types: renewable ? ["authorization_code"] : ["authorization_code", "refresh_token"] };
    await assert.rejects(start);
  }
});

test("同花顺注册拒绝和服务不可用单独提示，不透传响应或重试授权", async t => {
  let status = 400;
  let registrations = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (String(url).endsWith(".well-known/oauth-authorization-server")) return json(metadata);
    assert.equal(String(url), metadata.registration_endpoint);
    registrations++;
    return json({ error_description: "private-response" }, status);
  });
  for (const code of [400, 429, 503]) {
    status = code;
    await assert.rejects(startGrant(grant().redirectUri, new AbortController().signal), (error: unknown) =>
      error instanceof PreviewError && error.category === (code === 400 ? "denied" : "unavailable") &&
      !JSON.stringify(error).includes("private-response") && !error.message.includes("private-response"));
  }
  assert.equal(registrations, 3);
});

test("仅刷新令牌可省略范围，仍须有效且有截止时间，拒绝异常授权并撤销", async () => {
  for (const scenario of ["valid", "missing", "invalid", "empty", "broader", "expired", "no-expiry",
    "missing-both", "missing-access", "absent", "same"]) {
    const revoked = new Set<string>();
    const original = baseFetch({ active: token => !revoked.has(token) });
    const fetcher: typeof fetch = async (url, init) => {
      const token = (init?.body as URLSearchParams)?.get("token");
      if (String(url).endsWith("/token") && (scenario === "absent" || scenario === "same")) {
        return json({ access_token: "access-old", token_type: "Bearer", scope: "tools.read",
          refresh_token: scenario === "same" ? "access-old" : undefined });
      }
      if (String(url).endsWith("/revoke")) revoked.add(token!);
      if (String(url).endsWith("/introspect") && token === "access-old" && !revoked.has(token) && scenario === "missing-access") {
        return json({ active: true, exp: now / 1000 + 300 });
      }
      if (String(url).endsWith("/introspect") && token === "refresh-old" && !revoked.has(token)) {
        const scope = scenario.startsWith("missing") ? undefined : scenario === "invalid" ? null :
          scenario === "empty" ? "" : scenario === "broader" ? "tools.read tools.write" : "tools.read";
        const exp = scenario === "no-expiry" || scenario === "missing-both" ? undefined : now / 1000 + (scenario === "expired" ? 0 : 12345);
        return json({ active: true, scope, exp });
      }
      return original(url, init);
    };
    const events: string[] = [];
    const outcome = await finishGrant(grant(), "code", new AbortController().signal, {
      renewable: true, checkOwner: async () => {}, beforeExchange: async () => { events.push("marker"); },
      save: async value => {
        assert.equal(value.refreshUntil, now + 12345000);
        events.push("save");
      },
    }, deps(fetcher, async () => { events.push("probe"); }));
    assert.doesNotMatch(JSON.stringify(outcome), /access-old|refresh-old|Basic client/);
    assert.equal(outcome.ok, scenario === "valid" || scenario === "missing", scenario);
    assert.deepEqual(events, outcome.ok ? ["marker", "probe", "save"] : ["marker"]);
    if (!outcome.ok) {
      assert.ok(revoked.has("access-old"));
      if (scenario !== "absent" && scenario !== "same") assert.ok(revoked.has("refresh-old"));
    }
    if (scenario === "missing-access") assert.deepEqual(outcome.diagnostic, { stage: "access", category: "scopeMissing" });
    if (scenario === "no-expiry" || scenario === "missing-both") {
      assert.equal(outcome.issue, "refreshExpiry");
      assert.deepEqual(outcome.diagnostic, { stage: "refresh", category: "expiry" });
    }
  }
});

test("续期前后兼容刷新令牌省略范围，严格核验换发的访问权限和续期截止时间", async () => {
  for (const scenario of ["expired", "alias", "missing-before", "broad-before", "no-expiry-before", "missing-after",
    "broad-after", "missing-access", "broad-access", "empty-scope", "retained"]) {
    const saved = credentials();
    if (scenario === "expired") saved.refreshUntil = now;
    if (scenario === "alias") saved.refresh = saved.access;
    const revoked = new Set<string>();
    let exchanges = 0;
    const original = baseFetch({ active: token => token !== saved.access && !revoked.has(token),
      tokenResponse: body => {
        exchanges++;
        assert.equal(body.get("scope"), "tools.read");
        assert.equal(body.get("resource"), issuer + "mcp");
        return json({ access_token: "access-new", token_type: "Bearer",
          scope: scenario === "empty-scope" ? "" : undefined,
          refresh_token: scenario === "retained" ? undefined : "refresh-new" });
      } });
    const fetcher: typeof fetch = async (url, init) => {
      const token = (init?.body as URLSearchParams)?.get("token");
      if (String(url).endsWith("/revoke")) revoked.add(token!);
      if (String(url).endsWith("/introspect") && token && !revoked.has(token)) {
        if (token === "refresh-old" && scenario === "no-expiry-before") return json({ active: true });
        if (token === "refresh-old" && scenario === "retained") return json({ active: true, exp: now / 1000 + 100 });
        if ((token === "refresh-old" && scenario.endsWith("-before")) ||
            (token === "refresh-new" && scenario.endsWith("-after")) ||
            (token === "access-new" && scenario.endsWith("-access"))) {
          return json({ active: true, exp: now / 1000 + 100,
            scope: scenario.startsWith("missing") ? undefined : "tools.read tools.write" });
        }
      }
      return original(url, init);
    };
    const events: string[] = [];
    const session = ReadSession.restore(saved, deps(fetcher, async () => { events.push("probe"); }));
    const result = await session.verifyConnection(saved, new AbortController().signal,
      async () => { events.push("marker"); }, async value => {
        assert.equal(value.refresh, scenario === "retained" ? "refresh-old" : "refresh-new");
        assert.equal(value.access, "access-new");
        assert.equal(value.scope, "tools.read");
        events.push("save");
      });
    const blocked = ["expired", "alias", "broad-before", "no-expiry-before"].includes(scenario);
    const success = ["missing-before", "missing-after", "retained"].includes(scenario);
    assert.equal(exchanges, blocked ? 0 : 1, scenario);
    assert.deepEqual(events, blocked ? [] : success ? ["marker", "save", "probe"] : ["marker"], scenario);
    if (scenario === "no-expiry-before") assert.deepEqual(result, { issue: "refreshExpiry" });
    assert.deepEqual([...revoked], blocked || success ? [] : ["refresh-new", "access-new"], scenario);
    assert.equal("verified" in result, success, scenario);
  }
});

test("轮换后旧值仍有效或无法确认时，保存新凭据并保留撤销待核对标记", async () => {
  for (const prior of ["active", "unavailable", "inactive"]) {
    let rotated = false;
    const original = baseFetch({ active: token => token !== "access-old" });
    const fetcher: typeof fetch = async (url, init) => {
      if (String(url).endsWith("/token")) rotated = true;
      if (rotated && String(url).endsWith("/introspect") && (init?.body as URLSearchParams).get("token") === "refresh-old") {
        return prior === "unavailable" ? json({}, 503) : json({ active: prior === "active" });
      }
      return original(url, init);
    };
    const saved = credentials();
    const session = ReadSession.restore(saved, deps(fetcher, async () => {}));
    let warning: boolean | undefined;
    const result = await session.verifyConnection(saved, new AbortController().signal, async () => {},
      async (_value, unconfirmed) => { warning = unconfirmed; });
    assert.deepEqual(result, { verified: true });
    assert.equal(warning, prior !== "inactive");
  }
});

test("首次兑换后会话失效时撤销授权，不初始化 MCP 或保存", async () => {
  const revoked = new Set<string>();
  const original = baseFetch({ active: token => !revoked.has(token) });
  const events: string[] = [];
  const outcome = await finishGrant(grant(), "code", new AbortController().signal, {
    renewable: true, beforeExchange: async () => {},
    checkOwner: async () => { events.push("check"); throw new Error("expired"); },
    save: async () => { events.push("save"); },
  }, deps(async (url, init) => {
    if (String(url).endsWith("/revoke")) revoked.add((init?.body as URLSearchParams).get("token")!);
    return original(url, init);
  }, async () => { events.push("probe"); }));
  assert.equal(outcome.ok, false);
  assert.deepEqual(events, ["check"]);
  assert.deepEqual([...revoked], ["refresh-old", "access-old"]);
});

test("观察模式轮换后权限异常，不能仅凭新凭据已撤销就报告完成", async () => {
  const revoked = new Set<string>();
  let expired = false;
  const original = baseFetch({
    active: token => !revoked.has(token) && (!expired || token !== "access-old"),
    tokenResponse: () => json({ access_token: "access-new", refresh_token: "refresh-new", token_type: "Bearer", scope: "" }),
  });
  const session = new ReadSession(grant(), deps(async (url, init) => {
    if (String(url).endsWith("/revoke")) revoked.add((init?.body as URLSearchParams).get("token")!);
    return original(url, init);
  }, async () => {}));
  const signal = new AbortController().signal;
  await session.open(grant(), "code", signal, []);
  expired = true;
  assert.equal((await session.check(signal)).ok, false);
  assert.equal((await session.close()).ok, false);
  assert.deepEqual([...revoked], ["refresh-new", "access-new"]);
});
