import { startLongbridgeOAuth } from "@/app/api/asset-sources/longbridge/oauth/start-authorization";
import { sourceWrite } from "../../../source-write";

export const dynamic = "force-dynamic";

export const POST = sourceWrite(async (services, request, source) => {
  if (source?.kind !== "longbridge") {
    return Response.json({ error: "只有长桥来源可使用 OAuth 重新授权" }, { status: 400 });
  }
  return startLongbridgeOAuth(services, request, source);
});
