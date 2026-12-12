import { isInvestmentBookValuationConflict } from "@/server/investment-book-errors";
import {
  executeAssetSourceDelete,
  executeAssetSourcePatch,
  isAssetSourceCommandInputError,
  parseAssetSourceCommandBody,
} from "@/server/asset-source-commands";
import { sourceWrite } from "./source-write";

export const dynamic = "force-dynamic";

export const PATCH = sourceWrite(async (services, request, source) => {
  if (!source) return Response.json({ error: "资产来源不存在" }, { status: 404 });
  const body = parseAssetSourceCommandBody(await request.json().catch(() => null));

  try {
    if (!await executeAssetSourcePatch({ id: source.id, services, source }, body)) {
      return Response.json({ error: "来源操作无效" }, { status: 400 });
    }
  } catch (error) {
    if (isInvestmentBookValuationConflict(error)) {
      return Response.json({ error: error.message, valuationConflicts: error.conflicts }, { status: 409 });
    }
    return Response.json(
      { error: error instanceof Error ? error.message : "来源操作失败" },
      {
        status:
          isAssetSourceCommandInputError(error)
            ? 400
            : 500,
      },
    );
  }
  return Response.json({ ok: true });
});

export const DELETE = sourceWrite(async (services, request, source) => {
  if (!source) return Response.json({ error: "资产来源不存在" }, { status: 404 });
  const body = parseAssetSourceCommandBody(await request.json().catch(() => null));
  try {
    const result = await executeAssetSourceDelete({ id: source.id, services, source }, body);
    return Response.json({
      ok: true,
      ...(typeof result === "object" && result.cleanupPending
        ? { cleanupPending: true }
        : {}),
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "永久删除失败" },
      { status: isAssetSourceCommandInputError(error) ? 400 : 500 },
    );
  }
});
