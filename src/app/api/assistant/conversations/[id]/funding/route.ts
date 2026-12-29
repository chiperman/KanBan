import { decision, decideRecord } from "@/server/assistant/decision";
import { AssistantError, assistantResponse, readBody } from "@/server/assistant/errors";
import { ownerWrite } from "@/server/http/owner-route";
import { InvestmentBookCommandError, isInvestmentBookValuationConflict } from "@/server/investment-book-errors";

// 模型没有此入口。只有所有者点击卡片才会发起独立请求。
export const POST = ownerWrite(async (services, request, context: { params: Promise<{ id: string }> }) => {
  try {
    const input = decision.safeParse(await readBody(request));
    if (!input.success) throw new AssistantError("请检查账本、日期和记账内容。");
    const { id } = await context.params;
    const at = services.clock.now().toISOString();
    const data = input.data;
    const result = data.action === "cancel" ? services.assistant.cancelFunding(id, data.answerId, at)
      : await services.assistant.resolveFunding(id, data.answerId, at, (ledger, draft, recordBalance) =>
          decideRecord(data, at, ledger, draft, recordBalance));
    return Response.json({ ok: true, ...result });
  } catch (error) {
    if (isInvestmentBookValuationConflict(error))
      return Response.json({ error:"当天有冲突的估值，请到收益页选择采用的金额。此处未保存。" }, { status:400 });
    if (InvestmentBookCommandError.is(error)) return Response.json({ error: error.message }, { status: 400 });
    return assistantResponse(error);
  }
});
