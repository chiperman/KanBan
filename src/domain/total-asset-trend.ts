import { projectSourceHistory } from "@/domain/source-history-projection";
import { decimalAdd, decimalCompare } from "@/domain/decimal";
import { isEvmWatchSourceKind } from "@/domain/asset-source-kinds";
import { manualDailySource, sourceSnapshot, shanghaiDay, withDailyConversions } from "@/domain/daily-asset-snapshots";
import { hasManualAssetRecord, indexManualRecords, type ManualAssetRecord } from "@/domain/manual-asset-records";
import { bookScopeChangeDays, isBookMemberOnDay, type BookMember } from "@/domain/source-investment-book";
import type { ReportingCurrency, ValuationSource } from "@/domain/valuation";
import type { AssetSourceSummary } from "@/domain/asset-sources";
import { compareObservationTimes, type DailyAssetTrendObservation, type ImportedAssetSourceHistoryObservation } from "@/domain/asset-history";

type TrendSource = Pick<AssetSourceSummary,
  "id" | "kind" | "label" | "hasManualRecord" | "manualAssetClass"
>;

/**
 * 总览按已知来源覆盖校验每种币种，不把部分账户的小计当作总资产。
 * 来源范围采用观测时保存的集合及已确认日期，不从当前连接状态或首次采集日推断。
 * 只在内存中恢复手工余额及历史折算，使用当日已存汇率，不写回历史观测或当日基准。
 */
export function scopeAssetObservations(input: {
  observations: DailyAssetTrendObservation[];
  sources: (TrendSource | ValuationSource)[];
  currentDay?: string;
  manualRecords: ManualAssetRecord[];
  members?: BookMember[];
}) {
  if (!input.observations.length) return [];
  const sourcesById = new Map(input.sources.map(source => [source.id, source]));
  const membersById = Map.groupBy(input.members ?? [], member => member.sourceId);
  // 无范围证据的旧记录保守要求已知来源；持久化会冻结该集合，后续接入不追溯扩张。
  const legacyScope = input.sources.filter(hasManualAssetRecord).map(source => source.id);
  const manualBySource = indexManualRecords(input.manualRecords);
  const datedMembers = (input.members ?? []).filter(member => member.confirmed &&
    (member.fromDay !== null || member.toDay !== null) && sourcesById.has(member.sourceId))
    .map(member => member.sourceId);
  return input.observations.map(observation => {
    const observed = new Set([...(observation.sourceScope ?? legacyScope), ...observation.sources.map(row => row.sourceId)]);
    const expected = new Set([
      ...observed,
      // 明确的日期更正也能指出旧观测漏了来源，不能把漏项当零。
      ...datedMembers,
      // 迁移的已确认成员可能没有起止日。停用只缩小组合范围，收益账本仍按原件估值。
      ...(observation.pausedManualSourceIds ?? []).filter(id =>
        membersById.get(id)?.some(row => row.confirmed && isBookMemberOnDay(row, observation.day))),
    ].filter(sourceId => {
      const member = membersById.get(sourceId);
      if (!member || member.some(row => !row.confirmed || isBookMemberOnDay(row, observation.day))) return true;
      if (!observed.has(sourceId)) return false;
      const last = member.findLast(row => row.toDay && row.toDay <= observation.day);
      return last ? !!last.categoryEnd : !!member[0].categoryStart;
    }));
    const byId = new Map(observation.sources
      .filter(row => expected.has(row.sourceId))
      .map(row => [row.sourceId, row]));
    for (const sourceId of expected) {
      let row = byId.get(sourceId);
      const known = sourcesById.get(sourceId);
      // 既有钱包当天的同一笔观测可能仍包含自动收录的代币。只按原快照重算，不回写历史。
      if (row && observation.day === input.currentDay && known && "snapshot" in known &&
          isEvmWatchSourceKind(known.kind) && row.capturedAt === known.snapshot.syncedAt &&
          shanghaiDay(row.capturedAt) === observation.day) {
        row = sourceSnapshot(known, observation.day, observation.exchangeRates ?? []);
      }
      const source = known ?? row;
      if (source?.kind === "manual") {
        const recordOn = manualBySource.get(sourceId);
        const record = recordOn?.(observation.day);
        if (!record) {
          byId.delete(sourceId);
          // 删除首笔后，旧观测仍可能列出该来源。已确认的账本范围和缺少依据的历史仍要求覆盖。
          if (known && !membersById.get(sourceId)?.some(member => member.confirmed) && (recordOn || known.hasManualRecord === false)) {
            expected.delete(sourceId);
          }
          continue;
        }
        row = manualDailySource(source, record, observation.exchangeRates, row);
      }
      if (row) byId.set(sourceId, withDailyConversions(row, observation));
    }
    return { observation, expected, byId };
  });
}

export type ScopedObservations = ReturnType<typeof scopeAssetObservations>;

export function projectTotalAssetTrendObservations(
  observations: ScopedObservations,
  importedHistory: ImportedAssetSourceHistoryObservation[] = [],
): DailyAssetTrendObservation[] {
  const officialByDay = new Map(importedHistory
    .filter(row => row.kind === "longbridge" && row.complete &&
      (row.status ?? "complete") === "complete")
    .map(row => [`${row.sourceId}:${row.day}`, row]));

  const portfolio = observations.map(entry => {
    const { pausedManualSourceIds } = entry.observation;
    if (!pausedManualSourceIds?.length) return entry;
    // 恢复后对观测日的显式补录会重新写入分项，删除补录则恢复原排除范围。
    const paused = new Set(pausedManualSourceIds);
    for (const row of entry.observation.sources) paused.delete(row.sourceId);
    return {
      ...entry,
      expected: new Set([...entry.expected].filter(id => !paused.has(id))),
      byId: new Map([...entry.byId].filter(([id]) => !paused.has(id))),
    };
  });
  const calibrated = projectSourceHistory(portfolio, importedHistory, "portfolio");
  return portfolio.map(({ observation, expected, byId }) => {
    const selected = calibrated.get(observation.day) ?? byId;
    const rows = [...selected.values()].map(row => {
      const official = officialByDay.get(`${row.sourceId}:${observation.day}`);
      // 官方历史的美元完整性独立于缺失的其他币种，必须与已校准分量匹配。
      if (row.kind === "longbridge" && official &&
          compareObservationTimes(row.capturedAt, official.capturedAt) === 0 && row.total.USD != null &&
          official.total.USD != null && decimalCompare(row.total.USD, official.total.USD) === 0) {
        return withDailyConversions({ ...row, complete: true, status: "complete" }, observation);
      }
      return row;
    });
    const covered = expected.size > 0 && selected.size === expected.size;
    const sum = (currency: "USD" | "CNY" | "HKD") => {
      if (!covered || rows.some(row => !row.complete || row.status === "incomplete" ||
          row.total[currency] == null)) return null;
      return decimalAdd(...rows.map(row => row.total[currency]!));
    };
    const total = { USD: sum("USD"), CNY: sum("CNY"), HKD: sum("HKD") };
    const complete = total.USD !== null && total.CNY !== null && total.HKD !== null;
    return {
      ...observation,
      sourceScope: [...expected],
      sources: rows,
      total,
      complete,
      status: rows.some(row => row.status === "expired")
        ? "expired"
        : complete ? "complete" : "incomplete",
    };
  });
}

/** 折算币种的有效性独立判断；其他币种缺失不撤销本币种的完整覆盖。 */
export function totalAssetTrendStatus(
  observation: Pick<DailyAssetTrendObservation, "total" | "status">,
  currency: "USD" | "CNY" | "HKD",
): "complete" | "incomplete" | "expired" {
  if (observation.status === "expired") return "expired";
  return observation.total[currency] == null ? "incomplete" : "complete";
}

/** 只给走势图提供沿用金额，比较端点仍取原始观测。 */
export function totalAssetTrendPoints(observations: DailyAssetTrendObservation[], members: BookMember[]) {
  const pending = new Set(members.filter(member => !member.confirmed).map(member => member.sourceId));
  const changes = bookScopeChangeDays(members);
  const latest = new Map<string, Partial<Record<ReportingCurrency, string>>>();
  const ordered = observations.toSorted((a, b) =>
    a.day.localeCompare(b.day) || compareObservationTimes(a.capturedAt, b.capturedAt));
  return ordered.map(({ day, status, total, sources, sourceScope }, index) => {
    const scope = new Set(sourceScope);
    for (const id of latest.keys()) if (!scope.has(id)) latest.delete(id);
    for (const row of sources) {
      if (!row.complete || (row.status ?? "complete") !== "complete" || pending.has(row.sourceId)) continue;
      const amounts = latest.get(row.sourceId) ?? {};
      for (const currency of ["USD", "CNY", "HKD"] as const) {
        const amount = row.total[currency];
        if (amount != null) amounts[currency] = amount;
      }
      latest.set(row.sourceId, amounts);
    }
    function sum(currency: ReportingCurrency) {
      const amounts: string[] = [];
      for (const id of scope) {
        const amount = latest.get(id)?.[currency];
        if (amount === undefined) return null;
        amounts.push(amount);
      }
      return amounts.length ? decimalAdd(...amounts) : null;
    }
    const until = changes.find(change => change > day);
    const next = ordered[index + 1];
    const carry = status === "complete" && latest.size === scope.size
      ? total : { USD: sum("USD"), CNY: sum("CNY"), HKD: sum("HKD") };
    return {
      day, status, total,
      ...(until && (!next || until < next.day) && { until }),
      ...((carry.USD !== total.USD || carry.CNY !== total.CNY || carry.HKD !== total.HKD) && { carry }),
    };
  });
}
