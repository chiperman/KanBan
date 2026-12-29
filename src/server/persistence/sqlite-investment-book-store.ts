import type { DatabaseSync } from "node:sqlite";
import { validateInvestmentBookState, type BookSource } from "@/domain/investment-books";
import { InvestmentBookLedger, type InvestmentBookFacts } from "@/server/investment-books";

export class SqliteInvestmentBookStore extends InvestmentBookLedger {
  constructor(private readonly database: DatabaseSync, readModel: InvestmentBookFacts) {
    super({
      read() {
        const row = database.prepare("SELECT payload_json FROM investment_book_state WHERE id = 1").get() as { payload_json: string } | undefined;
        return row ? validateInvestmentBookState(JSON.parse(row.payload_json)) : undefined;
      },
      write(state) {
        database.prepare("INSERT INTO investment_book_state (id, payload_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json")
          .run(JSON.stringify(state));
      },
    }, readModel);
  }

  // 直接改余额可能是打开旧库后的第一个操作，须在覆盖证据前核对退出日期。
  prepareManualChange(sourceId: string) {
    const missing = this.database.prepare(`SELECT 1 FROM investment_book_state,
      json_each(payload_json, '$.scopeChanges') AS change
      WHERE investment_book_state.id = 1 AND json_extract(change.value, '$.sourceId') = ?
      AND json_extract(change.value, '$.reason') = 'exit'
      AND json_type(change.value, '$.valuationDay') IS NULL LIMIT 1`).get(sourceId);
    if (missing) this.read();
  }

  override resolveScopeValues(source: BookSource) {
    if (source.kind === "manual") return super.resolveScopeValues(source);
    // 常规同步不需要反序列化和校验整本账。
    const pending = this.database.prepare(`SELECT 1 FROM investment_book_state,
      json_each(payload_json, '$.scopeChanges') AS change
      WHERE investment_book_state.id = 1 AND json_extract(change.value, '$.sourceId') = ?
      AND json_extract(change.value, '$.amount') IS NULL LIMIT 1`).get(source.id);
    if (pending) super.resolveScopeValues(source);
  }
}
