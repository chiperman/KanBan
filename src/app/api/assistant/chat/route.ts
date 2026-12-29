import { ownerWrite } from "@/server/http/owner-route";
import { readCookie } from "@/server/auth/cookies";
import { SESSION_COOKIE } from "@/server/auth/session";
import { chatResponse } from "@/server/assistant/chat";
import { assistantResponse, readBody } from "@/server/assistant/errors";

export const runtime = "nodejs";

export const POST = ownerWrite(async (services, request) => {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return Response.json({ error: "请重新登录。" }, { status: 401 });
  try { return await chatResponse(services, await readBody(request), token, request.signal); }
  catch (error) { return assistantResponse(error); }
});
