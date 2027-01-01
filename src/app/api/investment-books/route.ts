import { InvalidManualAssetRecordError } from "@/domain/manual-asset-records";
import { investmentBook } from "@/domain/investment-books";
import { ownerWrite, withOwner } from "@/server/http/owner-route";
import { InvestmentBookCommandError, isInvestmentBookValuationConflict, parseInvestmentBookCommandInput } from "@/server/investment-book-errors";

export const dynamic = "force-dynamic";

export const GET = withOwner(async services => {
  if (!services.investmentBooks) return Response.json({ error: "账本服务不可用" }, { status: 503 });
  return Response.json({ state: await services.investmentBooks.readInvestmentBooks() }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = ownerWrite(async (services, request) => {
  const store = services.investmentBooks;
  if (!store) return Response.json({ error: "账本服务不可用" }, { status: 503 });
  const body = await request.json().catch(() => null);
  try {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new InvestmentBookCommandError("账本操作无效");
    const book = parseInvestmentBookCommandInput(() => investmentBook(body.bookId));
    const capturedAt = services.clock.now().toISOString();
    switch (body.action) {
      case "save":
        await store.saveBookRecord(book.id, body.record, capturedAt, body.valuationChoices);
        break;
      case "void":
        if (typeof body.id !== "string" || body.confirmation !== "VOID_RECORD") throw new InvestmentBookCommandError("请明确确认作废记录");
        await store.voidBookRecord(book.id, body.id, body.previous, capturedAt);
        break;
      case "import":
        await store.importBookHistory(book.id, body.history, capturedAt, body.valuationChoices);
        break;
      case "member": {
        const { sourceId, fromDay, toDay, previous } = body;
        await store.confirmBookMember({ bookId: book.id, sourceId, fromDay, toDay, previous }, capturedAt);
        break;
      }
      case "resolve":
        if (typeof body.cashflowId !== "string" || (body.recordId !== null && typeof body.recordId !== "string")) throw new InvestmentBookCommandError("旧资金关联无效");
        await store.resolveLegacyCashflow(book.id, body.cashflowId, body.recordId, body.previous);
        break;
      case "asset": {
        if (book.automatic) throw new InvestmentBookCommandError("请通过当天资产金额记录整本账的总额");
        if (typeof body.sourceId !== "string") throw new InvestmentBookCommandError("资产来源无效");
        await store.saveManualAsset({
          entry: "book", sourceId: body.sourceId, value: body, previous: body.previous, capturedAt, choices: body.valuationChoices,
        });
        break;
      }
      default: throw new InvestmentBookCommandError("账本操作无效");
    }
    return Response.json({ ok: true });
  } catch (error) {
    if (isInvestmentBookValuationConflict(error)) {
      return Response.json({ error: error.message, valuationConflicts: error.conflicts }, { status: 409 });
    }
    const rejected = InvestmentBookCommandError.is(error) || error instanceof InvalidManualAssetRecordError;
    return Response.json(
      { error: rejected ? error.message : "尚未确认账本保存结果，请先核对最新记录" },
      { status: rejected ? 400 : 500 },
    );
  }
});
