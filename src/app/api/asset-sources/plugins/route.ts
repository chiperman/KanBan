import { withOwner } from "@/server/http/owner-route";
export const dynamic = "force-dynamic";
export const GET = withOwner((services) => {
  return Response.json({ providers: services.assetSourcePlugins?.descriptions() ?? [] });
});
