import assert from "node:assert/strict";
import test from "node:test";

import { LongbridgeOAuthState } from "./oauth-state";

const TTL_MS = 10 * 60_000;

function start(state: LongbridgeOAuthState, token = "state-one") {
  state.rememberStart(token, {
    codeVerifier: "verifier",
    redirectUri: "http://localhost/callback",
  });
}

test("长桥 OAuth 状态使用应用时钟判断十分钟过期边界", () => {
  let now = 1_000_000;
  const state = new LongbridgeOAuthState(() => now);

  start(state);
  now += TTL_MS;
  assert.ok(state.consumeStart("state-one"));

  start(state, "state-two");
  now += TTL_MS + 1;
  assert.equal(state.consumeStart("state-two"), null);
});

test("长桥 OAuth 状态消费后立即失效", () => {
  const state = new LongbridgeOAuthState(() => 1_000_000);
  start(state);

  assert.ok(state.consumeStart("state-one"));
  assert.equal(state.consumeStart("state-one"), null);
});
