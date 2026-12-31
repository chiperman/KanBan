import type { DatabaseSync } from "node:sqlite";
import type { Bulletin, Model, Reports, Turn } from "@/shared/assistant";
import type { SqliteTransactionStore } from "./sqlite-transaction-store";

export type StoredModel = Omit<Model, "hasKey"> & { keyReference: string | null };

// 独立于业务备份和旧实验分支的原始对话。模型配置只保存加密凭证的引用。
export const assistantSchema = `
  CREATE TABLE IF NOT EXISTS assistant_models (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL,
    temperature REAL NOT NULL, key_reference TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS assistant_messages (
    id TEXT PRIMARY KEY, thread TEXT NOT NULL, turn_json TEXT NOT NULL CHECK(json_valid(turn_json)),
    summary TEXT NOT NULL CHECK(json_valid(summary))
  ) STRICT;
  CREATE INDEX IF NOT EXISTS assistant_thread ON assistant_messages(thread);
  CREATE TABLE IF NOT EXISTS assistant_reports (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, detail TEXT NOT NULL, revision INTEGER NOT NULL, at TEXT NOT NULL
  ) STRICT;
`;

export class SqliteAssistantStore {
  constructor(
    readonly path: string, private readonly db: DatabaseSync, private readonly transactions: SqliteTransactionStore,
  ) {}

  models(): StoredModel[] {
    return this.db.prepare(`SELECT id,name,base_url AS baseURL,model,temperature,key_reference AS keyReference
      FROM assistant_models ORDER BY rowid`).all() as unknown as StoredModel[];
  }

  replaceModel(id: string | undefined, next?: StoredModel) {
    return this.transactions.run(() => {
      if (id && !this.db.prepare("DELETE FROM assistant_models WHERE id=?").run(id).changes) return false;
      if (next) this.db.prepare("INSERT INTO assistant_models VALUES(?,?,?,?,?,?)")
        .run(next.id, next.name, next.baseURL, next.model, next.temperature, next.keyReference);
      return true;
    });
  }

  append(turn: Turn, summary: string) {
    this.transactions.run(() => this.db.prepare("INSERT INTO assistant_messages VALUES(?,?,?,?)")
      .run(turn.id, turn.thread, JSON.stringify(turn), summary));
  }

  turns(): Turn[] {
    return this.db.prepare("SELECT turn_json FROM assistant_messages ORDER BY rowid DESC LIMIT 200")
      .all().reverse().map(row => JSON.parse(String(row.turn_json)));
  }

  history(thread: string) {
    return this.db.prepare("SELECT turn_json,summary FROM assistant_messages WHERE thread=? ORDER BY rowid DESC LIMIT 8")
      .all(thread).reverse().map(row => ({ turn: JSON.parse(String(row.turn_json)) as Turn, summary: String(row.summary) }));
  }

  reports(): Reports {
    const row = this.db.prepare("SELECT value FROM schema_metadata WHERE key='assistant_reports'").get();
    return row ? JSON.parse(String(row.value)) : { frequency: "off", currency: "USD" };
  }

  configureReports(reports: Reports) {
    this.transactions.run(() => this.db.prepare("INSERT OR REPLACE INTO schema_metadata(key,value) VALUES('assistant_reports',?)")
      .run(JSON.stringify(reports)));
  }

  bulletins(limit = 60): Bulletin[] {
    return this.db.prepare("SELECT * FROM assistant_reports ORDER BY at DESC,id DESC LIMIT ?").all(limit) as unknown as Bulletin[];
  }

  revise(reports: Reports, rows: Omit<Bulletin, "revision">[], version: string) {
    this.transactions.run(() => {
      if (this.transactions.dataVersion() !== version || JSON.stringify(this.reports()) !== JSON.stringify(reports)) return;
      const save = this.db.prepare(`INSERT INTO assistant_reports VALUES(?,?,?,1,?)
        ON CONFLICT(id) DO UPDATE SET detail=excluded.detail,at=excluded.at,revision=revision+1
        WHERE detail<>excluded.detail`);
      for (const row of rows) save.run(row.id, row.title, row.detail, row.at);
    });
  }

  version() { return this.transactions.dataVersion(); }
}
