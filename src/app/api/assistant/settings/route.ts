import { ownerWrite, withOwner } from "@/server/http/owner-route";
import { assistantResponse, readBody } from "@/server/assistant/errors";
import { clearSettings, publicSettings, saveSettings } from "@/server/assistant/settings";
import { toolShortcuts } from "@/server/assistant/tools";

export const GET = withOwner(services => {
  try { return Response.json({ providers: publicSettings(services), shortcuts: toolShortcuts }); }
  catch (error) { return assistantResponse(error); }
});

export const PUT = ownerWrite(async (services, request) => {
  try { return Response.json(await saveSettings(services, await readBody(request))); }
  catch (error) { return assistantResponse(error); }
});

export const DELETE = ownerWrite(async (services, request) => {
  try { return Response.json(await clearSettings(services, await readBody(request))); }
  catch (error) { return assistantResponse(error); }
});
