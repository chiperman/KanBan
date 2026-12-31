import { accountPortfolio } from "@/domain/account-portfolio";
import { z } from "zod";

export const rejection = z.enum(["absent", "duplicate", "purpose", "hints", "schema"]);
const text = z.string().nullable();
const holding = z.object({
  defaulted: z.boolean().optional(),
  code: z.string(), name: text, currency: text, date: text, quantity: text, value: text, price: text,
});
const balance = z.object({
  defaulted: z.boolean().optional(),
  confirmed: z.boolean(), readAt: z.number(), uploaded: text, date: text, currency: text, total: text, cash: text,
  available: text, market: text, liability: text, holdings: z.array(holding).nullable(), partial: z.boolean(),
});
export const localFundingChoice = z.object({
  fromDay: z.iso.date(), bookId: z.enum(["us-stocks", "a-shares", "crypto"]),
  candidates: z.array(z.string().min(1).max(10000)).min(1), linked: z.string().nullable(),
}).strict();
export type LocalFundingChoice = z.infer<typeof localFundingChoice>;
const dailyValue = z.object({ amount: z.string(), currency: z.string() });
const account = z.object({
  portfolio: accountPortfolio.optional(),
  ranges: z.array(z.object({
    bookId: z.enum(["us-stocks", "a-shares", "crypto"]), fromDay: z.iso.date(), toDay: z.iso.date().nullable(),
    funding: localFundingChoice.optional(),
    initial: dailyValue.optional(), values: z.record(z.iso.date(), dailyValue),
  })).optional(),
  key: z.uuid(), kind: z.string(), name: text,
  issue: z.enum(["missing", "unsupported", "failed", "mismatch", "conflict", "older", "incomplete", "unlisted", ...rejection.options]).nullable(),
  balance: balance.nullable(),
});
export const tzzbAssets = z.object({
  readAt: z.number(), issue: z.enum(["unsupported", "failed", "partial", "scope", "format", ...rejection.options]).nullable(), accounts: z.array(account),
});
export const storedAssets = tzzbAssets.extend({
  accounts: z.array(account.extend({ identity: z.string() })),
});

export type TzzbHolding = z.infer<typeof holding>;
export type TzzbBalance = z.infer<typeof balance>;
export type TzzbAccount = z.infer<typeof account>;
export type TzzbAssets = z.infer<typeof tzzbAssets>;
export type StoredAssets = z.infer<typeof storedAssets>;
