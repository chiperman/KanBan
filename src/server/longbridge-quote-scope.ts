import { createHmac } from "node:crypto";
import { canReadLongbridgeQuotes, isRefreshableAssetSource, matchesSourceConnection } from "@/domain/asset-sources";
import { longbridgeQuoteSymbols, quoteSelector } from "@/domain/longbridge-symbols";
import type { AppServices } from "./app-services";

async function readQuoteTargets(services: AppServices) {
  const connections = (await services.assetSources.listConnections()).filter(source =>
    source.kind === "longbridge" && isRefreshableAssetSource(source),
  );
  if (!connections.length) return { state: "idle", targets: [] } as const;
  if (!services.longbridgeConnections?.subscribeQuotes ||
    (services.pluginManagement && !services.pluginManagement.status().installed.some(
      plugin => plugin.id === "longbridge" && plugin.enabled && plugin.healthy,
    ))) return { state: "disabled", targets: [] } as const;

  const targets = [];
  let denied = false;
  for (const connection of connections) {
    const source = await services.assetSources.get(connection.id);
    if (!source || !matchesSourceConnection(source, connection)) continue;
    if (!canReadLongbridgeQuotes(source)) {
      denied = true;
      continue;
    }
    const held = longbridgeQuoteSymbols(source.snapshot.holdings);
    if (!held.length) continue;
    const entries = await Promise.all(held.map(async symbol => ({
      symbol, selector: await quoteSelector(source.id, source.accountId, symbol),
    })));
    targets.push({ source, entries });
  }
  return { state: denied ? "forbidden" : targets.length ? "available" : "idle", targets } as const;
}

// 版本只用于跳过未变化的数据库读取。授权始终取自当前会话和服务端持仓。
export async function longbridgeQuoteScope(services: AppServices, token: string) {
  const version = services.assetSources.version?.();
  const { state, targets } = await readQuoteTargets(services);
  const entries = targets.flatMap(({ source, entries }) =>
    entries.map(({ symbol, selector }) => [source.id, symbol, selector])).sort();
  // 会话、绑定或持仓改变时使旧订阅失效，凭证引用留在服务端。
  const bindings = targets.map(({ source }) => [source.id, source.credentialReference]).sort();
  const revision = createHmac("sha256", token).update(JSON.stringify([state, bindings, entries])).digest("base64url");
  return { version, targets, scope: { state, entries, revision } };
}
