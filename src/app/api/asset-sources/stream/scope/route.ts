import { readCookie } from "@/server/auth/cookies";
import { SESSION_COOKIE } from "@/server/auth/session";
import { getServices } from "@/server/composition";
import { longbridgeQuoteScope } from "@/server/longbridge-quote-scope";

export async function GET(request: Request) {
  const services = getServices();
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || !(await services.auth.currentSession())) {
    return Response.json({ error: "需要所有者身份" }, { status: 401 });
  }
  const { scope, version } = await longbridgeQuoteScope(services, token);
  if (version !== services.assetSources.version?.()) {
    return Response.json({ error: "行情范围已改变" }, { status: 409 });
  }
  return Response.json(scope, { headers: { "Cache-Control": "no-store" } });
}
