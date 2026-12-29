import { withOwner } from "@/server/http/owner-route";
import { assistantResponse } from "@/server/assistant/errors";
import { listReferences } from "@/server/assistant/references";

export const GET = withOwner(async services => {
  try {
    return Response.json({ items: await listReferences(services) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return assistantResponse(error); }
});
