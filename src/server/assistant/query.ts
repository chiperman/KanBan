import { DatabaseSync } from "node:sqlite";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { SqliteDashboardReadModel } from "../persistence/sqlite-read-model";
import { SqliteTransactionStore } from "../persistence/sqlite-transaction-store";
import { AssistantQueryError, selectionFor, type Access, type Selection } from "./context";
import { currentAssets } from "./current";

type Dependencies = {
  databasePath: string;
  now(): Date;
  authorize(): Access | null;
};

// 每个会话各自持有条件。范围和授权由服务端、用户选择提供，模型只能选择已有的查询动作。
export function createAssistantConversation({ databasePath, now, authorize }: Dependencies) {
  let previous: Selection | undefined;
  let owner: { id: string; login: number } | undefined;
  return function query(kind: unknown, userSelection: unknown = {}) {
    const prior = previous;
    previous = undefined;
    try {
      const access = authorize();
      const session = access?.session;
      if (!access || !session?.ownerId || !Number.isFinite(session.authenticatedAt.getTime()) ||
          (owner && (session.ownerId !== owner.id || session.authenticatedAt.getTime() !== owner.login))) {
        throw new AssistantQueryError("请重新登录并新建会话");
      }
      owner ??= { id: session.ownerId, login: session.authenticatedAt.getTime() };
      if (kind !== "overview" && kind !== "holdings" && kind !== "scenario") {
        throw new AssistantQueryError("不支持此查询操作");
      }
      const today = shanghaiDay(now());
      const selection = selectionFor(prior, userSelection, today, access);
      const db = new DatabaseSync(databasePath, { readOnly: true });
      try {
        const result = new SqliteTransactionStore(db, null).read(() =>
          currentAssets(new SqliteDashboardReadModel(db), kind, selection, today));
        // 模型只接收显式列出的聚合标量，不转发原始输入、账户、持仓或错误。
        const { start, end, currency } = selection;
        const summary = JSON.stringify({
          kind, start, end, currency, scope: selection.scope.kind, total: result.total,
          ...(result.kind === "scenario" ? {
            changePercent: result.changePercent, impact: result.impact, after: result.after,
          } : { issue: result.issue }),
        });
        previous = selection;
        return { selection: structuredClone(selection), result, summary };
      } finally {
        db.close();
      }
    } catch (error) {
      if (error instanceof AssistantQueryError) throw error;
      throw new AssistantQueryError("无法读取本机资产，请检查数据后重试");
    }
  };
}
