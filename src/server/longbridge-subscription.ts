import { createHash } from "node:crypto";
import { isRefreshableAssetSource, matchesSourceConnection } from "@/domain/asset-sources";
import { longbridgeQuoteSymbols } from "@/domain/longbridge-symbols";
import type { AppServices } from "./app-services";
import type { AssetSourceSummary } from "./ports";

function eligible(source: Parameters<typeof isRefreshableAssetSource>[0]) {
  return source.kind === "longbridge" && isRefreshableAssetSource(source);
}

export function longbridgeSubscription(sources: AssetSourceSummary[]) {
  const targets = sources.filter(eligible)
    .map(source => ({ source, symbols: longbridgeQuoteSymbols(source.snapshot.holdings).sort() }))
    .filter(target => target.symbols.length > 0)
    .sort((a, b) => a.source.id.localeCompare(b.source.id));
  // 只向页面传递版本，账户和凭证引用留在服务端。价格变化不改变订阅。
  const version = targets.length ? createHash("sha256").update(JSON.stringify(targets.map(
    ({ source, symbols }) => [source.id, source.accountId, source.credentialReference, symbols],
  ))).digest("hex") : "";
  return { targets, version };
}

export async function readLongbridgeSubscription(store: AppServices["assetSources"]) {
  const connections = (await store.listConnections()).filter(eligible);
  const sources = await Promise.all(connections.map(async connection => {
    const source = await store.get(connection.id);
    return source && matchesSourceConnection(source, connection) ? source : undefined;
  }));
  return longbridgeSubscription(sources.filter(source => source !== undefined));
}
