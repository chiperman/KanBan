import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ownerWrite, withOwner } from "@/server/http/owner-route";
import { AssistantError, assistantResponse, readBody } from "@/server/assistant/errors";

const percent = z.number().min(0.01).max(100).multipleOf(0.01).nullable();
const schema = z.strictObject({
  version: z.uuid().nullable(),
  preferences: z.string().trim().max(600),
  currency: z.enum(["USD", "CNY", "HKD"]),
  reports: z.enum(["off", "daily", "weekly", "both"]),
  concentration: percent,
  loss: percent,
});
export const GET = withOwner((services) => Response.json({ profile: services.assistant.profile() }));
export const PUT = ownerWrite(async (services, request) => {
  try {
    const input = schema.safeParse(await readBody(request));
    if (!input.success) throw new AssistantError("请核对偏好和提醒线。百分比应为 0.01 到 100，最多两位小数。");
    const profile = { ...input.data, version: randomUUID() };
    if (input.data.version !== services.assistant.profile().version)
      throw new AssistantError("偏好已在其他页面更改，请重新加载后核对。", 409);
    services.assistant.saveProfile(input.data.version, profile);
    return Response.json({ profile });
  } catch (error) {
    return assistantResponse(error);
  }
});
