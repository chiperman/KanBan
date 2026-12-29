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
