import type {
  LongbridgeTrade,
  LongbridgeTradeDayFilter,
  LongbridgeTradeDaySummary,
  LongbridgeTradeListFilter,
} from "@/domain/longbridge-trades";
import type {
  LongbridgeTradeCacheState,
  LongbridgeTradeCacheStore,
} from "@/server/asset-sources/longbridge-trades";
import type { SqliteDashboardComposition } from "./sqlite-database-composition";

type FilterParameter = string | number;
type TradeRow = {
  trade_id: string;
  order_id: string | null;
  symbol: string;
  side: LongbridgeTrade["side"];
  price: string;
  quantity: string;
  amount: string;
  currency: string;
  trade_done_at: string;
  account_day: string;
  market_day: string;
};

function dayColumn(filter: Pick<LongbridgeTradeDayFilter, "scope">) {
  return filter.scope === "market" ? "market_day" : "account_day";
}

function conditions(sourceId: string, filter: LongbridgeTradeDayFilter) {
  const clauses = ["source_id = ?"];
  const values: FilterParameter[] = [sourceId];
  const column = dayColumn(filter);
  if (filter.fromDay) {
    clauses.push(`${column} >= ?`);
    values.push(filter.fromDay);
  }
  if (filter.toDay) {
    clauses.push(`${column} <= ?`);
    values.push(filter.toDay);
  }
  if (filter.symbol) {
    clauses.push("symbol = ?");
    values.push(filter.symbol);
  }
  return { clauses, values };
}

function trade(row: TradeRow): LongbridgeTrade {
  return {
    tradeId: row.trade_id,
    orderId: row.order_id,
    symbol: row.symbol,
    side: row.side,
    price: row.price,
    quantity: row.quantity,
    amount: row.amount,
    currency: row.currency,
    tradeDoneAt: row.trade_done_at,
    accountDay: row.account_day,
    marketDay: row.market_day,
  };
}

/** 调用方负责事务；成交缓存随来源删除级联清理，不进入资金账本或业务备份。 */
export class SqliteLongbridgeTrades implements LongbridgeTradeCacheStore {
  constructor(private readonly stores: SqliteDashboardComposition) {}

  async readState(sourceId: string): Promise<LongbridgeTradeCacheState | null> {
    const row = this.stores.database.prepare(`
      SELECT credential_reference, last_successful_at, last_attempt_at, refresh_failed
      FROM longbridge_trade_sync_states WHERE source_id = ?
    `).get(sourceId) as {
      credential_reference: string;
      last_successful_at: string | null;
      last_attempt_at: string;
      refresh_failed: number;
    } | undefined;
    if (!row) return null;
    return {
      credentialReference: row.credential_reference,
      lastSuccessfulAt: row.last_successful_at,
      lastAttemptAt: row.last_attempt_at,
      refreshFailed: row.refresh_failed === 1,
    };
  }

  async queryDays(sourceId: string, filter: LongbridgeTradeDayFilter): Promise<LongbridgeTradeDaySummary[]> {
    const column = dayColumn(filter);
    const where = conditions(sourceId, filter);
    const rows = this.stores.database.prepare(`
      SELECT ${column} AS day, COUNT(*) AS count,
        SUM(CASE WHEN side = 'buy' THEN 1 ELSE 0 END) AS buy_count,
        SUM(CASE WHEN side = 'sell' THEN 1 ELSE 0 END) AS sell_count
      FROM longbridge_trades WHERE ${where.clauses.join(" AND ")}
      GROUP BY ${column} ORDER BY ${column}
    `).all(...where.values) as Array<{
      day: string;
      count: number;
      buy_count: number;
      sell_count: number;
    }>;
    return rows.map((row) => ({
      day: row.day,
      count: row.count,
      buyCount: row.buy_count,
      sellCount: row.sell_count,
    }));
  }

  async queryTrades(
    sourceId: string,
    filter: LongbridgeTradeListFilter,
  ): Promise<{ trades: LongbridgeTrade[]; total: number }> {
    const where = conditions(sourceId, filter);
    if (filter.side) {
      where.clauses.push("side = ?");
      where.values.push(filter.side);
    }
    const search = filter.search?.trim().toLowerCase();
    if (search) {
      where.clauses.push("(instr(lower(symbol), ?) > 0 OR instr(lower(coalesce(order_id, '')), ?) > 0 OR instr(lower(trade_id), ?) > 0)");
      where.values.push(search, search, search);
    }
    const whereSql = where.clauses.join(" AND ");
    const totalRow = this.stores.database.prepare(
      `SELECT COUNT(*) AS total FROM longbridge_trades WHERE ${whereSql}`,
    ).get(...where.values) as { total: number };
    const rows = this.stores.database.prepare(`
      SELECT trade_id, order_id, symbol, side, price, quantity, amount, currency,
        trade_done_at, account_day, market_day
      FROM longbridge_trades WHERE ${whereSql}
      ORDER BY trade_done_at DESC, trade_id ASC LIMIT ? OFFSET ?
    `).all(...where.values, filter.limit, filter.offset) as TradeRow[];
    return { trades: rows.map(trade), total: totalRow.total };
  }

  async replace(
    sourceId: string,
    credentialReference: string,
    trades: LongbridgeTrade[],
    attemptedAt: string,
  ): Promise<void> {
    const { database, readModel } = this.stores;
    const source = readModel.sourceById(sourceId);
    if (!source || source.kind !== "longbridge" || source.credentialReference !== credentialReference) return;
    database.prepare("DELETE FROM longbridge_trades WHERE source_id = ?").run(sourceId);
    const insert = database.prepare(`
      INSERT INTO longbridge_trades (
        source_id, trade_id, order_id, symbol, side, price, quantity, amount,
        currency, trade_done_at, account_day, market_day
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of trades) {
      insert.run(
        sourceId,
        item.tradeId,
        item.orderId,
        item.symbol,
        item.side,
        item.price,
        item.quantity,
        item.amount,
        item.currency,
        item.tradeDoneAt,
        item.accountDay,
        item.marketDay,
      );
    }
    database.prepare(`
      INSERT INTO longbridge_trade_sync_states (
        source_id, credential_reference, last_successful_at, last_attempt_at, refresh_failed
      ) VALUES (?, ?, ?, ?, 0)
      ON CONFLICT(source_id) DO UPDATE SET
        credential_reference = excluded.credential_reference,
        last_successful_at = excluded.last_successful_at,
        last_attempt_at = excluded.last_attempt_at,
        refresh_failed = 0
    `).run(sourceId, credentialReference, attemptedAt, attemptedAt);
  }

  async recordFailure(
    sourceId: string,
    credentialReference: string,
    attemptedAt: string,
  ): Promise<void> {
    const { database, readModel } = this.stores;
    const source = readModel.sourceById(sourceId);
    if (!source || source.kind !== "longbridge" || source.credentialReference !== credentialReference) return;
    const previous = database.prepare(
      "SELECT credential_reference FROM longbridge_trade_sync_states WHERE source_id = ?",
    ).get(sourceId) as { credential_reference: string } | undefined;
    if (previous && previous.credential_reference !== credentialReference) {
      database.prepare("DELETE FROM longbridge_trades WHERE source_id = ?").run(sourceId);
    }
    database.prepare(`
      INSERT INTO longbridge_trade_sync_states (
        source_id, credential_reference, last_successful_at, last_attempt_at, refresh_failed
      ) VALUES (?, ?, NULL, ?, 1)
      ON CONFLICT(source_id) DO UPDATE SET
        credential_reference = excluded.credential_reference,
        last_successful_at = CASE
          WHEN longbridge_trade_sync_states.credential_reference = excluded.credential_reference
          THEN longbridge_trade_sync_states.last_successful_at ELSE NULL END,
        last_attempt_at = excluded.last_attempt_at,
        refresh_failed = 1
    `).run(sourceId, credentialReference, attemptedAt);
  }
}
