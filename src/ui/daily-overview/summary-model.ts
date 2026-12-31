import type { DailyAssetBaseline } from "@/domain/asset-history";
import { assetSourceDisplayName, type AssetSourceDisplayIdentity } from "@/domain/asset-source-display-name";
import { offsetDay } from "@/domain/calendar-day";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { changeBreakdown, pendingSettlementSuffix, type Snapshot, type SnapshotHistory } from "@/domain/portfolio-snapshots";
import type { ReportingCurrency } from "@/domain/valuation";
import { formatShanghaiDateTime } from "../shanghai-date-time";

export type SummaryInput = {
  currentDay: string;
  currency: ReportingCurrency;
  snapshots: Snapshot[];
  history: SnapshotHistory;
  opening?: Pick<DailyAssetBaseline, "capturedAt" | "total">;
  sources: (AssetSourceDisplayIdentity & { id: string })[];
};

export type Sample = { time: number; amount: string };

export function latestReading({ history, currency, currentDay }: SummaryInput) {
  const row = history.rows.findLast(row => row.day <= currentDay && row.total[currency] != null);
  if (!row) return;
  const scope = JSON.stringify([row.day, currency, row.sources.map(s => s.key).sort()]);
  const time = Date.parse(row.capturedAt);
  const sample = !row.calibrated && row.day === currentDay && Number.isFinite(time) && shanghaiDay(new Date(time)) === row.day
    ? { time, amount: row.total[currency]! } : null;
  return { scope, sample };
}

export function dailySummary(input: SummaryInput, observed: Sample[]) {
  const { snapshots, currentDay, currency, opening, sources } = input;
  const end = snapshots.findLast(row => row.day <= currentDay);
  if (!end) return null;
  const prior = snapshots.findLast(row => row.day < end.day);
  const result = prior && changeBreakdown(prior, end);
  const previousDay = offsetDay(end.day, -1);
  const comparison = prior && result ? prior.day === previousDay && end.day === currentDay ? "较昨日" : "较 " + prior.day : null;
  const reason = !prior ? "暂无可比快照" : !result ? "账户范围变化，暂不可比" : null;
  const changes = new Map(result?.rows.map(row => [row.key, row]));
  const labels = new Map(sources.map(source => [source.id, assetSourceDisplayName(source)]));
  const rows = end.groups.map(group => ({
    label: labels.has(group.key)
      ? labels.get(group.key)! + (group.label.endsWith(pendingSettlementSuffix) ? pendingSettlementSuffix : "")
      : group.label,
    amount: group.amount,
    change: changes.get(group.key),
  }));
  const last = latestReading(input)?.sample;
  const samples = new Map<number, string>();
  if (last) {
    if (opening && end.day === currentDay && opening.total[currency] != null) {
      const time = Date.parse(opening.capturedAt);
      if (Number.isFinite(time) && time < last.time && shanghaiDay(new Date(time)) === end.day) samples.set(time, opening.total[currency]!);
    }
    for (const point of observed) {
      if (point.time < last.time && shanghaiDay(new Date(point.time)) === end.day) samples.set(point.time, point.amount);
    }
    samples.set(last.time, end.amount);
  }
  const intraday = samples.size > 1;
  const points: Sample[] = Array.from(samples, ([time, amount]) => ({ time, amount })).sort((a, b) => a.time - b.time);
  let trendLabel = "日内走势";
  if (!intraday) {
    points.length = 0;
    const firstDay = offsetDay(end.day, -6);
    const keys = new Set(end.groups.map(row => row.key));
    for (const row of snapshots.filter(row => row.day >= firstDay && row.day <= end.day).reverse()) {
      if (row.groups.length !== keys.size || row.groups.some(group => !keys.has(group.key))) break;
      points.unshift({ time: Date.parse(row.day), amount: row.amount });
    }
    const date = (point: Sample) => new Date(point.time).toISOString().slice(5, 10).replace("-", "/");
    trendLabel = points.length > 1 ? date(points[0]) + " – " + date(points.at(-1)!) : "仅有一个可比时点";
  }
  return {
    day: end.day, currency, rows, amount: end.amount, comparison, reason,
    change: result && prior ? { delta: result.change, prior: prior.amount } : null,
    time: last ? formatShanghaiDateTime(new Date(last.time)).slice(11) : null,
    points, trendLabel,
  };
}

export type Summary = NonNullable<ReturnType<typeof dailySummary>>;
