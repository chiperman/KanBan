import { DatabaseSync } from "node:sqlite";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { SQLITE_SCHEMA_VERSION } from "../persistence/contracts";
import { SqliteMetadataStore } from "../persistence/sqlite-metadata-store";
import { SqliteDashboardReadModel } from "../persistence/sqlite-read-model";
import { SqliteTransactionStore } from "../persistence/sqlite-transaction-store";
import { AssistantQueryError, selectionFor, type Access, type Selection } from "./context";
import { currentAssets } from "./current";
import { historicalAssets } from "./history";

type Dependencies = {
  databasePath: string;
  now(): Date;
  // 每轮重新查验登录和权限，返回 lookupSession 的原对象，禁止缓存或复制会话。
  authorize(): Access | null;
};

type Result = ReturnType<typeof currentAssets> | ReturnType<typeof historicalAssets>;

// 外发边界只接收已校验的日期、枚举和聚合数值。历史点、输入原文和账户信息留在本机。
export function modelSummary({ start, end, currency, scope }: Selection, result: Result) {
  const base = { kind: result.kind, start, end, currency, scope: scope.kind, total: result.total };
  switch (result.kind) {
    case "scenario":
      return JSON.stringify({ ...base, changePercent: result.changePercent, impact: result.impact, after: result.after });
    case "performance":
      return JSON.stringify({ ...base, issue: result.issue, profit: result.profit, returnRatio: result.returnRatio });
    case "trend":
      return JSON.stringify({ ...base, issue: result.issue, opening: result.opening });
    default:
      return JSON.stringify({ ...base, issue: result.issue });
  }
}

export function readAssistantSnapshot<T>(path: string, read: (db: DatabaseSync, model: SqliteDashboardReadModel) => T) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return new SqliteTransactionStore(db, null).read(() => {
      if (new SqliteMetadataStore(db).get("schema_version") !== String(SQLITE_SCHEMA_VERSION)) {
        throw new AssistantQueryError("数据库版本不匹配，请先核对主程序版本");
      }
      return read(db, new SqliteDashboardReadModel(db));
    });
  } finally {
    db.close();
  }
}

// 每个会话各自持有条件。范围和授权由服务端、用户选择提供，模型只能选择已有的查询动作。
export function createAssistantConversation({ databasePath, now, authorize }: Dependencies) {
  let previous: Selection | undefined;
  // 每次登录由服务端分配独立对象，续期沿用该对象。同一所有者可以在同一毫秒多次登录。
  let boundSession: Access["session"] | undefined;
  return function query(kind: unknown, userSelection: unknown = {}) {
    const prior = previous;
    previous = undefined;
    try {
      const access = authorize();
      const session = access?.session;
      if (!access || !session?.ownerId || !Number.isFinite(session.authenticatedAt.getTime()) ||
          (boundSession && session !== boundSession)) {
        throw new AssistantQueryError("请重新登录并新建会话");
      }
      boundSession ??= session;
      if (kind !== "overview" && kind !== "holdings" && kind !== "scenario" && kind !== "performance" && kind !== "trend") {
        throw new AssistantQueryError("不支持此查询操作");
      }
      const asOf = now();
      const today = shanghaiDay(asOf);
      const selection = selectionFor(prior, userSelection, today, access);
      const result = readAssistantSnapshot(databasePath, (db, read) =>
        kind === "performance" || kind === "trend"
          ? historicalAssets(db, read, kind, selection, { currentDay: today, now: asOf })
          : currentAssets(read, kind, selection, { currentDay: today, now: asOf }));
      const summary = modelSummary(selection, result);
      previous = selection;
      return { selection: structuredClone(selection), result, summary };
    } catch (error) {
      if (error instanceof AssistantQueryError) throw error;
      throw new AssistantQueryError("无法读取本机资产，请检查数据后重试");
    }
  };
}
