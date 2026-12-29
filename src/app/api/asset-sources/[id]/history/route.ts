import { withOwner } from "@/server/http/owner-route";

export const dynamic = "force-dynamic";

export const GET = withOwner(async (services, _request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const history = await services.assetSourceDetails.readSourceHistory({ sourceId: id });
  if (history === null) {
    return Response.json({ error: "资产来源不存在" }, { status: 404 });
  }
  return Response.json({ history }, { headers: { "Cache-Control": "no-store" } });
});
