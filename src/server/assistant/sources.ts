import type { AssetSourceSummary } from "@/domain/asset-sources";
import type { AssetExchangeRate } from "@/domain/assets";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { isIsoInstant } from "@/shared/guards";
import { workbenchSource } from "../workbench-pages";

export function ratesThrough(rates: AssetExchangeRate[], day: string) {
  return rates.filter(rate => isIsoInstant(rate.observedAt) && shanghaiDay(rate.observedAt) <= day);
}

export function sourceForDay(source: AssetSourceSummary, day: string) {
  const { snapshot, ...rest } = workbenchSource(source);
  return { ...rest, snapshot: { ...snapshot, exchangeRates: ratesThrough(snapshot.exchangeRates, day) } };
}
