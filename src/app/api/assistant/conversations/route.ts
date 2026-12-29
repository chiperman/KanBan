import { ownerWrite, withOwner } from "@/server/http/owner-route";
import { isRecord } from "@/shared/guards";
import { assistantResponse, readBody, AssistantError } from "@/server/assistant/errors";

export const GET = withOwner(services => {
  try { return Response.json({ conversations: services.assistant.list() }); }
  catch (error) { return assistantResponse(error); }
});

// 搜索内容可能含个人资产信息，不放入请求 URL。
export const POST = ownerWrite(async (services, request) => {
  try {
    const body = await readBody(request);
    if (!isRecord(body) || typeof body.query !== "string" || body.query.length > 500) throw new AssistantError("搜索内容过长。");
    return Response.json({ conversations: services.assistant.list(body.query.trim()) });
  } catch (error) { return assistantResponse(error); }
});
