import { isInvestmentBookId, type InvestmentBookId } from "@/domain/source-investment-book";
import type { ReportingCurrency } from "@/domain/valuation";
import type { OwnerSession } from "@/server/ports";
import { isCalendarDay, isRecord } from "@/shared/guards";

export type Access = { session: OwnerSession; accounts: "all" | readonly string[] };
type Scope = { kind: "all" } | { kind: "accounts"; ids: string[] } | { kind: "book"; id: InvestmentBookId };
export type Selection = {
  scope: Scope;
  start: string;
  end: string;
  currency: ReportingCurrency;
  trial: { symbol: string; changePercent: number } | null;
};

export class AssistantQueryError extends Error {}

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return isRecord(value) && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).every(key => keys.includes(key) && value[key] !== undefined);
}

function parseScope(value: unknown): Scope {
  if (exact(value, ["kind"]) && value.kind === "all") return { kind: "all" };
  if (exact(value, ["kind", "id"]) && value.kind === "book" && isInvestmentBookId(value.id)) {
    return { kind: "book", id: value.id };
  }
  if (exact(value, ["kind", "ids"]) && value.kind === "accounts" && Array.isArray(value.ids)) {
    const ids = Array.from(value.ids);
    if (ids.length && new Set(ids).size === ids.length &&
        ids.every(id => typeof id === "string" && id.trim() && id === id.trim())) {
      return { kind: "accounts", ids };
    }
  }
  throw new AssistantQueryError("请明确选择可查询的账户或账本");
}

function parseTrial(value: unknown): Selection["trial"] {
  if (value === null) return null;
  if (exact(value, ["symbol", "changePercent"])) {
    const { symbol, changePercent } = value;
    if (typeof symbol === "string" && symbol.trim() && typeof changePercent === "number" &&
        Number.isFinite(changePercent) && changePercent >= -100 && Number(changePercent.toFixed(4)) === changePercent) {
      return { symbol: symbol.trim().toUpperCase(), changePercent };
    }
  }
  throw new AssistantQueryError("请核对试算标的和涨跌幅");
}

export function selectionFor(previous: Selection | undefined, patch: unknown, today: string, access: Access): Selection {
  if (!exact(patch, ["scope", "start", "end", "currency", "trial"])) throw new AssistantQueryError("查询条件无效");
  const { scope: raw, start, end, currency, trial } = { trial: null, ...previous, ...patch };
  const scope = parseScope(raw);
  if (access.accounts !== "all" && (scope.kind !== "accounts" || !Array.isArray(access.accounts) ||
      scope.ids.some(id => !access.accounts.includes(id)))) {
    throw new AssistantQueryError("未授权查询此范围");
  }
  if (!isCalendarDay(start) || !isCalendarDay(end) || start < "1900-01-01" || start > end || end > today) {
    throw new AssistantQueryError("请选择有效的上海日期范围");
  }
  if (currency !== "USD" && currency !== "CNY" && currency !== "HKD") throw new AssistantQueryError("计价货币无效");
  return { scope, start, end, currency, trial: parseTrial(trial) };
}
