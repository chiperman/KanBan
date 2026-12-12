import { ownerWrite, withOwner } from "@/server/http/owner-route";
import { parseCashflowFields } from "./input";

export const dynamic = "force-dynamic";

export const GET = withOwner(async (services) => {
  return Response.json({
    cashflows: await services.investmentCashflows.list(),
  });
});

export const POST = ownerWrite(async (services, request) => {
  if (services.investmentBooks) return Response.json({ error: "资金记账已统一到三本账，请到投资账本中选择账本操作" }, { status: 409 });
  const { kind, occurredAt, amount, currency, note = null } =
    parseCashflowFields(await request.json().catch(() => null)) ?? {};
  if (kind === undefined || occurredAt === undefined || amount === undefined || currency === undefined) {
    return Response.json({ error: "资金记录格式无效" }, { status: 400 });
  }
  const input = { kind, occurredAt, amount, currency, note };
  try {
    return Response.json(
      { cashflow: await services.investmentCashflows.create(input) },
      { status: 201 },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "资金记录保存失败" },
      { status: 400 },
    );
  }
});
