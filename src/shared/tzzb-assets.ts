import { z } from "zod";

const text = z.string().nullable();
const holding = z.object({
  code: z.string(), name: text, currency: text, date: text, quantity: text, value: text, price: text,
});
const balance = z.object({
  confirmed: z.boolean(), readAt: z.number(), uploaded: text, date: text, currency: text, total: text, cash: text,
  available: text, market: text, liability: text, holdings: z.array(holding).nullable(), partial: z.boolean(),
});
const account = z.object({
  key: z.uuid(), kind: z.string(), name: text,
  issue: z.enum(["missing", "unsupported", "failed", "mismatch", "older", "incomplete", "unlisted"]).nullable(),
  balance: balance.nullable(),
});
export const tzzbAssets = z.object({
  readAt: z.number(), issue: z.enum(["unsupported", "failed", "partial"]).nullable(), accounts: z.array(account),
});
export const storedAssets = tzzbAssets.extend({
  accounts: z.array(account.extend({ identity: z.string() })),
});

export type TzzbHolding = z.infer<typeof holding>;
export type TzzbBalance = z.infer<typeof balance>;
export type TzzbAccount = z.infer<typeof account>;
export type TzzbAssets = z.infer<typeof tzzbAssets>;
export type StoredAssets = z.infer<typeof storedAssets>;
