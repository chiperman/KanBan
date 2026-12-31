import { getServices } from "@/server/composition";
import { readCookie } from "@/server/auth/cookies";
import { rejectCrossOrigin } from "@/server/auth/request-origin";
import { lookupSession, onSessionInvalidated, SESSION_COOKIE } from "@/server/auth/session";
import { AssistantError, readBody } from "@/server/assistant/errors";
import { AssistantQueryError } from "@/server/assistant/context";

export const dynamic = "force-dynamic";

async function handle(request: Request) {
  const rejected = rejectCrossOrigin(request);
  if (rejected) return rejected;
  const headers = { "Cache-Control": "private, no-store" };
  const token = readCookie(request, SESSION_COOKIE);
  const locked = () => Response.json({ error: "请重新登录" }, { status: 401, headers });
  if (!token) return locked();
  const { assistant, clock } = getServices();
  const session = lookupSession(token, clock.now());
  if (!session) return locked();
  if (!assistant) return Response.json({ error: "本机助手服务尚未就绪" }, { status: 503, headers });
  // 看板只有一个所有者。范围来自本次选择，权限来自逐轮校验的服务端登录，不能从请求体授予。
  const authorize = () => lookupSession(token, clock.now()) === session ? { session, accounts: "all" as const } : null;
  const abort = new AbortController();
  const unsubscribe = onSessionInvalidated(token, () => abort.abort());
  try {
    const result = request.method === "GET" ? await assistant.state(authorize) :
      await assistant.execute(await readBody(request), authorize, AbortSignal.any([request.signal, abort.signal]));
    return authorize() ? Response.json(result, { headers }) : locked();
  } catch (error) {
    if (!authorize()) return locked();
    const known = error instanceof AssistantError || error instanceof AssistantQueryError;
    return Response.json({ error: known ? error.message : "暂时无法确认操作结果，请重新打开助手核对。" },
      { status: error instanceof AssistantError ? error.status : known ? 400 : 500, headers });
  } finally {
    unsubscribe();
  }
}

export const GET = handle;
export const POST = handle;
