import { randomUUID } from "node:crypto";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import type { AssistantState, Reading, Turn } from "@/shared/assistant";
import type { Clock, OwnerSession, SecretStore } from "../ports";
import type { SqliteDashboardDatabase } from "../persistence/sqlite-database";
import type { Access, Selection } from "./context";
import { parseCommand, type Command } from "./commands";
import { AssistantError, conflict } from "./errors";
import { FundingProposals } from "./funding";
import { askModel, configureModel, publicModels } from "./models";
import { createAssistantConversation, modelSummary } from "./query";
import { updateReports } from "./reports";

type Context = { view: string; funding: FundingProposals; busy: Set<string> };
type Authorize = () => Access | null;

function permitted(selection: Selection, accounts: Access["accounts"]) {
  return accounts === "all" || (selection.scope.kind === "accounts" && selection.scope.ids.length > 0 &&
    selection.scope.ids.every(id => accounts.includes(id)));
}

function shareableHistory({ result }: Turn) {
  if (result.kind === "scenario") return true;
  if (result.issue || result.total === null) return false;
  // 旧问答可能误标完整。没有市值或无法核对单价时，保留本机原件，跳过该轮。
  return result.kind !== "holdings" || result.positions.every(position =>
    position.value !== null && (position.symbol === null || position.price !== null));
}

function localAnswer({ result, selection }: Reading) {
  const money = (amount: string | null) => amount === null ? "暂无可比数据" : amount + " " + selection.currency;
  if (result.kind === "scenario") return "试算后总资产 " + money(result.after) + "，变化 " + money(result.impact) + "。";
  const issue = result.issue;
  if (issue === "missing-rate" || issue === "funding-rate") return "缺少所选日期的汇率，请补齐汇率或改用账本原币。";
  if (issue === "missing-price") return "部分持仓暂无可靠报价，请补齐价格后重试。本轮未请求模型。";
  if (issue === "empty") return "所选范围暂无记录，请核对账户和日期。";
  if (issue === "stale") return "部分账户尚未更新，请先刷新资产再查询。";
  if (issue) return result.kind === "performance" ? "账本依据不完整，请到收益页核对期初、纳入范围和估值。" :
    "缺少完整估值，请核对所选账户的价格和日期。";
  if (result.kind === "performance") return "期末资产 " + money(result.total) + "，期间盈亏 " + money(result.profit) + "。";
  if (result.kind === "trend") return "期初资产 " + money(result.opening) + "，期末资产 " + money(result.total) + "。";
  return "当前总资产 " + money(result.total) + "。";
}

export class AssistantService {
  private readonly contexts = new WeakMap<OwnerSession, Context>();
  constructor(private readonly db: SqliteDashboardDatabase, private readonly secrets: SecretStore, private readonly clock: Clock) {}

  private context(session: OwnerSession) {
    let context = this.contexts.get(session);
    if (!context) {
      context = { view: randomUUID(), funding: new FundingProposals(), busy: new Set() };
      this.contexts.set(session, context);
    }
    return context;
  }

  updateReports() { updateReports(this.db.assistant, this.clock.now()); }

  async state(authorize: Authorize): Promise<AssistantState> {
    const access = authorize();
    if (!access) throw new AssistantError("请重新登录", 401);
    const sources = await this.db.listSources();
    const current = authorize();
    if (!current || current.session !== access.session) throw new AssistantError("请重新登录", 401);
    const { accounts } = current;
    const store = this.db.assistant;
    const full = accounts === "all";
    return {
      view: this.context(current.session).view, today: shanghaiDay(this.clock.now()),
      accounts: sources.filter(s => full || accounts.includes(s.id)).map(s => ({ id: s.id, name: assetSourceDisplayName(s) })),
      models: full ? publicModels(store) : [],
      // 原始问答可能提到其他账户。受限授权只能查询，不能读写所有者对话。
      turns: full ? store.turns() : [],
      reports: full ? store.reports() : { frequency: "off", currency: "USD" },
      bulletins: full ? store.bulletins() : [],
    };
  }

  async execute(input: unknown, authorize: Authorize, signal: AbortSignal) {
    const command = parseCommand(input);
    const access = authorize();
    if (!access) throw new AssistantError("请重新登录", 401);
    const context = this.context(access.session);
    if (context.view !== command.view) throw new AssistantError("登录会话已变化，请重新打开助手。", 403);
    const check = (selection?: Selection) => {
      const active = authorize();
      if (signal.aborted || !active || active.session !== access.session) throw new AssistantError("登录已失效，请重新登录。", 401);
      if (selection ? !permitted(selection, active.accounts) : active.accounts !== "all") {
        throw new AssistantError("未授权操作此范围。", 403);
      }
    };
    const store = this.db.assistant;
    if (command.action === "query" || command.action === "send") {
      const query = createAssistantConversation({ databasePath: store.path, now: () => this.clock.now(), authorize });
      const { summary, ...reading } = query(command.kind, command.selection);
      const recheck = () => check(command.action === "query" ? reading.selection : undefined);
      recheck();
      if (command.action === "query") return reading;
      if (context.busy.has(command.thread)) throw new AssistantError("这段会话仍在生成，请稍后再试。", 409);
      context.busy.add(command.thread);
      try {
        return await this.send(command, reading, summary, recheck, signal);
      } finally {
        context.busy.delete(command.thread);
      }
    }
    check();
    switch (command.action) {
      case "configure":
      case "removeModel":
        await configureModel({ store, secrets: this.secrets, check }, command);
        break;
      case "propose":
        return context.funding.propose(command.funding, this.clock.now());
      case "confirm":
        return context.funding.confirm(command.id, this.clock.now(), this.db);
      case "reports":
        store.configureReports(command.reports);
        this.updateReports();
        break;
    }
    return this.state(authorize);
  }

  private async send(
    command: Extract<Command, { action: "send" }>, reading: Reading, summary: string, check: () => void, signal: AbortSignal,
  ): Promise<Turn> {
    const { thread, question, model } = command;
    const store = this.db.assistant;
    const service = model ? store.models().find(m => m.id === model) : null;
    if (model && !service) conflict();
    const at = this.clock.now().toISOString();
    const { result, selection } = reading;
    let answer = localAnswer(reading);
    let warning: string | undefined;
    const incomplete = result.kind !== "scenario" && result.issue;
    if (service && !incomplete) {
      // 授权仅用于这次请求。只传同一范围的聚合摘要，永不回传历史问答原文。
      const history = command.includeHistory ? store.history(thread)
        .filter(turn => shareableHistory(turn) &&
          JSON.stringify(turn.selection.scope) === JSON.stringify(selection.scope))
        .map(turn => modelSummary(turn.selection, turn.result)) : [];
      try {
        answer = await askModel({ store, secrets: this.secrets, check }, service, summary, history,
          command.includeQuestion ? question : null, signal);
      } catch (error) {
        if (!(error instanceof AssistantError) || error.status === 409) throw error;
        warning = error.message + " 已保留本机计算结果。";
      }
    }
    check();
    if (service && !store.models().some(m => m.id === model)) conflict();
    const turn: Turn = { id: randomUUID(), thread, at, question, ...reading, answer, model,
      modelName: service && !incomplete && !warning ? service.name : "本机计算", ...(warning && { warning }) };
    store.append(turn, summary);
    return turn;
  }
}
