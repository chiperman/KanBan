import { includedInPortfolio } from "@/domain/account-portfolio";
import { hasCurrentAssetBalance } from "@/domain/daily-asset-snapshots";
import { decimalAdd, decimalCompare, decimalDivide, decimalMultiply, decimalToFixed } from "@/domain/decimal";
import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import { buildTotalValuation } from "@/domain/valuation";
import { groupPositions, positionsFor } from "@/ui/holdings/model";
import type { SqliteDashboardReadModel } from "../persistence/sqlite-read-model";
import { portfolioSourceAt } from "../portfolio-inputs";
import { AssistantQueryError, type Selection } from "./context";

export function currentAssets(
  read: SqliteDashboardReadModel, kind: "overview" | "holdings" | "scenario",
  { scope, start, end, currency, trial }: Selection, { currentDay: today, now }: { currentDay: string; now: Date },
) {
  if (scope.kind === "book") throw new AssistantQueryError("账本范围只支持查询收益，请明确选择账户");
  if (start !== today || end !== today) throw new AssistantQueryError("当前持仓和试算仅支持今天的快照");
  const selected = scope.kind === "accounts" ? scope.ids.map(id => {
    const source = read.sourceById(id);
    if (!source || !hasManualAssetRecord(source)) throw new AssistantQueryError("所选账户不可用");
    return source;
  }) : read.listSourcesSync().filter(hasManualAssetRecord).filter(includedInPortfolio);
  const sources = selected.map(source => portfolioSourceAt(source, now));
  const valuation = buildTotalValuation(sources, currency, "source");
  const issue = !sources.length ? "empty" : valuation.missingConversion ? "missing-rate" :
    valuation.incomplete || valuation.groups.length !== sources.length ? "incomplete" :
    sources.some(source => !hasCurrentAssetBalance(source, today)) ? "stale" : null;
  const total = issue ? null : valuation.amount;
  if (kind === "overview") return { kind, issue, total } as const;

  const records = sources.flatMap(source => {
    const record = source.kind === "manual" ? read.latestManualRecord(source.id) : null;
    return record ? [record] : [];
  });
  const groups = groupPositions(positionsFor(sources, records, today, currency));
  if (kind === "holdings") {
    const positions = groups.map(({ holding, value, quantity, price }) => ({
      symbol: holding?.symbol ?? null, value, quantity, price,
    }));
    // 来源权威总额仍有效时，单项也可能没有报价。不可据此给模型一份“完整持仓”。
    const missingPrice = groups.some(group => group.parts.some(row => row.holding &&
      row.holding.assetClass !== "cash" && (row.holding.currentPrice === null || row.holding.valuation.status === "quote-unavailable")));
    const gap = missingPrice ? "missing-price" : groups.some(group => group.value === null) ? "missing-rate" : null;
    return { kind, issue: issue ?? gap, total, positions } as const;
  }
  if (!trial) throw new AssistantQueryError("请先指定试算标的和涨跌幅");
  const matches = groups.filter(group => group.holding?.symbol.toUpperCase() === trial.symbol);
  if (matches.length !== 1) throw new AssistantQueryError("所选范围内未找到唯一匹配的持仓");
  const [group] = matches;
  if (total === null || group.value === null || group.holding?.assetClass === "cash" ||
      group.parts.some(row => row.price === null || row.holding?.valuation.status !== "valued")) {
    throw new AssistantQueryError("缺少完整总额、持仓价格或折算依据，无法试算");
  }
  // 保持数量及其他资产不变，只把市值差加到来源权威总额，最后统一舍入。
  const impact = decimalMultiply(group.value, decimalDivide(trial.changePercent.toFixed(4), "100"));
  return {
    kind, total, position: group.value, price: group.price, quantity: group.quantity, changePercent: trial.changePercent, impact: decimalToFixed(impact, 2),
    after: decimalToFixed(decimalAdd(total, impact), 2),
    impactPercent: decimalCompare(total, "0") === 0 ? null :
      decimalToFixed(decimalMultiply(decimalDivide(impact, total), "100"), 2),
  } as const;
}
