import { decimalAdd, decimalToFixed } from "@/domain/decimal";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { positionDetails, type PositionDetail } from "@/domain/position-observation";
import { isCalendarDay } from "@/shared/guards";
import type { AppServices } from "../app-services";
import { publicCode, statementDays, statementPositions } from "./statements";
import { sameSymbol } from "@/shared/assistant-input";
import { scopeSources } from "./query";
import type { InvestmentBookId } from "@/domain/investment-books";

type Reader = Pick<AppServices, "statements" | "assistant" | "assetSources" | "formalDailySettlements">;
type Item = PositionDetail & { basis: string; source: string; at?: string };
type Observation = { id: string; positions: Item[] };

export function historicalReader(services: Reader, today: string, books: InvestmentBookId[] = [], selected: string[] = []) {
  async function prepare() {
    const { sources, label: scope } = scopeSources(await services.assetSources.list(), books, selected);
    const [accounts, settlements] = await Promise.all([
      services.statements?.(sources) ?? [],
      services.formalDailySettlements.list(),
    ]);
    return { sources, scope, accounts, settlements };
  }
  let task: ReturnType<typeof prepare> | undefined;
  async function dayPositions(day: string, symbol?: string): Promise<Observation[]> {
    const { sources, accounts, settlements } = await (task ??= prepare());
    const confirmed = await statementPositions(accounts, day);
    const observed = services.assistant.holdingObservations(day);
    const result: Observation[] = [];
    for (const [index, source] of sources.entries()) {
      const id = source.id;
      const entries: Item[] = [];
      const add = (row: PositionDetail, basis: string, at?: string) => {
        if (!publicCode(row.symbol) || !publicCode(row.currency) || (symbol && !sameSymbol(row.symbol, symbol))) return;
        entries.push({
          symbol: row.symbol,
          quantity: row.quantity,
          value: row.value,
          price: row.price,
          currency: row.currency,
          source: "来源 " + (index + 1),
          basis,
          at,
        });
      };
      const statement = confirmed.find((record) => record.source === id);
      if (statement?.holdings) {
        for (const row of statement.holdings) add(row, "长桥日结单");
      } else {
        const closes = settlements.filter(
          (row) =>
            row.anchor.tradingDay === day &&
            row.status !== "missed" &&
            row.sources.some((item) => item.sourceId === id && item.status !== "missed"),
        );
        const seen = new Set<string>();
        for (const close of closes) {
          for (const row of close.holdings) {
            if (
              row.sourceId !== id ||
              row.assetClass === "cash" ||
              (row.marketTradingDay && row.marketTradingDay !== day) ||
              (row.market && close.anchor.market && row.market !== close.anchor.market)
            )
              continue;
            const key = JSON.stringify([row.symbol, row.sourceAsset]);
            if (seen.has(key)) continue;
            seen.add(key);
            add(
              {
                symbol: row.symbol,
                quantity: row.quantity,
                currency: row.price?.currency ?? "未知",
                value: row.marketValue,
                price: row.price?.amount ?? null,
              },
              "正式日结",
              close.capturedAt ?? undefined,
            );
          }
        }
        const stored = observed.find((item) => item.sourceId === id);
        const live = source.snapshot;
        if (!closes.length && stored) for (const row of stored.details) add(row, "当日采集", stored.at);
        else if (
          !closes.length &&
          !stored &&
          Number.isFinite(Date.parse(live.syncedAt)) &&
          shanghaiDay(live.syncedAt) === day
        ) {
          for (const row of positionDetails(live)) add(row, "当日采集", live.syncedAt);
        }
      }
      if (entries.length) result.push({ id, positions: entries });
    }
    return result;
  }
  async function holdings(day: string, symbol?: string, page = 1) {
    if (!isCalendarDay(day) || day > today) return { issue: "请指定今天或以前的一天，例如 2026-10-15。" };
    const sources = await dayPositions(day, symbol);
    const rows = sources.flatMap((row) => row.positions);
    const { accounts, settlements, scope, sources: included } = await (task ??= prepare());
    const ids = new Set(included.map((source) => source.id));
    const dates = [
      ...new Set([
        ...statementDays(accounts),
        ...settlements
          .filter(
            (s) => s.status !== "missed" && s.holdings.some((row) => ids.has(row.sourceId) && row.assetClass !== "cash"),
          )
          .map((s) => s.anchor.tradingDay),
      ]),
    ].sort();
    const nearby = [dates.findLast((d) => d < day), dates.find((d) => d > day)].filter(Boolean);
    const size = 15;
    const start = (page - 1) * size;
    const issue = !rows.length
      ? day +
        " 没有可核对的" +
        scope +
        (symbol ?? "") +
        "持仓明细，不能当作空仓。" +
        (nearby.length ? "邻近有归档的日期为 " + nearby.join("、") + "。" : "当日总额不能用来反推逐只持仓。")
      : start >= rows.length
        ? "已超出最后一页，请查看前一页。"
        : null;
    let summary = "当日有 " + sources.length + " 个来源可核对，共 " + rows.length + " 条持仓明细，按来源分别列出。";
    if (symbol && rows.length && rows.every((row) => row.symbol === rows[0].symbol && row.currency === rows[0].currency)) {
      const quantity = decimalAdd(...rows.map((row) => row.quantity));
      const amount = rows.every((row) => row.value != null)
        ? decimalToFixed(decimalAdd(...rows.map((row) => row.value!)), 2)
        : null;
      summary =
        "当日 " +
        sources.length +
        " 个有记录的来源合计持有 " +
        rows[0].symbol +
        " " +
        quantity +
        (amount === null ? "，缺少完整市值。" : "，市值 " + amount + " " + rows[0].currency + "。");
    }
    return {
      day,
      scope,
      symbol,
      page,
      summary: issue ? undefined : summary,
      matched: rows.length,
      positions: rows.slice(start, start + size),
      hasMore: rows.length > start + size,
      issue,
      basis:
        "仅列当天有明细的来源，分来源按原币列出，不统计现金。结单日、市场交易日与上海采集日分别标注。部分来源可能没有历史，不代表当前仓位。",
    };
  }
  return { holdings };
}
