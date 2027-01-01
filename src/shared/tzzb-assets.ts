import { accountPortfolio } from "@/domain/account-portfolio";
import { z } from "zod";

export const rejection = z.enum(["absent", "duplicate", "purpose", "hints", "schema"]);
const text = z.string().nullable();
const amount = z.string().regex(/^[+-]?\d{1,20}(?:\.\d{1,12})?$/).nullable();
const point = z.object({
  day: z.iso.date(), reference: z.literal(true).optional(), total: amount, profit: amount, netValue: amount, hs300: amount,
});
const entry = z.object({
  day: z.iso.date(), operation: z.string(), code: text, name: text, amount,
  price: amount, quantity: amount, fee: amount, commission: amount, transferFee: amount,
});
const historyIssue = z.enum(["unavailable", "failed", "incomplete"]).optional();
export const stockHistory = z.object({
  curve: z.array(point).optional(), trades: z.array(entry).optional(),
  curveCurrency: text.optional(), tradeCurrency: text.optional(),
  curveIssue: historyIssue, tradeIssue: historyIssue, tradesThrough: z.iso.date().optional(),
});
export type StockHistory = z.infer<typeof stockHistory>;
export type StockPoint = z.infer<typeof point>;
export type StockTrade = z.infer<typeof entry>;
export type DayContribution = { code: string | null; name: string | null; profit: string };

const holding = z.object({
  defaulted: z.boolean().optional(),
  cost: amount.optional(), profit: amount.optional(), days: amount.optional(),
  weekProfit: amount.optional(), monthProfit: amount.optional(), yearProfit: amount.optional(),
  code: z.string(), name: text, currency: text, date: text, quantity: text, value: text, price: text,
});
const balance = z.object({
  defaulted: z.boolean().optional(),
  confirmed: z.boolean(), readAt: z.number(), uploaded: text, date: text, currency: text, total: text, cash: text,
  available: text, market: text, liability: text, holdings: z.array(holding).nullable(), partial: z.boolean(),
});
const dailyValue = z.object({ amount: z.string(), currency: z.string() });
const account = z.object({
  portfolio: accountPortfolio.optional(),
  ranges: z.array(z.object({
    bookId: z.enum(["us-stocks", "a-shares", "crypto"]), fromDay: z.iso.date(), toDay: z.iso.date().nullable(),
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
  accounts: z.array(account.extend({ identity: z.string(), history: stockHistory.optional() })),
});

export type TzzbHolding = z.infer<typeof holding>;
export type TzzbBalance = z.infer<typeof balance>;
export type TzzbAccount = z.infer<typeof account>;
export type TzzbAssets = z.infer<typeof tzzbAssets>;
export type StoredAssets = z.infer<typeof storedAssets>;
