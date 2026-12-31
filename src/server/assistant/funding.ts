import { randomUUID } from "node:crypto";
import { investmentBook, type InvestmentBookStore } from "@/domain/investment-books";
import { parseSourceInvestmentRecordInput } from "@/domain/source-investment-records";
import type { Funding, Proposal } from "@/shared/assistant";
import { InvestmentBookCommandError } from "../investment-book-errors";
import { AssistantError } from "./errors";

// 草案只留在发起会话内。重试始终使用同一账本记录 ID，由主线账本事务核对事实和去重。
export class FundingProposals {
  private readonly drafts = new Map<string, { proposal: Proposal; expires: number }>();

  propose(funding: Funding, now: Date) {
    const id = randomUUID();
    if (investmentBook(funding.book).currency !== funding.currency) throw new AssistantError("请选择账本原币。");
    try { parseSourceInvestmentRecordInput({ ...funding, id }, now.toISOString()); }
    catch { throw new AssistantError("请核对记账日期和正数金额，日期不能晚于今天。"); }
    for (const [key, draft] of this.drafts) if (draft.expires <= now.getTime()) this.drafts.delete(key);
    if (this.drafts.size >= 100) throw new AssistantError("未过期的记账请求过多，请稍后再试。");
    const proposal = { ...funding, id };
    this.drafts.set(id, { proposal, expires: now.getTime() + 10 * 60_000 });
    return { ...proposal };
  }

  async confirm(id: string, now: Date, ledger: InvestmentBookStore) {
    const draft = this.drafts.get(id);
    if (!draft || draft.expires <= now.getTime()) throw new AssistantError("记账确认已失效，请重新核对草案。", 409);
    const { book, ...record } = draft.proposal;
    try {
      await ledger.saveBookRecord(book, record, now.toISOString());
    } catch (error) {
      if (InvestmentBookCommandError.is(error)) throw new AssistantError(error.message, 409);
      throw new AssistantError("暂时无法确认是否已记账，请核对账本或重试同一笔确认。", 500);
    }
    return { id };
  }
}
