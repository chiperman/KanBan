import {
  ignoredAssetKeySet,
  includedAssetKeySet,
  isEvmManagedHolding,
  unrecognizedEvmTokenCandidates,
} from "@/domain/evm-token-preferences";
import type { AssetSourceSummary } from "@/server/ports";

export interface PreferenceAsset {
  sourceAsset: string;
  symbol: string | null;
  detail: string | null;
}

type Wallet = Pick<AssetSourceSummary, "kind" | "snapshot" | "ignoredAssetKeys" | "includedAssetKeys">;

export function evmPreferenceGroups(source: Wallet) {
  const ignoredKeys = ignoredAssetKeySet(source);
  const includedKeys = includedAssetKeySet(source);
  const recognized: PreferenceAsset[] = [];
  const pending: PreferenceAsset[] = [];
  const ignored = new Map<string, PreferenceAsset>();
  const included: PreferenceAsset[] = [];

  for (const holding of source.snapshot.holdings) {
    const { sourceAsset, symbol } = holding;
    if (!sourceAsset || !isEvmManagedHolding(source.kind, holding)) continue;
    if (ignoredKeys.has(sourceAsset)) {
      ignored.set(sourceAsset, { sourceAsset, symbol, detail: null });
    } else if (holding.valuation.status !== "unvalued") {
      const detail = sourceAsset.endsWith(":native") ? "原生币" : holding.name ?? "ERC-20";
      recognized.push({ sourceAsset, symbol, detail });
    }
  }

  for (const { sourceAsset, symbol, quantity } of unrecognizedEvmTokenCandidates(source)) {
    const detail = quantity === null ? "数量无法读取" : null;
    if (ignoredKeys.has(sourceAsset) && !ignored.has(sourceAsset)) {
      ignored.set(sourceAsset, { sourceAsset, symbol, detail });
    }
    if (includedKeys.has(sourceAsset)) {
      included.push({ sourceAsset, symbol, detail });
    } else if (!ignoredKeys.has(sourceAsset)) {
      pending.push({ sourceAsset, symbol, detail: detail ?? `数量：${quantity}` });
    }
  }

  return {
    recognized,
    pending,
    ignored: [...ignored.values()].sort((a, b) => a.sourceAsset.localeCompare(b.sourceAsset)),
    included,
  };
}

export type EvmPreferenceGroups = ReturnType<typeof evmPreferenceGroups>;
