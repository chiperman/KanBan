import { ownerWrite } from "@/server/http/owner-route";
import { updateAssetCardLayout } from "@/server/asset-cards";

export const dynamic = "force-dynamic";

export const PUT = ownerWrite(async (services, request) => {
  try {
    const cards = updateAssetCardLayout(
      await services.assetCards.list(),
      await request.json(),
    );
    await services.assetCards.replaceAll(cards);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "布局数据格式无效" },
      { status: 400 },
    );
  }

  return Response.json({ ok: true });
});
