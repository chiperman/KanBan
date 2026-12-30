import { isCalendarDay } from "@/shared/guards";
import { getServices } from "@/server/composition";
import { readPortfolio, readRelatedViews } from "@/server/portfolio";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const services = getServices();
  const session = await services.auth.currentSession();
  if (!session) return Response.json({ error: "需要所有者身份" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const view = params.get("view");
  const headers = { "Cache-Control": "no-store" };
  if (view === "refresh") {
    return Response.json(await readPortfolio(services, session, "both", Object.fromEntries(params)), { headers });
  }
  if (view !== "overview" && view !== "performance" && view !== "both" && view !== "details") {
    return Response.json({ error: "无效的页面" }, { status: 400 });
  }
  const before = params.get("before");
  const result = await readRelatedViews(services, session, view, {
    before: isCalendarDay(before) ? before : undefined,
    calendar: params.get("calendar") === "1",
  });
  return Response.json(result, { headers });
}
