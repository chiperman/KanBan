import { withOwner } from "@/server/http/owner-route";

export const dynamic = "force-dynamic";

export const GET = withOwner(async (services, _request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const result = await services.assetSourceDetails.readSourceHistory({ sourceId: id });
  if (result === null) {
    return Response.json({ error: "资产来源不存在" }, { status: 404 });
  }
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
