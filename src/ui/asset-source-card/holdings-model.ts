import { decimalCompare } from "@/domain/decimal";
import { assetSourceKindMetadata } from "@/domain/asset-source-kinds";
import {
  activeSourceHoldings,
  evmAssetFilter,
  unrecognizedEvmTokenCandidates,
} from "@/domain/evm-token-preferences";
import { compareNullableDecimalDescending } from "@/domain/valuation";
import type { AssetHolding } from "@/server/ports";

import type { AssetSourceView } from "./types";

export function assetSourceHoldingsModel({
  showSensitiveInfo,
  hideSmallCryptoHoldings,
  holdingKeys,
  source,
}: {
  showSensitiveInfo: boolean;
  hideSmallCryptoHoldings: boolean;
  holdingKeys: ReadonlyMap<AssetHolding, string>;
  source: AssetSourceView;
}) {
  const metadata = assetSourceKindMetadata(source.kind);
  const supportsSmallHoldingFilter = metadata?.supportsSmallHoldingFilter ?? false;
  const supportsEvmTokenPreferences = metadata?.supportsEvmTokenPreferences ?? false;
  const supportsProductCoverage = metadata?.supportsProductCoverage ?? false;
  const orderedHoldings = activeSourceHoldings(source).toSorted((left, right) =>
    !showSensitiveInfo ? left.symbol.localeCompare(right.symbol) : compareNullableDecimalDescending(
      left.sourceMarketValue?.amount ?? null,
      right.sourceMarketValue?.amount ?? null,
    ),
  );
  const cashHoldings = orderedHoldings.filter(
    ({ assetClass }) => assetClass === "cash",
  );
  const positionHoldings = orderedHoldings.filter(
    ({ assetClass }) => assetClass !== "cash",
  );
  const reviewedPositionHoldings = positionHoldings;
  const followed = evmAssetFilter(source);
  const unreadableEvmTokens = supportsEvmTokenPreferences
    ? unrecognizedEvmTokenCandidates(source).filter(
      (token) =>
        token.quantity === null && followed(token.sourceAsset),
    )
    : [];
  const cashBalances = cashHoldings.flatMap((holding) =>
    holding.cashBalances ?? [{
      amount: holding.marketValue ?? holding.quantity,
      availableCash: holding.quantity,
      currency: holding.currency,
      frozenCash: "0",
      settlingCash: "0",
      withdrawCash: holding.quantity,
    }]
  );
  const hiddenSmallHoldingCount = supportsSmallHoldingFilter
    ? reviewedPositionHoldings.filter(
      (holding) =>
        holding.marketValue !== null &&
        decimalCompare(holding.marketValue, "1") < 0,
    ).length
    : 0;
  const visibleHoldings = supportsSmallHoldingFilter && hideSmallCryptoHoldings
    ? reviewedPositionHoldings.filter(
      (holding) =>
        holding.marketValue === null ||
        decimalCompare(holding.marketValue, "1") >= 0,
    )
    : reviewedPositionHoldings;
  const unvaluedCount = visibleHoldings.filter(
    ({ valuation }) => valuation.status === "unvalued",
  ).length;
  const quoteUnavailableCount = visibleHoldings.filter(
    ({ valuation }) => valuation.status === "quote-unavailable",
  ).length;
  const valuedCount =
    visibleHoldings.length - unvaluedCount - quoteUnavailableCount;

  return {
    cashBalances,
    compactProfitColumns: source.kind === "longbridge",
    hiddenSmallHoldingCount,
    quoteUnavailableCount,
    showPlatformProfit: visibleHoldings.some(
      (holding) => holding.platformProfit !== null,
    ),
    supportsProductCoverage,
    supportsSmallHoldingFilter,
    unvaluedCount,
    unreadableEvmTokens,
    valuationAriaLabel: quoteUnavailableCount > 0
      ? `${valuedCount} 项已估值，${unvaluedCount} 项未估值，${quoteUnavailableCount} 项行情未接入`
      : `${valuedCount} 项已估值，${unvaluedCount} 项未估值`,
    valuationCaption: unvaluedCount > 0
      ? `${unvaluedCount} 项未估值${
        quoteUnavailableCount > 0 ? `，${quoteUnavailableCount} 项行情未接入` : ""
      }`
      : quoteUnavailableCount > 0
        ? `${quoteUnavailableCount} 项行情未接入`
        : "已全部估值",
    valuationSegments: visibleHoldings.map((holding) => ({
      key: holdingKeys.get(holding)!,
      tone:
        holding.valuation.status === "unvalued"
          ? "error" as const
          : holding.valuation.status === "quote-unavailable"
            ? "muted" as const
            : "primary" as const,
      value: 1,
    })),
    visibleHoldings,
  };
}
