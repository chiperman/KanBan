import { ownerWrite } from "@/server/http/owner-route";
import { assistantResponse, readBody } from "@/server/assistant/errors";
import { discoverModels } from "@/server/assistant/settings";

export const POST = ownerWrite(async (services, request) => {
  try { return Response.json(await discoverModels(services, await readBody(request), request.signal)); }
  catch (error) { return assistantResponse(error); }
});
