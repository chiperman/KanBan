import { isRefreshableAssetSource } from "@/domain/asset-sources";
import { tzzbExpiresAt, tzzbQuoteSymbols, tzzbTarget } from "@/domain/tzzb-holdings";
import { localPreviewEnabled } from "@/server/asset-source-plugins/tzzb-client";
import type { AssetSourceDirectory } from "@/server/ports";
import { parseConnection } from "./longbridge-connection";

export function localTzzbMarketRequest({ headers }: Request) {
  return localPreviewEnabled(headers) && headers.get("sec-fetch-site") === "same-origin" &&
    (headers.get("origin") ?? "http://localhost:3000") === "http://localhost:3000";
}

/** 实时报价和历史图共用同一份已核对持仓，只读取现有快照，不触发同花顺同步。 */
export async function tzzbMarketData(directory: AssetSourceDirectory) {
  const sources = await directory.list();
  const target = tzzbTarget(sources);
  if (!target) return null;
  const provider = sources.find(source => {
    if (source.kind !== "longbridge" || !isRefreshableAssetSource(source)) return false;
    return source.permissions.includes("market-data") && parseConnection(source.credentialReference)?.accountId === source.accountId;
  });
  const { localTzzbSync } = await import("@/server/asset-source-plugins/tzzb-sync");
  const connection = localTzzbSync();
  await connection.ready;
  const status = connection.status();
  if (!status.connected || !status.lastSuccessfulAt || !status.snapshot?.syncedAt || status.issue ||
      status.snapshot.holdingsCheck.status !== "verified") return null;
  return { targetId: target.id, accountId: target.accountId, provider, expiresAt: tzzbExpiresAt(status.snapshot), symbols: tzzbQuoteSymbols(status.snapshot) };
}
