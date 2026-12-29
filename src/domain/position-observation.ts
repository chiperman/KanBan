import type { AssetSnapshot } from "./assets";

export function positionDetails(snapshot: AssetSnapshot) {
  return snapshot.holdings
    .filter((row) => row.assetClass !== "cash")
    .map((row) => ({
      symbol: row.symbol,
      quantity: row.quantity,
      currency: row.currentPrice?.currency ?? row.currency,
      price: row.currentPrice?.amount ?? null,
      value: row.marketValue,
    }));
}

export type PositionDetail = ReturnType<typeof positionDetails>[number];
