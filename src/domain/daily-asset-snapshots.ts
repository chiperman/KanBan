import { portfolioSourceTotal } from "@/domain/evm-token-preferences";
import { decimalCompare } from "@/domain/decimal";
import type { AssetExchangeRate } from "@/domain/assets";
import { hasManualAssetRecord, type ManualAssetRecord } from "@/domain/manual-asset-records";
import { sourceInvestmentBookId } from "@/domain/source-investment-book";
import {
  type ValuationSource,
  historicalRecordTotals,
  latestReportingRates,
  longbridgeReferenceRates,
  matchingRecordTotals,
  sourceReportingConversionRates,
  sumAvailableSourceTotals,
  valueSourceSnapshot,
  holdingMakesTotalIncomplete,
} from "@/domain/valuation";
import { isManualAssetSourcePaused, type AssetSourceSummary } from "@/domain/asset-sources";
import { compareObservationTimes, type AssetTrendClass, type DailyAssetClassTotal, type DailyAssetSnapshot, type DailyAssetSourceSnapshot, type DailyAssetTrendObservation } from "@/domain/asset-history";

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

export function hasCurrentAssetBalance(
  source: Pick<AssetSourceSummary, "kind" | "snapshot" | "sync" | "hasManualRecord"> & { lifecycle?: string },
  day: string,
) {
  const { sync, snapshot } = source;
  if (source.lifecycle === "disconnected" || sync.status !== "current" || sync.error != null) return false;
  if (source.kind === "manual") return hasManualAssetRecord(source);
  const onDay = (time: string) => Number.isFinite(Date.parse(time)) && shanghaiDay(time) === day;
  return onDay(snapshot.syncedAt) &&
    (sync.recentAttempts === undefined || sync.recentAttempts.some(attempt =>
      attempt.mode === "all" && attempt.outcome === "success" && onDay(attempt.attemptedAt)));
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

export function manualDailySource(
  source: SourceTrendIdentity & { label: string },
  record: ManualAssetRecord,
  exchangeRates?: AssetExchangeRate[],
  previous?: DailyAssetSourceSnapshot,
): DailyAssetSourceSnapshot {
  const total = historicalRecordTotals(record, exchangeRates, previous?.total);
  if (previous?.kind === "manual" && previous.capturedAt === record.recordedAt &&
      previous.complete && previous.status === "complete" && previous.total.USD === total.USD &&
      previous.total.CNY === total.CNY && previous.total.HKD === total.HKD) return previous;

  const observation: DailyAssetSourceSnapshot = {
    sourceId: record.sourceId,
    kind: "manual",
    label: previous?.label ?? source.label,
    capturedAt: record.recordedAt,
    complete: true,
    status: "complete",
    total,
  };
  observation.assetClassTotals = sourceTrendClassTotals(source, observation);
  return observation;
}

export function hasDailyAmount(total: DailyAssetClassTotal["total"]) {
  return total.USD != null || total.CNY != null || total.HKD != null;
}

export function hasAllDailyAmounts(total: DailyAssetClassTotal["total"]) {
  return total.USD != null && total.CNY != null && total.HKD != null;
}

export function sourceSnapshot(
  source: ValuationSource,
  day: string,
  reportingRates: AssetExchangeRate[],
  successfulSourceIds?: ReadonlySet<string>,
): DailyAssetSourceSnapshot {
  const observed = source.kind === "manual" || (
    shanghaiDay(source.snapshot.syncedAt) === day &&
    (successfulSourceIds === undefined || successfulSourceIds.has(source.id))
  );
  const valuation = observed ? valueSourceSnapshot(source, reportingRates) : null;
  const onlyUnknown = valuation && decimalCompare(portfolioSourceTotal(source, valuation.holdings).amount, "0") === 0 &&
    (valuation.holdings.length > 0 || (source.kind.startsWith("evm-watch-") && valuation.hasValueGap)) &&
    valuation.holdings.every(holdingMakesTotalIncomplete);
  const total = valuation && !onlyUnknown ? valuation.total : { USD: null, CNY: null, HKD: null };
  const complete = !valuation?.hasValueGap && hasDailyAmount(total);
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

export function withDailyConversions(
  source: DailyAssetSourceSnapshot,
  observation: Pick<DailyAssetTrendObservation, "day" | "exchangeRates">,
): DailyAssetSourceSnapshot {
  const { exchangeRates, day } = observation;
  if (!exchangeRates?.length || hasAllDailyAmounts(source.total)) return source;
  const manual = source.kind === "manual";
  if (!manual && (!source.complete ||
      !Number.isFinite(Date.parse(source.capturedAt)) || shanghaiDay(source.capturedAt) !== day)) return source;
  function convert<T extends DailyAssetClassTotal>(row: T): T {
    const { USD, CNY, HKD } = row.total;
    if (row.status === "expired" || hasAllDailyAmounts(row.total)) return row;
    if (!manual && (!row.complete || row.status === "incomplete")) return row;
    const currency = USD != null ? "USD" : CNY != null ? "CNY" : "HKD";
    const amount = row.total[currency];
    if (amount == null) return row;
    const total = historicalRecordTotals({ currency, amount }, exchangeRates, row.total);
    if (total.USD === USD && total.CNY === CNY && total.HKD === (HKD ?? null)) return row;
    return { ...row, complete: true, status: "complete", total };
  }
  const converted = convert(source);
  const classes = source.assetClassTotals;
  if (converted === source || !classes) return converted;
  return { ...converted, assetClassTotals: { securities: convert(classes.securities), crypto: convert(classes.crypto) } };
}

export function dailyTotals(sources: DailyAssetSourceSnapshot[], total = sumAvailableSourceTotals(sources)) {
  const complete = sources.length > 0 && hasAllDailyAmounts(total) &&
    sources.every(source => source.complete && source.status !== "incomplete" && hasAllDailyAmounts(source.total));
  const status = sources.some(source => source.status === "expired")
    ? "expired" : complete ? "complete" : "incomplete";
  return { complete, status, total } as const;
}

export function buildDailyAssetSnapshot(
  sources: AssetSourceSummary[],
  capturedAt: string,
  successfulSourceIds?: ReadonlySet<string>,
): DailyAssetTrendObservation {
  const day = shanghaiDay(capturedAt);
  const pausedManualSourceIds = sources.filter(isManualAssetSourcePaused).map(source => source.id);
  const recordedSources = sources.filter((source) =>
    source.lifecycle !== "disconnected" && hasManualAssetRecord(source),
  );
  const exchangeRates = recordedSources.flatMap(
    source => source.kind === "longbridge" ? source.snapshot.exchangeRates : sourceReportingConversionRates(source, []),
  );
  const reportingRates = longbridgeReferenceRates(recordedSources);
  const sourceSnapshots = recordedSources.map((source) =>
    sourceSnapshot(source, day, reportingRates, successfulSourceIds),
  );
  return {
    day,
    capturedAt,
    exchangeRates,
    sourceScope: recordedSources.map(source => source.id),
    ...(pausedManualSourceIds.length > 0 && { pausedManualSourceIds }),
    ...dailyTotals(sourceSnapshots),
    sources: sourceSnapshots,
  };
}

export function mergeDailyTrendObservation(
  previous: DailyAssetTrendObservation | undefined,
  next: DailyAssetTrendObservation,
  recordedManualSourceId?: string,
): DailyAssetTrendObservation {
  if (!previous || previous.day !== next.day) return next;
  const paused = new Set(next.pausedManualSourceIds);
  const excluded = new Set(paused);
  if (recordedManualSourceId !== undefined) {
    const present = new Set(previous.sources.map(row => row.sourceId));
    for (const id of previous.pausedManualSourceIds ?? []) {
      paused.add(id);
      if (id !== recordedManualSourceId && !present.has(id)) excluded.add(id);
    }
  }
  const rates = next.exchangeRates ?? [];
  const retained = previous.exchangeRates?.length
    ? latestReportingRates([...rates, ...previous.exchangeRates]).filter(rate => !rates.includes(rate))
    : [];
  const observation = {
    ...next,
    ...(retained.length > 0 && { exchangeRates: [...rates, ...retained] }),
    ...(paused.size > 0 && {
      pausedManualSourceIds: [...paused],
      ...(next.sourceScope && { sourceScope: next.sourceScope.filter(id => !excluded.has(id)) }),
    }),
  };
  const previousBySourceId = new Map(
    previous.sources.map((source) => [source.sourceId, source]),
  );
  // 新观测声明当前参与的来源集合；仅沿用同日有效的来源值。
  function select(source: DailyAssetSourceSnapshot) {
    const previousSource = previousBySourceId.get(source.sourceId);
    if (!previousSource) return source;
    const timeOrder = compareObservationTimes(source.capturedAt, previousSource.capturedAt);
    if (source.kind === "manual") {
      if (timeOrder < 0 || !hasDailyAmount(source.total)) return previousSource;
      if (timeOrder !== 0 || hasAllDailyAmounts(source.total)) return source;
      // 同一笔余额先补齐新取得的汇率，再核对已有读数，避免新币种覆盖另一币种的折算。
      const prior = withDailyConversions(previousSource, observation);
      let addsCurrency = false;
      for (const currency of ["USD", "CNY", "HKD"] as const) {
        const amount = source.total[currency];
        if (amount == null) addsCurrency ||= prior.total[currency] != null;
        else if (!matchingRecordTotals({ currency, amount }, prior.total)) return source;
      }
      return addsCurrency ? prior : source;
    }
    const previousUsable = previousSource.complete &&
      (previousSource.status ?? "complete") === "complete" &&
      shanghaiDay(previousSource.capturedAt) === next.day;
    return previousUsable && (!source.complete || timeOrder < 0) ? previousSource : source;
  }
  const sources = next.sources.filter(source => !excluded.has(source.sourceId))
    .map(source => withDailyConversions(select(source), observation));
  const capturedAt = sources.reduce(
    (latest, source) =>
      !latest || compareObservationTimes(source.capturedAt, latest) > 0 ? source.capturedAt : latest,
    "",
  ) || next.capturedAt;
  return {
    ...observation,
    capturedAt,
    sources,
    ...dailyTotals(sources),
  };
}
