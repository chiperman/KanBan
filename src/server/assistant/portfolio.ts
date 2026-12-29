import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { decimalMultiply, decimalToFixed } from "@/domain/decimal";
import { priceScenario } from "@/domain/price-scenario";
import { automaticBookValues, INVESTMENT_BOOKS, type InvestmentBookId } from "@/domain/investment-books";
import { createAnalysisRates, readPerformancePeriod } from "@/domain/investment-analysis";
import { bounds as queryBounds, includesBook, scopeSources, type PeriodQuery as PerformanceQuery } from "./query";
import { chartReader, analysisPeriod } from "./chart";
import type { ReferenceScope } from "./references";
import { publicCode } from "./statements";
import { sameSymbol } from "@/shared/assistant-input";
import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import { scopeAssetObservations } from "@/domain/total-asset-trend";
import {
  buildTotalValuation,
  compareNullableDecimalDescending,
  latestReportingRates,
  longbridgeReferenceRates,
  type ReportingCurrency,
} from "@/domain/valuation";
import type { AppServices } from "../app-services";
import type { Scenario } from "@/shared/assistant";
import { buildOverviewTotal } from "@/ui/daily-overview/model";
import { categoryOf, groupPositions, positionsFor, share, type HoldingGroup } from "@/ui/holdings/model";
import { prepareBookIndexes } from "@/ui/investment-books/portfolio-indexes";
import { periodIssueReason } from "@/ui/investment-books/shared";

type ReadServices = Pick<AppServices, "assetSources" | "manualAssetRecords" | "investmentBooks" | "dailyAssetSnapshots">;

function money(value: string | null) {
  return value === null ? null : decimalToFixed(value, 2);
}

function percentage(value: string | null) {
  return value === null ? null : decimalToFixed(decimalMultiply(value, "100"), 2) + "%";
}

// 工具输出采用白名单，禁止把原始来源、账户、备注、钱包地址或合约标识交给模型。
function symbolOf(group: HoldingGroup) {
  if (!group.holding) return "手工余额";
  return publicCode(group.holding.symbol) ? group.holding.symbol : "其他资产";
}

function matches(group: HoldingGroup, symbol: string) {
  const query = symbol.trim().toUpperCase();
  const code = symbolOf(group).toUpperCase();
  return (
    group.holding &&
    (sameSymbol(code, query) || group.holding.name?.toUpperCase() === query)
  );
}

async function loadPositions(services: ReadServices, now: Date, currency: ReportingCurrency, books: InvestmentBookId[], selected?: ReferenceScope) {
  const [raw, records] = await Promise.all([services.assetSources.list(), services.manualAssetRecords.list()]);
  const { sources, label: scope } = scopeSources(raw.filter(hasManualAssetRecord), books, selected?.accounts);
  const day = shanghaiDay(now);
  const valuation = buildTotalValuation(sources, currency, "class");
  const current = buildOverviewTotal({ currentObservedAt: now.toISOString(), recordedSources: sources, valuation });
  const total = valuation.incomplete ? null : (current?.amount ?? null);
  // 先算账户范围的总额，再按持仓身份选明细，否则单项占比会变成 100%。
  const groups = groupPositions(positionsFor(sources, records, day, currency))
    .filter(group => !selected?.holdings.length || selected.holdings.includes(group.key))
    .sort((a, b) =>
    compareNullableDecimalDescending(a.value, b.value),
  );
  const changed = selected?.holdings.length && groups.length !== selected.holdings.length;
  const observed = sources
    .map((row) => row.snapshot.syncedAt)
    .filter(Boolean)
    .sort();
  const basis = {
    scope,
    currency,
    total: money(total),
    complete: current?.complete ?? false,
    earliestSnapshot: observed[0] ?? null,
    latestSnapshot: observed.at(-1) ?? null,
    expiredSources: valuation.expiredCount,
    unvalued: valuation.unvaluedCount,
    aggregateOnly: valuation.aggregateOnlySourceCount,
    missingFX: valuation.missingConversion,
    detailGaps: valuation.reconciliationIssues.length,
    basis:
      (current?.complete ? "使用本机当日快照，非盘中推送。" : "来源未全部更新，只有最近可用快照，数据不完整。") +
      (scope ? "仅限" + scope + "来源。占比的分母为所选范围总额。" : "") +
      "总额采用来源估值，不累加明细。null 表示缺少依据。",
  };

  function holdings(symbols: string[] = [], withCost = false) {
    const detail = withCost || !!symbols.length || !!selected?.holdings.length;
    const requested = selected?.holdings.length ? [] : symbols;
    const found = requested.map(symbol => ({ symbol, matches: groups.filter(group => matches(group, symbol)) }));
    const missing = found.filter(row => !row.matches.length).map(row => row.symbol);
    const ambiguous = found.filter(row => row.matches.length > 1).map(row => row.symbol);
    const rows = found.length ? [...new Set(found.flatMap(row => row.matches.length === 1 ? row.matches : []))] : groups;
    const gaps = [
      missing.length ? missing.join("、") + " 在当前范围内没有匹配的持仓明细，不能认定为零。" : "",
      ambiguous.length ? ambiguous.join("、") + " 有多个同名持仓，请用 @ 选择具体持仓。" : "",
    ].join("");
    return {
      ...basis,
      issue: changed ? "引用的持仓已变化，请重新输入 @ 选择。" : !sources.length
        ? "还没有可用的资产快照，无法确认持仓。请先到资产页添加来源或更新余额。"
        : !rows.length && gaps ? gaps : null,
      gaps: gaps || undefined,
      matched: rows.length,
      omitted: Math.max(0, rows.length - 15),
      note: "同一经济资产按看板规则合并。保留的同名分组不能直接相加，缺少明细的来源不参与数量汇总。",
      positions: rows.slice(0, 15).map((group) => ({
        symbol: symbolOf(group),
        quantity: group.quantity,
        value: money(group.value),
        share: share(group.value, total)?.label ?? null,
        ...(detail
          ? {
              price: group.price,
              averageCost: group.cost,
              floatingProfit: money(group.profit),
              breakdown: group.parts.slice(0, 15).map(({ source, holding, value }) => ({
                source: categoryOf(source) + " " + (sources.findIndex((item) => item.id === source.id) + 1),
                quantity: holding?.quantity,
                value: money(value),
                asOf: source.snapshot.syncedAt,
              })),
            }
          : { sources: group.sources.length }),
      })),
    };
  }

  function allocation(symbols: string[] = []) {
    const current = holdings(symbols);
    if (selected?.holdings.length || symbols.length) {
      // 引用只限定分子。展示所选持仓的集中度时，不能展开同账户里其他资产的分类。
      return {
        ...basis,
        issue: current.issue,
        gaps: current.gaps,
        positions: current.positions.map(({ symbol, value, share }) => ({ symbol, value, share })),
        note: "仅列出所选持仓在范围内总资产中的占比，不能据此推断其他持仓或资产类别分布。",
      };
    }
    return {
      ...basis,
      sources: sources.length,
      positions: groups.length,
      issue: !sources.length ? "还没有可用的资产快照，暂时无法分析配置。" : null,
      categories: valuation.groups.map(({ label, amount }) => ({
        label,
        amount,
        share: share(amount, total)?.label ?? null,
      })),
      largest: current.positions.slice(0, 5),
      note: "分类仅覆盖可拆分金额，风险按可见持仓讨论。不得据此推断行业相关性或实际波动率。",
    };
  }

  function simulate(symbol: string, changePercent: number) {
    const rows = selected?.holdings.length ? groups : groups.filter((group) => matches(group, symbol));
    if (changed) return { ...basis, issue: "引用的持仓已变化，请重新输入 @ 选择。" };
    if (rows.length !== 1)
      return { ...basis, issue: rows.length ? "同名持仓有多个独立分组，不能视为同一资产。" : "没有匹配的持仓明细。" };
    const group = rows[0];
    if (total === null || group.value === null || group.holding?.assetClass === "cash") {
      return { ...basis, issue: "缺少可比总额、持仓市值或可试算的价格，不能计算。" };
    }
    const scenario: Scenario = { symbol: symbolOf(group), currency, ...priceScenario(total, group.value, changePercent) };
    return {
      ...basis,
      scenario,
      assumption: "仅将匹配持仓市值乘以涨跌幅，其他价格、汇率、数量不变，忽略费用和联动。仅为静态试算。",
    };
  }
  function concentration() {
    if (!basis.complete || total === null || basis.detailGaps || basis.missingFX || basis.unvalued || basis.aggregateOnly)
      return null;
    const top = groups.find((row) => row.holding && row.holding.assetClass !== "cash" && row.value !== null);
    if (!top) return null;
    const part = share(top.value, total);
    return part && { symbol: symbolOf(top), percent: part.width, label: part.label };
  }
  return { holdings, allocation, simulate, concentration };
}

async function loadPerformance(services: ReadServices, today: string, currency: ReportingCurrency) {
  const [state, sources, manualRecords, observations] = await Promise.all([
    services.investmentBooks.readStoredInvestmentBooks(),
    services.assetSources.list(),
    services.manualAssetRecords.list(),
    services.dailyAssetSnapshots.listTrendObservations(),
  ]);
  const scoped = scopeAssetObservations({ observations, sources, members: state?.members, manualRecords });
  const ledgers = !state
    ? []
    : INVESTMENT_BOOKS.map(({ id }) => ({
        bookId: id,
        automaticValues: automaticBookValues(id, state.members, scoped, today, state.records),
      }));
  const indexes = !state
    ? []
    : prepareBookIndexes({ ledgers, state }, { sources, manualRecords, currentDay: today })(sources);
  const history = Object.fromEntries(
    scoped.map(({ observation }) => [observation.day, latestReportingRates(observation.exchangeRates)]),
  );
  const rates = createAnalysisRates(history, today, longbridgeReferenceRates(sources));
  const trend = chartReader({ store: services.dailyAssetSnapshots, scoped, indexes, rates, today, currency });
  function performance(query: PerformanceQuery) {
    if (!state) return { issue: "投资账本尚未建立，无法判断盈亏或原因。请先到收益页核对账本。" };
    const selected = indexes.filter((row) => includesBook(query.book, row.ledger.book.id));
    const first = selected.flatMap((row) => row.ledger.firstTrendDay ?? []).sort()[0];
    const { period } = query;
    const bounds = queryBounds(query, today, first);
    if (!bounds) return { issue: period === "custom" ? "起止日不正确或超出今天，请提供准确日期。" : "没有可用的账本记录。" };
    const { startDay, endDay } = bounds;
    const range = analysisPeriod(period, startDay, endDay);
    const result = readPerformancePeriod(selected, range, currency, rates);
    const amounts = (
      row: Pick<
        typeof result,
        "currency" | "profit" | "net" | "total" | "returnRatio" | "openingBalance" | "incoming" | "outgoing"
      >,
    ) => ({
      currency: row.currency,
      opening: money(row.openingBalance),
      closing: money(row.total),
      incoming: money(row.incoming),
      outgoing: money(row.outgoing),
      netFlow: money(row.net),
      profit: money(row.profit),
      returnRatio: row.returnRatio,
      returnPercent: percentage(row.returnRatio),
    });
    const books = result.rows.map((row, i) => ({
      name: row.book.name,
      active: row.active,
      from: row.effective,
      issue: periodIssueReason(row, range),
      openingCarriedFrom: row.openingCarriedFrom,
      closingCarriedFrom: row.closingCarriedFrom,
      ...amounts({ ...selected[i].read(range, "analysis"), currency: row.book.currency }),
    }));
    const estimated = !!result.carriedRates.length || books.some((row) => row.openingCarriedFrom || row.closingCarriedFrom);
    const active = books.filter((book) => book.active);
    const gaps = new Set(active.flatMap((book) => (book.issue ? [book.issue] : [])));
    if (!active.length) gaps.add("这个区间还没有账本记录");
    if (result.missingFX && active.length > 1) gaps.add("缺少 " + endDay + " 的折算汇率");
    const verified = active.flatMap((book) =>
      book.profit === null ? [] : [book.name + " " + book.profit + " " + book.currency],
    );
    return {
      startDay,
      endDay,
      openingDay: range.start,
      ...amounts(result),
      missingFX: result.missingFX,
      books,
      estimated,
      carriedRates: result.carriedRates,
      issue:
        result.profit !== null
          ? null
          : "暂时无法判断 " +
            startDay +
            " 至 " +
            endDay +
            " 的投资盈亏。" +
            [...gaps].map((reason) => reason + "。").join("") +
            (verified.length ? "可单独核对的账本盈亏为" + verified.join("、") + "。" : "") +
            "请先到收益页核对。",
      basis:
        (estimated ? "含沿用的估值或汇率，须标注为估算。沿用估值计入之后的净流入。" : "") +
        "投资盈亏 = 期末资产 − 期初资产 − 净流入。入金与出金看 incoming 和 outgoing，净额为零也可能有资金往来。收益率按 Modified Dietz 计算，未年化。只说明账本贡献，不能推断个股或新闻原因。",
    };
  }
  return { performance, trend };
}

// 单轮内按需加载，避免每次闲聊都扫描历史，也保证连续试算复用同一组快照。
export function portfolioReader(
  services: ReadServices,
  now: Date,
  currency: ReportingCurrency,
  books: InvestmentBookId[] = [],
  selected?: ReferenceScope,
) {
  let current: ReturnType<typeof loadPositions> | undefined;
  let analysis: ReturnType<typeof loadPerformance> | undefined;
  const positions = () => (current ??= loadPositions(services, now, currency, books, selected));
  return {
    holdings: async (symbols?: string[], withCost = false) => (await positions()).holdings(symbols, withCost),
    allocation: async (symbols?: string[]) => (await positions()).allocation(symbols),
    concentration: async () => (await positions()).concentration(),
    simulate: async (symbol: string, percent: number) => (await positions()).simulate(symbol, percent),
    performance: async (query: PerformanceQuery) =>
      (await (analysis ??= loadPerformance(services, shanghaiDay(now), currency))).performance(query),
    trend: async (...args: Parameters<ReturnType<typeof chartReader>>) =>
      (await (analysis ??= loadPerformance(services, shanghaiDay(now), currency))).trend(...args),
  };
}
