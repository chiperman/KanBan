import { sourceInvestmentBookId, type InvestmentBookId, type SourceBookIdentity } from "./source-investment-book";
import { z } from "zod";

export const categories = ["美股", "A 股", "虚拟货币", "未归类"] as const;
export type SourceCategory = typeof categories[number];

export const accountPortfolio = z.object({
  category: z.enum(categories),
  included: z.boolean(),
}).strict();
export type AccountPortfolio = z.infer<typeof accountPortfolio>;

export function includedInPortfolio(source: { portfolio?: AccountPortfolio }) {
  return source.portfolio?.included !== false;
}

const bookIds = { "美股": "us-stocks", "A 股": "a-shares", "虚拟货币": "crypto", "未归类": null } as const;
export const categoryOptions = categories.map(value => ({ value, label: value }));

export function categoryBook(category: SourceCategory) {
  return bookIds[category];
}

export function bookCategory(book: InvestmentBookId | null): SourceCategory {
  return categories.find(category => categoryBook(category) === book)!;
}

export function categoryOf(source: SourceBookIdentity & { portfolio?: AccountPortfolio }): SourceCategory {
  return source.portfolio?.category ?? bookCategory(sourceInvestmentBookId(source));
}
