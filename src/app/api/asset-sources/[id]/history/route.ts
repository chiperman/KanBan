import { getServices } from "@/server/composition";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const services = getServices();
  if (!(await services.auth.currentSession())) return Response.json({ error: "需要所有者身份" }, { status: 401 });

  const { id } = await params;
  const { sources, history } = await services.assetSourceDetails.readSourceDetail({ sourceId: id });
  if (!sources.some(source => source.id === id)) {
    return Response.json({ error: "资产来源不存在" }, { status: 404 });
  }
  return Response.json({ history }, { headers: { "Cache-Control": "no-store" } });
}
