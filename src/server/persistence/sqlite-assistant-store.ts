import { emptyProfile, type AssistantProfile, type AssistantBulletin } from "@/shared/assistant-profile";
import type { DatabaseSync } from "node:sqlite";
import type { AssistantMessage, ModelService, Conversation, ConversationSettings, ConversationSummary } from "@/shared/assistant";
import { fundingCard, messageText, type FundingCard } from "@/shared/assistant";
import type { InvestmentBookLedger } from "../investment-books";
import { AssistantError, conflict } from "../assistant/errors";
import type { SqliteTransactionStore } from "./sqlite-transaction-store";

export type RecordBalance = Pick<import("./sqlite-manual-asset-source-store").SqliteManualAssetSourceStore,"recordManual"|"deleteManualRecord">;
export type StoredService = Omit<ModelService, "hasKey"> & { keyReference: string | null };

export const assistantSchema = `
  CREATE TABLE IF NOT EXISTS assistant_providers (
    version TEXT PRIMARY KEY, revision TEXT NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    base_url TEXT NOT NULL, model TEXT NOT NULL, key_reference TEXT,
    temperature REAL NOT NULL CHECK (temperature BETWEEN 0 AND 2),
    is_default INTEGER NOT NULL CHECK (is_default IN (0,1))
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS assistant_one_default ON assistant_providers(is_default) WHERE is_default = 1;
  CREATE TABLE IF NOT EXISTS assistant_profile (
    id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL CHECK(json_valid(value))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS assistant_bulletins (
    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, title TEXT NOT NULL,
    detail TEXT NOT NULL, question TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE IF NOT EXISTS assistant_conversation_settings (
    conversation TEXT PRIMARY KEY, title TEXT,
    pinned INTEGER NOT NULL CHECK (pinned IN (0,1)),
    archived INTEGER NOT NULL CHECK (archived IN (0,1))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS assistant_turns (
    conversation TEXT NOT NULL, turn INTEGER NOT NULL, version TEXT NOT NULL,
    model TEXT NOT NULL, updated_at TEXT NOT NULL, question TEXT NOT NULL,
    answer_json TEXT NOT NULL CHECK (json_valid(answer_json)),
    PRIMARY KEY (conversation, turn)
  ) STRICT;
`;

// 每次只写完整的一问一答。模型运行期间不持有 SQLite 锁。
export class SqliteAssistantStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly transactions: Pick<SqliteTransactionStore, "run">,
    private readonly withLedger: <T>(operation: (ledger: InvestmentBookLedger, recordBalance?: RecordBalance) => T) => Promise<T>,
  ) {}

  holdingObservations(day: string) {
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='holding_observations'").get()) return [];
    return this.db.prepare("SELECT * FROM holding_observations WHERE day=?").all(day).map(row => ({
      sourceId: String(row.source_id), at: String(row.observed_at),
      details: JSON.parse(String(row.details_json)) as import("@/domain/position-observation").PositionDetail[],
    }));
  }

  profile(): AssistantProfile {
    const row = this.db.prepare("SELECT value FROM assistant_profile WHERE id=1").get();
    return row ? JSON.parse(String(row.value)) as AssistantProfile : { ...emptyProfile };
  }

  saveProfile(previous: string | null, next: AssistantProfile) {
    this.transactions.run(() => {
      if (previous !== this.profile().version) conflict();
      this.db.prepare("INSERT OR REPLACE INTO assistant_profile VALUES(1,?)").run(JSON.stringify(next));
    });
  }

  unread() {
    return Number(this.db.prepare("SELECT count(*) AS count FROM assistant_bulletins WHERE seen=0").get()?.count ?? 0);
  }

  hasBulletin(id:string) {
    return !!this.db.prepare("SELECT 1 FROM assistant_bulletins WHERE id=?").get(id);
  }

  bulletins(limit = 100): AssistantBulletin[] {
    return this.db.prepare(`SELECT id, created_at AS at, title, detail, question, seen FROM assistant_bulletins
      ORDER BY created_at DESC, id DESC LIMIT ?`).all(limit).map(row => ({ ...row, seen: !!row.seen })) as AssistantBulletin[];
  }

  notify(version: string | null, rows: Omit<AssistantBulletin,"seen">[]) {
    if (!rows.length) return;
    this.transactions.run(() => {
      if (this.profile().version !== version) return;
      const add = this.db.prepare("INSERT OR IGNORE INTO assistant_bulletins(id,created_at,title,detail,question) VALUES(?,?,?,?,?)");
      for (const row of rows) add.run(row.id,row.at,row.title,row.detail,row.question);
      this.db.exec("DELETE FROM assistant_bulletins WHERE id NOT IN (SELECT id FROM assistant_bulletins ORDER BY created_at DESC, id DESC LIMIT 100)");
    });
  }

  markSeen(ids: string[]) {
    this.transactions.run(() => {
      const mark = this.db.prepare("UPDATE assistant_bulletins SET seen=1 WHERE id=?");
      for (const id of ids) mark.run(id);
    });
  }

  providers(): StoredService[] {
    return this.db.prepare(`SELECT version, revision, name, base_url AS baseURL, model, temperature,
      key_reference AS keyReference, is_default AS isDefault FROM assistant_providers ORDER BY rowid`)
      .all().map(row => ({ ...row, isDefault: !!row.isDefault })) as StoredService[];
  }

  hasProvider(version: string) {
    return !!this.db.prepare("SELECT 1 FROM assistant_providers WHERE version = ?").get(version);
  }

  // version 只标识接收对话的连接。revision 校验同时编辑，改名称、默认模型或温度不打断已发请求。
  configure(previous: StoredService | null, next: Omit<StoredService, "isDefault"> | null, makeDefault: boolean) {
    this.transactions.run(() => {
      const providers = this.providers();
      const current = providers.find(row => row.version === previous?.version);
      if (previous && previous.revision !== current?.revision) conflict();
      if (!next) {
        if (!current) conflict();
        this.db.prepare("DELETE FROM assistant_providers WHERE version = ?").run(current.version);
        if (current.isDefault) this.db.exec(`UPDATE assistant_providers SET is_default = 1
          WHERE rowid = (SELECT min(rowid) FROM assistant_providers)`);
        return;
      }
      if (providers.some(row => row.version !== current?.version && row.name.toLowerCase() === next.name.toLowerCase())) {
        throw new AssistantError("已有同名服务，请换一个名称。", 409);
      }
      const selected = makeDefault || current?.isDefault || !providers.length;
      if (makeDefault) this.db.exec("UPDATE assistant_providers SET is_default = 0 WHERE is_default = 1");
      const values = [next.version, next.revision, next.name, next.baseURL, next.model,
        next.keyReference, next.temperature, Number(selected)];
      if (current) {
        this.db.prepare(`UPDATE assistant_providers SET version=?, revision=?, name=?, base_url=?,
          model=?, key_reference=?, temperature=?, is_default=? WHERE version=?`).run(...values, current.version);
      } else {
        this.db.prepare("INSERT INTO assistant_providers VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(...values);
      }
    });
  }

  private conversationSettings(id: string): ConversationSettings {
    const row = this.db.prepare("SELECT title, pinned, archived FROM assistant_conversation_settings WHERE conversation = ?").get(id);
    return { title: row?.title ? String(row.title) : null, pinned: !!row?.pinned, archived: !!row?.archived };
  }

  updateConversation(id: string, patch: Partial<ConversationSettings>) {
    return this.transactions.run(() => {
      if (!this.db.prepare("SELECT 1 FROM assistant_turns WHERE conversation = ? AND turn = 1").get(id)) return null;
      const settings = { ...this.conversationSettings(id), ...patch };
      this.db.prepare("INSERT OR REPLACE INTO assistant_conversation_settings VALUES (?, ?, ?, ?)")
        .run(id, settings.title, Number(settings.pinned), Number(settings.archived));
      return settings;
    });
  }

  // 列表只取最后一轮的简短预览。搜索命中最近的一轮正文，不匹配工具 JSON 或账户操作键。
  list(query = ""): ConversationSummary[] {
    const rows = this.db.prepare(`WITH threads AS (
      SELECT conversation, max(turn) AS count, max(updated_at) AS updatedAt FROM assistant_turns GROUP BY conversation
    ), previews AS (
      SELECT t.conversation AS id, t.turn, t.model, threads.count, threads.updatedAt, s.pinned, s.archived, s.title AS custom,
        coalesce(json_extract(t.answer_json, '$.metadata.displayQuestion'), t.question) AS prompt,
        (SELECT group_concat(trim(json_extract(p.value, '$.text')), char(10) || char(10) ORDER BY p.key)
         FROM json_each(t.answer_json, '$.parts') p WHERE json_extract(p.value, '$.type') = 'text') AS answer
      FROM threads JOIN assistant_turns t ON t.conversation = threads.conversation
      LEFT JOIN assistant_conversation_settings s ON s.conversation = t.conversation
      WHERE $query <> '' OR t.turn = threads.count
    ), matches AS (
      SELECT *, instr(lower(prompt), lower($query)) AS questionHit, instr(lower(answer), lower($query)) AS answerHit
      FROM previews
    ), hits AS (
      SELECT id, max(turn) AS turn FROM matches
      WHERE questionHit OR answerHit OR (turn = 1 AND instr(lower(custom), lower($query))) GROUP BY id
    )
    SELECT m.id, m.count, m.updatedAt, m.pinned, m.archived, m.turn, last.model,
      coalesce(m.custom, substr(coalesce(json_extract(first.answer_json, '$.metadata.displayQuestion'), first.question), 1, 60)) AS title,
      CASE WHEN $query <> '' AND m.questionHit AND NOT m.answerHit THEN m.prompt ELSE m.answer END AS preview
    FROM hits JOIN matches m USING(id, turn)
    JOIN assistant_turns first ON first.conversation = m.id AND first.turn = 1
    JOIN assistant_turns last ON last.conversation = m.id AND last.turn = m.count
    ORDER BY coalesce(m.pinned,0) DESC, m.updatedAt DESC, m.id`).all({ $query: query });
    return rows.map(row => {
      const text = String(row.preview ?? "").replace(/#[a-f0-9]{16}/gi, "").trim();
      const index = query ? text.toLowerCase().indexOf(query.toLowerCase()) : 0;
      const start = Math.max(0, index - 8);
      const preview = (start ? "…" : "") + text.slice(start, start + 96).replace(/\s+/g, " ");
      return {
        id: String(row.id), title: String(row.title), model: String(row.model), count: Number(row.count),
        updatedAt: String(row.updatedAt), pinned: !!row.pinned, archived: !!row.archived,
        preview, matchTurn: query ? Number(row.turn) : undefined,
      };
    });
  }

  read(id: string): (Conversation & { contextStart: number }) | null {
    const rows = this.db.prepare(`SELECT version, model, turn, question, answer_json,
      EXISTS (SELECT 1 FROM assistant_providers p WHERE p.version = assistant_turns.version) AS connected
      FROM assistant_turns WHERE conversation = ? ORDER BY turn`).all(id);
    if (!rows.length) return null;
    const messages: AssistantMessage[] = [];
    for (const row of rows) {
      const answer = JSON.parse(String(row.answer_json)) as AssistantMessage;
      const card = fundingCard(answer);
      if (card?.state === "pending") card.connection = row.connected ? String(row.version) : null;
      messages.push(
        { id: id + "-" + row.turn, role: "user", metadata: answer.metadata, parts: [{ type: "text", text: String(row.question) }] },
        answer,
      );
    }
    const last = rows[rows.length - 1];
    const contextStart = (rows.findLastIndex(row => row.version !== last.version) + 1) * 2;
    return { id, messages, version: String(last.version), model: String(last.model), contextStart, settings: this.conversationSettings(id) };
  }

  append(thread: Conversation, question: string, answer: AssistantMessage, updatedAt: string) {
    return this.transactions.run(() => {
      const last = this.db.prepare("SELECT turn, answer_json FROM assistant_turns WHERE conversation = ? ORDER BY turn DESC LIMIT 1").get(thread.id);
      const turn = Number(last?.turn ?? 0);
      if (!this.hasProvider(thread.version) || turn * 2 !== thread.messages.length || !messageText(answer)) return false;
      // 生成期间另一个窗口可能已确认或取消了上张卡，不能按旧的待确认状态继续生成更改。
      if (last && fundingCard(thread.messages.at(-1))?.state === "pending" &&
          fundingCard(JSON.parse(String(last.answer_json)))?.state !== "pending") return false;
      this.db.prepare("INSERT INTO assistant_turns VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(thread.id, turn + 1, thread.version, thread.model, updatedAt, question, JSON.stringify(answer));
      return true;
    });
  }

  private pendingCard(id: string, answerId: string) {
    const row = this.db.prepare(`SELECT turn, version, answer_json FROM assistant_turns
      WHERE conversation = ? AND EXISTS (SELECT 1 FROM json_each(answer_json, '$.parts') AS p
        WHERE json_extract(p.value, '$.type') = 'data-funding') ORDER BY turn DESC LIMIT 1`).get(id);
    if (!row) conflict();
    const answer = JSON.parse(String(row.answer_json)) as AssistantMessage;
    const draft = fundingCard(answer);
    if (answer.id !== answerId || draft?.state !== "pending") conflict();
    return { answer, draft, turn: Number(row.turn), version: String(row.version) };
  }

  private finishCard(id: string, turn: number, answer: AssistantMessage, updatedAt: string,
    result: { card: Exclude<FundingCard, { state: "pending" }>; text: string }) {
    answer.parts = answer.parts.map(part => part.type === "data-funding" ? { ...part, data: result.card }
      : part.type === "text" ? { ...part, text: result.text } : part);
    this.db.prepare("UPDATE assistant_turns SET updated_at = ?, answer_json = ? WHERE conversation = ? AND turn = ?")
      .run(updatedAt, JSON.stringify(answer), id, turn);
    return { answer };
  }

  // 放弃草稿只改本机会话。原连接已删除时仍然允许取消，不打开账本。
  cancelFunding(id: string, answerId: string, updatedAt: string) {
    return this.transactions.run(() => {
      const { answer, turn } = this.pendingCard(id, answerId);
      return this.finishCard(id, turn, answer, updatedAt, { card: { state: "cancelled" }, text: "已取消，没有改动账本。" });
    });
  }

  // 先验证该会话最后一张卡，再在同一事务中写入账本和回执。旧标签页不能重放或覆盖结果。
  resolveFunding(id: string, answerId: string, updatedAt: string, decide: (ledger: InvestmentBookLedger, draft: Extract<FundingCard,{ state: "pending" }>, recordBalance?: RecordBalance) =>
    { duplicate: string } | { card: Extract<FundingCard, { state: "saved" }>; text: string }) {
    return this.withLedger((ledger, recordBalance) => {
      const { answer, draft, turn, version } = this.pendingCard(id, answerId);
      if (!this.hasProvider(version)) throw new AssistantError("原模型连接已变更，未保存。请重新核对卡片。", 409);
      const result = decide(ledger, draft, recordBalance);
      if ("duplicate" in result) return result;
      return this.finishCard(id, turn, answer, updatedAt, result);
    });
  }

  remove(id: string) {
    return this.transactions.run(() => {
      this.db.prepare("DELETE FROM assistant_conversation_settings WHERE conversation = ?").run(id);
      return this.db.prepare("DELETE FROM assistant_turns WHERE conversation = ?").run(id).changes > 0;
    });
  }
}
