import { ownerWrite } from "@/server/http/owner-route";
import { parseCashflowFields } from "../input";

export const dynamic = "force-dynamic";

export const PATCH = ownerWrite(async (
  services,
  request,
  { params }: { params: Promise<{ id: string }> },
) => {
  if (services.investmentBooks) return Response.json({ error: "资金记账已统一到三本账，请到投资账本中选择账本操作" }, { status: 409 });
  const input = parseCashflowFields(await request.json().catch(() => null));
  if (!input) return Response.json({ error: "资金记录格式无效" }, { status: 400 });
  const { id } = await params;
  try {
    return Response.json({
      cashflow: await services.investmentCashflows.update(id, input),
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "资金记录更新失败" },
      { status: 400 },
    );
  }
});

export const DELETE = ownerWrite(async (
  services,
  request,
  { params }: { params: Promise<{ id: string }> },
) => {
  if (services.investmentBooks) return Response.json({ error: "资金记账已统一到三本账，请到投资账本中选择账本操作" }, { status: 409 });
  const body = (await request.json().catch(() => null)) as {
    confirmation?: unknown;
  } | null;
  if (body?.confirmation !== "DELETE_CASHFLOW") {
    return Response.json({ error: "必须明确确认删除资金记录" }, { status: 400 });
  }
  const { id } = await params;
  try {
    await services.investmentCashflows.delete(id);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "资金记录删除失败" },
      { status: 400 },
    );
  }
});
