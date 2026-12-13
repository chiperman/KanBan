import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { sourceTrendObservationStatus } from "@/domain/daily-trend-observations";
import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import type { BookMember } from "@/domain/source-investment-book";
import { longbridgeReferenceRates, sourceValuationInputs } from "@/domain/valuation";
import type { AssetSourceSummary, DailyAssetTrendObservation } from "@/server/ports";
import { sourceSyncStatus, sourceSyncFailureReason } from "@/ui/asset-source-status";

export type DataHealthSource = Omit<AssetSourceSummary, "credentialReference">;

type DiagnosticReason = {
  label: string;
  tone: "error" | "warning" | "muted";
  recovery?: boolean;
};

function valuationReasons(source: DataHealthSource, rates: DataHealthSource["snapshot"]["exchangeRates"]): DiagnosticReason[] {
  if (!hasManualAssetRecord(source)) return [{ label: "尚未添加首条手工记录", tone: "muted" }];

  const { holdings, amountIn, hasValueGap } = sourceValuationInputs(source, rates);
  const coverage = source.snapshot.coverage;
  if (!coverage?.totalIsAuthoritative) {
    const reasons = new Set(holdings.flatMap(({ valuation }) =>
      valuation.status === "unvalued" ? [valuation.reason] : []
    ));
    if (reasons.size) return Array.from(reasons, label => ({ label, tone: "error" }));
  }

  const incomplete = hasValueGap || amountIn("USD") === null;
  const expired = source.sync.status === "expired";
  const partial = coverage?.status === "partial";
  const unknown = coverage?.status === "unknown";
  if (!incomplete && !expired && (coverage?.totalIsAuthoritative || (!partial && !unknown))) return [];

  const tone = incomplete && !unknown ? "error" : "warning";
  const reason = !incomplete && expired ? "最后成功数据已过期"
    : partial ? "来源覆盖不完整"
      : unknown ? "尚未确认来源总额覆盖"
        : "缺少可靠估值或折算依据";
  const details = coverage?.products.flatMap(({ message }) => message ? [message] : []) ?? [];
  return Array.from(new Set([reason, ...details]), label => ({ label, tone }));
}

export function diagnoseSources(sources: DataHealthSource[]) {
  const rates = longbridgeReferenceRates(sources);
  return sources.flatMap(source => {
    const reasons = valuationReasons(source, rates);
    if (source.sync.error !== null) {
      const sync = sourceSyncStatus(source);
      if (sync) reasons.unshift({
        label: `同步失败：${sourceSyncFailureReason(source.sync)}`,
        tone: sync.tone,
        recovery: true,
      });
    }
    return reasons.length ? [{ name: assetSourceDisplayName(source), reasons, source }] : [];
  });
}

export type HistoryState = "complete" | "expired" | "incomplete" | "incomplete-expired" | "gap";

function observationState(observation: Pick<DailyAssetTrendObservation, "status" | "complete">): HistoryState {
  const status = sourceTrendObservationStatus(observation);
  if (observation.complete) return status;
  return status === "expired" ? "incomplete-expired" : "incomplete";
}

export function buildHistoryCoverage(history: DailyAssetTrendObservation[], sources: { id: string }[], members: BookMember[]) {
  const portfolio = new Map<string, HistoryState>();
  const bySource = new Map(sources.map(({ id }) => [id, new Map<string, HistoryState>()]));
  const periods = new Map(members.filter(member => member.confirmed && (member.fromDay || member.toDay))
    .map(member => [member.sourceId, member]));
  let firstDay: string | undefined;
  for (const observation of new Map(history.map(item => [item.day, item])).values()) {
    const { day } = observation;
    if (!firstDay || day < firstDay) firstDay = day;
    for (const source of observation.sources) {
      const days = bySource.get(source.sourceId);
      if (days && !days.has(day)) days.set(day, observationState(source));
    }
    for (const id of observation.sourceScope ?? []) {
      const days = bySource.get(id);
      if (days && !days.has(day)) days.set(day, "gap");
    }
    portfolio.set(day, observationState(observation));
  }
  return { portfolio, bySource, periods, firstDay };
}

export type HistoryCoverage = ReturnType<typeof buildHistoryCoverage>;
