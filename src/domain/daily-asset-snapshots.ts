import { decimalAdd, decimalCompare } from "@/domain/decimal";
import type { AssetExchangeRate } from "@/domain/assets";
import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import { sourceInvestmentBookId } from "@/domain/source-investment-book";
import {
  longbridgeReportingExchangeRatesForSources,
  sumAvailableSourceTotals,
  valueSourceSnapshot,
  holdingMakesTotalIncomplete,
} from "@/domain/valuation";
import type { AssetSourceSummary } from "@/domain/asset-sources";
import type { AssetTrendClass, DailyAssetClassTotal, DailyAssetSnapshot, DailyAssetSourceSnapshot, DailyAssetTrendObservation } from "@/domain/asset-history";

const shanghaiDayFormatter = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const ASSET_TREND_CLASSES: readonly AssetTrendClass[] = [
  "securities",
  "crypto",
];

type SourceTrendClass = AssetTrendClass | "outside" | null;
// 历史观测保留原始类型文本，不冒充已校验的当前来源。
type SourceTrendIdentity = Pick<DailyAssetSourceSnapshot, "kind"> &
  Pick<AssetSourceSummary, "manualAssetClass" | "investmentBookId">;

export function shanghaiDay(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  const parts = shanghaiDayFormatter.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function sourceTrendClass(
  source: SourceTrendIdentity,
): SourceTrendClass {
  const bookId = sourceInvestmentBookId(source);
  if (bookId === "us-stocks" || bookId === "a-shares") return "securities";
  if (bookId === "crypto") return "crypto";
  if (source.kind !== "manual") return null;
  if (
    source.manualAssetClass === "securities" ||
    source.manualAssetClass === "crypto"
  ) {
    return source.manualAssetClass;
  }
  return source.manualAssetClass === "cash" || source.manualAssetClass === "other"
    ? "outside"
    : null;
}

export function sourceTrendClassTotals(
  source: SourceTrendIdentity,
  observation: Pick<
    DailyAssetSourceSnapshot,
    "complete" | "status" | "total"
  >,
): Record<AssetTrendClass, DailyAssetClassTotal> {
  const trendClass = sourceTrendClass(source);
  const status = observation.status ?? (
    observation.complete ? "complete" : "incomplete"
  );
  const zero = (): DailyAssetClassTotal => ({
    complete: true,
    status: "complete",
    total: { USD: "0", CNY: "0", HKD: "0" },
  });
  const unavailable = (): DailyAssetClassTotal => ({
    complete: false,
    status: "incomplete",
    total: { USD: null, CNY: null, HKD: null },
  });
  return Object.fromEntries(
    ASSET_TREND_CLASSES.map((assetClass) => [
      assetClass,
      trendClass === null
        ? unavailable()
        : trendClass === assetClass
          ? {
              complete: observation.complete,
              status,
              total: {
                USD: observation.total.USD,
                CNY: observation.total.CNY,
                HKD: observation.total.HKD ?? null,
              },
            }
          : zero(),
    ]),
  ) as Record<AssetTrendClass, DailyAssetClassTotal>;
}

function sourceSnapshot(
  source: AssetSourceSummary,
  day: string,
  reportingRates: AssetExchangeRate[],
  successfulSourceIds?: ReadonlySet<string>,
): DailyAssetSourceSnapshot {
  const observed = source.kind === "manual" || (
    shanghaiDay(source.snapshot.syncedAt) === day &&
    (successfulSourceIds === undefined || successfulSourceIds.has(source.id))
  );
  const valuation = observed ? valueSourceSnapshot(source, reportingRates) : null;
  const onlyUnknown = valuation && decimalCompare(source.snapshot.total.amount, "0") === 0 &&
    valuation.holdings.length > 0 && valuation.holdings.every(holdingMakesTotalIncomplete);
  const total = valuation && !onlyUnknown ? valuation.total : { USD: null, CNY: null, HKD: null };
  const complete = total.USD !== null && !valuation?.hasValueGap;
  // 历史观测的有效性不随后续同步失败而撤销；实时同步状态另行展示。
  const snapshot = {
    sourceId: source.id,
    label: source.label,
    kind: source.kind,
    capturedAt: source.snapshot.syncedAt,
    complete,
    status: complete ? "complete" as const : "incomplete" as const,
    total,
  };
  return {
    ...snapshot,
    assetClassTotals: sourceTrendClassTotals(source, snapshot),
  };
}

function dailyTotals(sources: DailyAssetSourceSnapshot[]) {
  const total = sumAvailableSourceTotals(sources);
  const complete = sources.length > 0 && sources.every(source => source.complete) &&
    total.USD !== null && total.HKD !== null;
  const status = sources.some(source => source.status === "expired")
    ? "expired" : complete ? "complete" : "incomplete";
  return { complete, status, total } as const;
}

export function buildDailyAssetSnapshot(
  sources: AssetSourceSummary[],
  capturedAt: string,
  successfulSourceIds?: ReadonlySet<string>,
): DailyAssetSnapshot {
  const day = shanghaiDay(capturedAt);
  const recordedSources = sources.filter((source) =>
    source.lifecycle !== "disconnected" && hasManualAssetRecord(source),
  );
  const exchangeRates = recordedSources.flatMap(
    (source) => source.snapshot.exchangeRates,
  );
  const reportingRates = longbridgeReportingExchangeRatesForSources(recordedSources);
  const sourceSnapshots = recordedSources.map((source) =>
    sourceSnapshot(source, day, reportingRates, successfulSourceIds),
  );
  return {
    day,
    capturedAt,
    exchangeRates,
    sourceScope: recordedSources.map(source => source.id),
    ...dailyTotals(sourceSnapshots),
    sources: sourceSnapshots,
  };
}

export function assetClassTrendObservation(
  observation: DailyAssetTrendObservation,
  assetClass: AssetTrendClass,
): DailyAssetClassTotal | null {
  if (observation.sources.length === 0) return null;
  const classTotals = observation.sources.map(
    (source) => source.assetClassTotals?.[assetClass],
  );
  if (classTotals.some((total) => total === undefined)) return null;
  const totals = classTotals as DailyAssetClassTotal[];
  const sum = (currency: "USD" | "CNY" | "HKD") => {
    if (totals.some((total) => total.total[currency] === null)) return null;
    return decimalAdd(...totals.map((total) => total.total[currency]!));
  };
  const complete = totals.every((total) => total.complete);
  return {
    complete,
    status: totals.some((total) => total.status === "expired")
      ? "expired"
      : complete
        ? "complete"
        : "incomplete",
    total: {
      USD: sum("USD"),
      CNY: sum("CNY"),
      HKD: sum("HKD"),
    },
  };
}

export function mergeDailyTrendObservation(
  previous: DailyAssetTrendObservation | undefined,
  next: DailyAssetTrendObservation,
): DailyAssetTrendObservation {
  if (!previous || previous.day !== next.day) return next;
  const previousBySourceId = new Map(
    previous.sources.map((source) => [source.sourceId, source]),
  );
  // 新观测声明当前参与的来源集合；仅沿用同日有效的来源值。
  const sources = next.sources.map((source) => {
    const previousSource = previousBySourceId.get(source.sourceId);
    const previousUsable = previousSource?.complete &&
      (previousSource.status ?? "complete") === "complete" &&
      (previousSource.kind === "manual" || shanghaiDay(previousSource.capturedAt) === next.day);
    return previousUsable && (!source.complete || source.capturedAt < previousSource.capturedAt)
      ? previousSource : source;
  });
  const capturedAt = sources.reduce(
    (latest, source) =>
      source.capturedAt > latest ? source.capturedAt : latest,
    "",
  ) || next.capturedAt;
  return {
    ...next,
    capturedAt,
    sources,
    ...dailyTotals(sources),
  };
}
