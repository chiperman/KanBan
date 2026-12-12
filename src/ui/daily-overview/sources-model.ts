import type { WorkbenchSource } from "@/domain/asset-sources";
import { hasCurrentAssetBalance } from "@/domain/daily-asset-snapshots";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { decimalSubtract } from "@/domain/decimal";
import {
  compareNullableDecimalDescending,
  longbridgeReferenceRates,
  sourceValuationInputs,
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
  | { state: "unavailable"; previousAmount?: string };

function sourceHealth(source: OverviewSource, current: boolean): {
  label: string;
  tone: "error" | "success" | "warning" | "muted";
} {
  if (source.lifecycle === "disconnected") {
    return { label: "已断开，保留最后快照", tone: "muted" };
  }
  const sync = sourceSyncStatus(source);
  if (sync !== null) return sync;
  if (!current) return { label: "沿用上次余额", tone: "warning" };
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
  if (priorObservation === null) {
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
  if (!currentComparable || currentAmount === null) {
    return { state: "unavailable", previousAmount };
  }
  return {
    state: "changed",
    change: decimalSubtract(currentAmount, previousAmount),
    previousAmount,
  };
}

export function buildOverviewSources({
  currentDay,
  currency,
  longbridgeRates,
  priorObservation,
  recordedSources,
}: {
  currentDay: string;
  currency: ReportingCurrency;
  longbridgeRates: ReturnType<typeof longbridgeReferenceRates>;
  priorObservation: DailyAssetTrendObservation | null;
  recordedSources: OverviewSource[];
}) {
  const priorSourcesById = new Map(
    priorObservation?.sources.map((source) => [source.sourceId, source]),
  );
  const sourceSummaries = recordedSources
    .map((source) => {
      const current = hasCurrentAssetBalance(source, currentDay);
      const health = sourceHealth(source, current);
      const { amountIn, hasValueGap } = sourceValuationInputs(source, longbridgeRates);
      const sourceAmount = amountIn(currency);
      const incomplete = hasValueGap || sourceAmount === null;
      return {
        source,
        amount: sourceAmount,
        incomplete,
        health,
        comparison: sourceComparison(
          sourceAmount,
          current && !incomplete,
          priorObservation,
          priorSourcesById.get(source.id),
          currency,
        ),
      };
    })
    .sort((left, right) => compareNullableDecimalDescending(left.amount, right.amount));
  const issues = sourceSummaries.flatMap(({ amount: sourceAmount, health, source, incomplete }) => {
    const hasIssue = health.tone !== "success" || incomplete;
    if (!hasIssue) return [];
    return [
      {
        id: source.id,
        syncOnly: source.sync.error !== null && !incomplete,
        amount: sourceAmount,
        label: assetSourceDisplayName(source),
        status:
          sourceAmount === null
            ? `无法折算为 ${currency}`
            : incomplete && health.tone === "success"
              ? "估值不完整"
              : health.label,
        tone: source.sync.error !== null ? "error" : health.tone,
      },
    ];
  });
  return { sourceSummaries, issues };
}
