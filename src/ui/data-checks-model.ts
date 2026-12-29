import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { sourceTrendObservationStatus } from "@/domain/daily-trend-observations";
import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import type { BookMember } from "@/domain/source-investment-book";
import { longbridgeReferenceRates, sourceValuationInputs } from "@/domain/valuation";
import type { AssetSourceSummary, DailyAssetTrendObservation } from "@/server/ports";
import { sourceSyncFailureReason, sourceSyncTone } from "@/ui/asset-source-status";

export type DataHealthSource = Omit<AssetSourceSummary, "credentialReference"> & { credentialAvailable: boolean };

type DiagnosticReason = {
  label: string;
  tone: "error" | "warning" | "muted";
  recovery?: boolean;
  priceSetup?: boolean;
};

function valuationReasons(source: DataHealthSource, rates: DataHealthSource["snapshot"]["exchangeRates"]): DiagnosticReason[] {
  if (!hasManualAssetRecord(source)) return [{ label: "尚未添加首条手工记录", tone: "muted" }];

  const { holdings, amountIn, hasValueGap } = sourceValuationInputs(source, rates);
  const coverage = source.snapshot.coverage;
  if (!coverage?.totalIsAuthoritative) {
    const reasons = new Map<string, DiagnosticReason>();
    for (const { valuation } of holdings) {
      if (valuation.status !== "unvalued") continue;
      const priceSetup = valuation.missingPriceService === "coinGecko";
      reasons.set(valuation.reason, {
        label: priceSetup ? "上次同步时未配置 CoinGecko 行情" : valuation.reason,
        tone: priceSetup ? "warning" : "error",
        priceSetup,
      });
    }
    if (reasons.size) return [...reasons.values()];
  }

  const incomplete = hasValueGap || amountIn("USD") === null;
  const partial = coverage?.status === "partial";
  const unknown = coverage?.status === "unknown";
  if (!incomplete && (coverage?.totalIsAuthoritative || (!partial && !unknown))) return [];

  const tone = incomplete && !unknown ? "error" : "warning";
  const reason = partial ? "账户覆盖不完整"
    : unknown ? "尚未确认账户总额覆盖"
      : "缺少可靠估值或折算依据";
  const details = coverage?.products.flatMap(({ message }) => message ? [message] : []) ?? [];
  return Array.from(new Set([reason, ...details]), label => ({ label, tone }));
}

export function diagnoseSources(sources: DataHealthSource[]) {
  const rates = longbridgeReferenceRates(sources);
  return sources.flatMap(source => {
    const name = assetSourceDisplayName(source);
    if (source.lifecycle === "disconnected") {
      const reasons: DiagnosticReason[] = [{ label: "已断开", tone: "muted" }];
      return [{ name, reasons, source }];
    }
    const reasons = valuationReasons(source, rates);
    const tone = sourceSyncTone(source);
    if (tone === "error") reasons.unshift({ label: `同步失败：${sourceSyncFailureReason(source)}`, tone, recovery: true });
    if (tone === "warning") reasons.unshift({ label: "最后成功数据已过期", tone });
    return reasons.length ? [{ name, reasons, source }] : [];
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
