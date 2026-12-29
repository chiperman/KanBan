import { ownerWrite, withOwner } from "@/server/http/owner-route";
import { z } from "zod";
import { AssistantError, assistantResponse, readBody } from "@/server/assistant/errors";

type Context = { params: Promise<{ id: string }> };

function missing() {
  return Response.json({ error: "这段会话不存在或已删除，请返回会话列表。" }, { status: 404 });
}

export const GET = withOwner(async (services, _request: Request, context: Context) => {
  try {
    const conversation = services.assistant.read((await context.params).id);
    return conversation ? Response.json({ conversation }) : missing();
  } catch (error) { return assistantResponse(error); }
});

const edit = z.union([
  z.strictObject({ title: z.string().trim().min(1).max(60).nullable() }),
  z.strictObject({ pinned: z.boolean() }),
  z.strictObject({ archived: z.boolean() }),
]);

export const PATCH = ownerWrite(async (services, request, context: Context) => {
  try {
    const input = edit.safeParse(await readBody(request));
    if (!input.success) throw new AssistantError("请检查会话操作，标题限 60 字以内。");
    const settings = services.assistant.updateConversation((await context.params).id, input.data);
    return settings ? Response.json({ settings }) : missing();
  } catch (error) { return assistantResponse(error); }
});

export const DELETE = ownerWrite(async (services, _request, context: Context) => {
  try {
    return services.assistant.remove((await context.params).id) ? new Response(null, { status: 204 }) : missing();
  } catch (error) { return assistantResponse(error); }
});
