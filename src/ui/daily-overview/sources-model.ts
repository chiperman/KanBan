import type { WorkbenchSource } from "@/domain/asset-sources";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { decimalSubtract } from "@/domain/decimal";
import { longbridgeReferenceRates } from "@/domain/investment-performance";
import {
  compareNullableDecimalDescending,
  longbridgeReportingExchangeRatesForSources,
  sourceValuationInputs,
  sourceReportingConversionRates,
  type ReportingCurrency,
} from "@/domain/valuation";
import type {
  DailyAssetSourceSnapshot,
  DailyAssetTrendObservation,
} from "@/server/ports";
import { sourceSyncStatus } from "@/ui/asset-source-status";

export type OverviewSource = WorkbenchSource;

type SourceComparison =
  | { state: "changed"; change: string; previousAmount: string }
  | { state: "scope-change" }
  | { state: "unavailable" };

function sourceHealth(source: OverviewSource): {
  label: string;
  tone: "error" | "success" | "warning" | "muted";
} {
  if (source.lifecycle === "disconnected") {
    return { label: "已断开，保留最后快照", tone: "muted" };
  }
  const sync = sourceSyncStatus(source);
  if (sync !== null) return sync;
  if (source.snapshot.coverage?.totalIsAuthoritative === true) {
    if (source.snapshot.coverage.status === "partial") {
      return { label: "来源总额已确认，明细范围有限", tone: "success" };
    }
    if (source.snapshot.coverage.status === "unknown") {
      return { label: "来源总额已确认，明细范围待确认", tone: "success" };
    }
  }
  if (source.snapshot.coverage?.status === "unknown") {
    return { label: "来源总额待确认", tone: "warning" };
  }
  if (source.snapshot.coverage?.status === "partial") {
    return { label: "来源总额覆盖不完整", tone: "warning" };
  }
  if (
    source.snapshot.coverage?.products.some(
      (product) => product.capability === "aggregate-only" && product.freshness === "current",
    )
  ) {
    return { label: "来源账户/平台总额，部分仅汇总", tone: "success" };
  }
  return { label: "来源总额已确认", tone: "success" };
}

function sourceComparison(
  currentAmount: string | null,
  currentComparable: boolean,
  priorObservation: DailyAssetTrendObservation | null,
  priorSource: DailyAssetSourceSnapshot | undefined,
  currency: ReportingCurrency,
): SourceComparison {
  if (!currentComparable || currentAmount === null || priorObservation === null) {
    return { state: "unavailable" };
  }
  if (priorSource === undefined) {
    return { state: "scope-change" };
  }
  const previousAmount = priorSource.total[currency] ?? null;
  const previousComplete =
    priorSource.complete && (priorSource.status === undefined || priorSource.status === "complete");
  if (!previousComplete || previousAmount === null) {
    return { state: "unavailable" };
  }
  return {
    state: "changed",
    change: decimalSubtract(currentAmount, previousAmount),
    previousAmount,
  };
}

export function buildOverviewSources({
  currency,
  longbridgeRates,
  priorObservation,
  recordedSources,
}: {
  currency: ReportingCurrency;
  longbridgeRates: ReturnType<typeof longbridgeReferenceRates>;
  priorObservation: DailyAssetTrendObservation | null;
  recordedSources: OverviewSource[];
}) {
  const priorSourcesById = new Map(
    priorObservation?.sources.map((source) => [source.sourceId, source]),
  );
  const reportingRates = longbridgeReportingExchangeRatesForSources(recordedSources);
  const sourceSummaries = recordedSources
    .map((source) => {
      const health = sourceHealth(source);
      const { amountIn, hasValueGap } = sourceValuationInputs(source, reportingRates);
      const sourceAmount = amountIn(currency, sourceReportingConversionRates(source, longbridgeRates));
      const usdIncomplete = hasValueGap || amountIn("USD") === null;
      const currentComparable =
        source.lifecycle !== "disconnected" &&
        sourceSyncStatus(source) === null &&
        (currency === "USD" ? !usdIncomplete : !hasValueGap && amountIn(currency) !== null);
      return {
        source,
        amount: sourceAmount,
        usdIncomplete,
        health,
        comparison: sourceComparison(
          sourceAmount,
          currentComparable,
          priorObservation,
          priorSourcesById.get(source.id),
          currency,
        ),
      };
    })
    .sort((left, right) => compareNullableDecimalDescending(left.amount, right.amount));
  const issues = sourceSummaries.flatMap(({ amount: sourceAmount, health, source, usdIncomplete }) => {
    const hasIssue = health.tone !== "success" || sourceAmount === null || usdIncomplete;
    if (!hasIssue) return [];
    return [
      {
        id: source.id,
        syncOnly: source.sync.error !== null && sourceAmount !== null && !usdIncomplete,
        amount: sourceAmount,
        label: assetSourceDisplayName(source),
        status:
          sourceAmount === null
            ? `无法折算为 ${currency}`
            : usdIncomplete && health.tone === "success"
              ? "估值不完整"
              : health.label,
        tone: source.sync.error !== null ? "error" : health.tone,
      },
    ];
  });
  return { sourceSummaries, issues };
}
