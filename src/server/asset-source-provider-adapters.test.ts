import assert from "node:assert/strict";
import test from "node:test";

import { createAssetSourceProviderAdapters } from "@/server/asset-source-provider-adapters";
import type {
  AssetSourceConnections,
  LongbridgeAuthorizationResult,
} from "@/server/ports";
import { connectionReference } from "./asset-sources/longbridge-connection";

const CLI_RESULT: LongbridgeAuthorizationResult = {
  credentials: connectionReference({ version: 1, mode: "cli", accountId: "same-account", account: { memberId: "123", accountChannel: "channel" } }),
  permissions: ["account", "positions"],
  account: { id: "same-account", label: "长桥测试账户" },
  snapshot: {
    total: { amount: "1", currency: "USD" },
    holdings: [],
    exchangeRates: [],
    syncedAt: "2026-08-28T00:00:00.000Z",
  },
};

test("长桥重新授权只替换当前来源，不替换同账户的其他来源", async () => {
  const calls: string[] = [];
  const connections: AssetSourceConnections = {
    async connectLongbridge() {
      calls.push("connectLongbridge");
    },
    async reconnectLongbridge(sourceId) {
      calls.push("reconnectLongbridge:" + sourceId);
    },
    async connectBinance() {},
    async connectOkx() {},
    async connectBitget() {},
    async connectBit() {},
    async connectEvm() {},
    async reconnectEvm() {},
  };

  const adapter = createAssetSourceProviderAdapters({
    longbridge: {
      async previewConnection(mode, observedAt, sourceId) {
        assert.equal(mode, "cli");
        assert.equal(observedAt, CLI_RESULT.snapshot.syncedAt);
        assert.equal(sourceId, "current-longbridge-source");
        calls.push("preview");
        return CLI_RESULT;
      },
      async revalidate({ credentials, observedAt }) {
        assert.equal(credentials, CLI_RESULT.credentials);
        assert.equal(observedAt, CLI_RESULT.snapshot.syncedAt);
        calls.push("revalidate");
        return CLI_RESULT;
      },
    },
    binance: {} as never,
    okx: {} as never,
    bitget: {} as never,
    bit: {} as never,
    evm: {} as never,
    connections,
  }).find((item) => item.provider === "longbridge");
  assert.ok(adapter);

  const sourceId = "current-longbridge-source";
  const at = CLI_RESULT.snapshot.syncedAt;
  const preview = await adapter.authorize({ provider: "longbridge", connectionMode: "cli", sourceId }, at);
  const verified = await adapter.revalidate(preview, at);
  assert.deepEqual(verified.snapshot, CLI_RESULT.snapshot);
  await adapter.connect(verified, sourceId);
  assert.deepEqual(calls, ["preview", "revalidate", "reconnectLongbridge:current-longbridge-source"]);
});
