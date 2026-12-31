import { canReadLongbridgeQuotes } from "@/domain/asset-sources";
import { tzzbQuoteSymbols, tzzbTarget } from "@/domain/tzzb-holdings";
import type { AssetSourceDirectory } from "@/server/ports";
import { localTzzbRequest, localTzzbSession } from "@/server/asset-source-plugins/tzzb-access";
import { parseConnection } from "./longbridge-connection";

export function localTzzbMarketRequest(request: Request) {
  return localTzzbRequest(request) && localTzzbSession(request.headers);
}

/** 实时报价和历史图共用同一份已核对持仓，只读取现有快照，不触发同花顺同步。 */
export async function tzzbMarketData(directory: AssetSourceDirectory) {
  const sources = await directory.list();
  const target = tzzbTarget(sources);
  if (!target) return null;
  const provider = sources.find(source =>
    canReadLongbridgeQuotes(source) && parseConnection(source.credentialReference)?.accountId === source.accountId,
  );
  const { localTzzbSync } = await import("@/server/asset-source-plugins/tzzb-sync");
  const connection = localTzzbSync();
  await connection.ready;
  const status = connection.status();
  const window = connection.marketWindow();
  if (!window || !status.connected || !status.lastSuccessfulAt || !status.snapshot?.syncedAt || status.issue ||
      status.snapshot.holdingsCheck.status !== "verified") return null;
  return { targetId: target.id, accountId: target.accountId, provider, ...window, symbols: tzzbQuoteSymbols(status.snapshot) };
}
