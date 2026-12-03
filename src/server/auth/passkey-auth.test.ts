import assert from "node:assert/strict";
import test from "node:test";
import {
  challengeCookieHeader,
  clearChallengeCookieHeader,
  clearSessionCookieHeader,
  relyingParty,
  sessionCookieHeader,
} from "./cookies";
import {
  clearChallenges,
  consumeChallenge,
  issueChallenge,
  withOwnerCredentialLock,
} from "./challenges";
import { rejectCrossOrigin } from "./request-origin";

const context = { purpose: "login" as const, origin: "http://localhost", rpID: "localhost", credentialId: "owner" };
const now = new Date("2026-09-19T00:00:00Z");

// 挑战票据：一次性消费、上下文绑定、期限与并发锁
test("挑战只消费一次，绑定上下文、期限并拒绝伪造", () => {
  clearChallenges();
  const token = issueChallenge(context, "signed-challenge", null, now);
  assert.equal(consumeChallenge(token, context, now), "signed-challenge");
  assert.equal(consumeChallenge(token, context, now), null);
  assert.equal(consumeChallenge("forged", context, now), null);
  for (const mismatch of [{ ...context, purpose: "register" as const }, { ...context, origin: "https://evil.example" }, { ...context, rpID: "evil.example" }, { ...context, credentialId: "other" }]) {
    assert.equal(consumeChallenge(issueChallenge(context, "x", null, now), mismatch, now), null);
  }
  assert.equal(consumeChallenge(issueChallenge(context, "x", null, now), context, new Date(now.getTime() + 300_000)), null);
});

test("重签发及重置使旧挑战失效", () => {
  const old = issueChallenge(context, "old", null, now);
  const next = issueChallenge(context, "new", old, now);
  assert.equal(consumeChallenge(old, context, now), null);
  assert.equal(consumeChallenge(next, context, now), "new");
  const beforeRestart = issueChallenge(context, "restart", null, now);
  clearChallenges();
  assert.equal(consumeChallenge(beforeRestart, context, now), null);
});

test("凭证更新互斥且失败后释放，不覆盖并发注册", async () => {
  let owner: string | null = null;
  const register = (id: string) => withOwnerCredentialLock(async () => {
    if (owner) return false;
    await Promise.resolve();
    owner = id;
    return true;
  });
  assert.deepEqual(await Promise.all([register("a"), register("b")]), [true, false]);
  await assert.rejects(withOwnerCredentialLock(async () => { throw new Error("failure"); }));
  assert.equal(await withOwnerCredentialLock(async () => "released"), "released");
});

test("公开入口保留 Secure Cookie 并校验 WebAuthn origin", () => {
  const old = process.env.PAD_PUBLIC_ORIGIN;
  try {
    for (const origin of [undefined, "http://localhost:3101", "https://assets.example"]) {
      if (origin) process.env.PAD_PUBLIC_ORIGIN = origin;
      else delete process.env.PAD_PUBLIC_ORIGIN;
      const request = new Request("http://localhost:3101/api", {
        headers: { "x-forwarded-proto": "http", "x-forwarded-host": "other.example" },
      });
      for (const header of [
        challengeCookieHeader("challenge", request),
        clearChallengeCookieHeader(request),
        sessionCookieHeader("session", request),
        clearSessionCookieHeader(request),
      ]) {
        assert.equal(header.includes("; Secure"), origin?.startsWith("https:") ?? false);
        assert.ok(header.includes("Path=/; HttpOnly; SameSite="));
      }
      const expected = new URL(origin ?? request.url);
      assert.deepEqual(relyingParty(request), { rpID: expected.hostname, origin: expected.origin });
    }

    const request = new Request("http://localhost:3101/api");
    process.env.PAD_PUBLIC_ORIGIN = "http://assets.example";
    assert.throws(() => sessionCookieHeader("session", request), /HTTPS/);
    process.env.PAD_PUBLIC_ORIGIN = "https://assets.example/path";
    assert.throws(() => sessionCookieHeader("session", request), /纯 origin/);
  } finally {
    if (old === undefined) delete process.env.PAD_PUBLIC_ORIGIN;
    else process.env.PAD_PUBLIC_ORIGIN = old;
  }
});

test("公开 HTTPS 与应用监听端口的本机 HTTP 入口各用对应 Cookie", () => {
  const old = process.env.PAD_PUBLIC_ORIGIN;
  const oldPort = process.env.PORT;
  try {
    process.env.PAD_PUBLIC_ORIGIN = "https://assets.example:8443";
    process.env.PORT = "3001";

    const publicRequest = new Request("http://localhost:3001/api", {
      method: "POST",
      headers: { origin: "https://assets.example:8443", "sec-fetch-site": "same-origin" },
    });
    assert.equal(rejectCrossOrigin(publicRequest), null);
    assert.match(sessionCookieHeader("session", publicRequest), /; Secure/);

    for (const origin of ["http://localhost:3001", "http://127.0.0.1:3001", "http://[::1]:3001"]) {
      const localRequest = new Request(origin + "/api", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin" },
      });
      assert.equal(rejectCrossOrigin(localRequest), null);
      assert.doesNotMatch(sessionCookieHeader("session", localRequest), /; Secure/);
      assert.doesNotMatch(clearSessionCookieHeader(localRequest), /; Secure/);
      assert.deepEqual(relyingParty(localRequest), {
        rpID: "assets.example",
        origin: "https://assets.example:8443",
      });
    }

    for (const [origin, site] of [
      ["http://localhost:8443", "same-site"],
      ["https://other.example", "same-site"],
      ["http://localhost:3001", "cross-site"],
    ]) {
      const request = new Request("http://localhost:3001/api", {
        method: "POST",
        headers: { origin, "sec-fetch-site": site },
      });
      assert.equal(rejectCrossOrigin(request)?.status, 403);
    }
  } finally {
    if (old === undefined) delete process.env.PAD_PUBLIC_ORIGIN;
    else process.env.PAD_PUBLIC_ORIGIN = old;
    if (oldPort === undefined) delete process.env.PORT;
    else process.env.PORT = oldPort;
  }
});

test("未配置公开入口时仍拒绝异源请求", () => {
  const old = process.env.PAD_PUBLIC_ORIGIN;
  try {
    delete process.env.PAD_PUBLIC_ORIGIN;
    assert.equal(
      rejectCrossOrigin(new Request("http://localhost:3000/api", {
        method: "POST",
        headers: { origin: "https://evil.example" },
      }))?.status,
      403,
    );
    assert.equal(
      rejectCrossOrigin(new Request("http://localhost:3000/api", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      })),
      null,
    );
  } finally {
    if (old === undefined) delete process.env.PAD_PUBLIC_ORIGIN;
    else process.env.PAD_PUBLIC_ORIGIN = old;
  }
});
