import type { Selection } from "@/server/assistant/context";
import type { createAssistantConversation } from "@/server/assistant/query";
import type { InvestmentBookId } from "@/domain/source-investment-book";
import type { ReportingCurrency } from "@/domain/valuation";

export type { Selection };
export type Reading = Omit<ReturnType<ReturnType<typeof createAssistantConversation>>, "summary">;
export type QueryKind = Reading["result"]["kind"];
export type Model = { id: string; name: string; baseURL: string; model: string; temperature: number; hasKey: boolean };
export type Turn = Reading & {
  id: string; thread: string; at: string; question: string; answer: string;
  model: string | null; modelName: string; warning?: string;
};
export type Funding = {
  book: InvestmentBookId; day: string; kind: "deposit" | "withdrawal"; amount: string; currency: "USD" | "CNY";
};
export type Proposal = Funding & { id: string };
export type Reports = { frequency: "off" | "daily" | "weekly" | "both"; currency: ReportingCurrency };
export type Bulletin = { id: string; title: string; detail: string; revision: number; at: string };
export type AssistantState = {
  view: string; today: string; accounts: { id: string; name: string }[];
  models: Model[]; turns: Turn[]; reports: Reports; bulletins: Bulletin[];
};
export type AssistantCommand =
  | { action: "query"; kind: QueryKind; selection: Selection }
  | { action: "send"; kind: QueryKind; selection: Selection; thread: string; question: string;
      model: string | null; includeHistory: boolean; includeQuestion: boolean }
  | { action: "configure"; model: Omit<Model, "id" | "hasKey"> & { id?: string; apiKey?: string | null } }
  | { action: "removeModel"; id: string }
  | { action: "propose"; funding: Funding }
  | { action: "confirm"; id: string }
  | { action: "reports"; reports: Reports };
