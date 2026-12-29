import { z } from "zod";
import { ownerWrite, withOwner } from "@/server/http/owner-route";
import { checkBulletins } from "@/server/assistant/bulletins";
import { AssistantError, assistantResponse, readBody } from "@/server/assistant/errors";
import { monitoringEnabled } from "@/shared/assistant-profile";
import type { AppServices } from "@/server/app-services";

const operation = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("check"), list: z.boolean() }),
  z.strictObject({ action: z.literal("seen"), ids: z.array(z.string().max(80)).max(100) }),
]);
function respond(store: AppServices["assistant"], list = false) {
  return Response.json(
    { enabled: monitoringEnabled(store.profile()), unread: store.unread(), ...(list && { items: store.bulletins() }) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const GET = withOwner((services) => respond(services.assistant));
export const POST = ownerWrite(async (services, request) => {
  try {
    const input = operation.safeParse(await readBody(request));
    if (!input.success) throw new AssistantError("无法确认要查看的提醒。");
    if (input.data.action === "seen") services.assistant.markSeen(input.data.ids);
    else await checkBulletins(services);
    return respond(services.assistant, input.data.action === "seen" || input.data.list);
  } catch (error) {
    return assistantResponse(error);
  }
});
