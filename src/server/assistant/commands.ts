import { z } from "zod";
import { AssistantError } from "./errors";

const id = z.uuid();
const currency = z.enum(["USD", "CNY", "HKD"]);
const book = z.enum(["us-stocks", "a-shares", "crypto"]);
const text = (limit: number) => z.string().trim().min(1).max(limit).regex(/^[^\p{C}]+$/u);
const base = { view: id };
const reading = {
  ...base, kind: z.enum(["overview", "holdings", "scenario", "performance", "trend"]),
  // 日期、账户、试算和授权由统一查询入口校验，HTTP 不允许省略选择。
  selection: z.record(z.string(), z.unknown()),
};
const commands = z.discriminatedUnion("action", [
  z.strictObject({ ...reading, action: z.literal("query") }),
  z.strictObject({
    ...reading, action: z.literal("send"), thread: id, model: id.nullable(), question: z.string().trim().min(1).max(4000),
    includeHistory: z.boolean(), includeQuestion: z.boolean(),
  }),
  z.strictObject({ ...base, action: z.literal("configure"), model: z.strictObject({
    id: id.optional(), name: text(48), baseURL: text(1024), model: text(256), temperature: z.number().min(0).max(2),
    apiKey: z.string().trim().regex(/^[!-~]{1,4096}$/).nullable().optional(),
  }) }),
  z.strictObject({ ...base, action: z.literal("removeModel"), id }),
  z.strictObject({ ...base, action: z.literal("propose"), funding: z.strictObject({
    book, day: z.string(), kind: z.enum(["deposit", "withdrawal"]), amount: z.string(), currency: z.enum(["USD", "CNY"]),
  }) }),
  z.strictObject({ ...base, action: z.literal("confirm"), id }),
  z.strictObject({ ...base, action: z.literal("reports"), reports: z.strictObject({
    frequency: z.enum(["off", "daily", "weekly", "both"]), currency,
  }) }),
]);

export type Command = z.infer<typeof commands>;
export function parseCommand(input: unknown) {
  const result = commands.safeParse(input);
  if (!result.success) throw new AssistantError("请检查操作、账户范围及填写的参数。");
  return result.data;
}
