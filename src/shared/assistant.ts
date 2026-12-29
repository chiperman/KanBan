import type { UIMessage } from "ai";
import type { InvestmentBookId } from "@/domain/investment-books";

export const DEFAULT_TEMPERATURE = 0.4;
export const ASSISTANT_SETTINGS = "/settings?view=assistant";
export const MAX_QUESTION = 2000;
export const MAX_REFERENCES = 12;
export const MAX_CONTEXT_MESSAGES = 8;

export type ToolShortcut = {
  id: string;
  group: string;
  order: number;
  icon: import("@/ui/vibe/vibe-icon").VibeIconName;
  label: string;
  hint: string;
  keywords: string[];
  needs?: "scenario" | "symbol" | "date";
  recordKind?: RecordKind;
  starter?: { label?: string; prompt: string };
};

export type AssetReference = {
  key: string;
  kind: "book" | "account" | "holding";
  label: string;
  hint: string;
};

export const referenceKinds = {
  book: { label: "账本", icon: "book" },
  account: { label: "账户", icon: "card" },
  holding: { label: "持仓", icon: "position" },
} as const;

export type QuestionPart = string | { key: string } | { skill: string };
export type QuestionInfo = {
  displayQuestion: string;
  displayParts: (string | (Pick<ToolShortcut, "label" | "icon"> & { value: string }))[];
  references: Omit<AssetReference, "hint">[];
  replyTo?: string;
};

// 展示信息留在所有者界面。即时消息和持久化会话都由结构化选择生成，不解析用户输入的普通文字。
export function questionInfo(parts: QuestionPart[], references: QuestionInfo["references"], shortcuts: ToolShortcut[], replyTo?: string): QuestionInfo | undefined {
  if (!replyTo && parts.every(part => typeof part === "string")) return;
  const displayParts = parts.map(part => {
    if (typeof part === "string") return part;
    if ("skill" in part) {
      const { label, icon } = shortcuts.find(item => item.id === part.skill)!;
      return { label: "/" + label, icon, value: part.skill };
    }
    const ref = references.find(item => item.key === part.key)!;
    return { label: "@" + ref.label, icon: referenceKinds[ref.kind].icon, value: ref.key };
  });
  const displayQuestion = displayParts.map(part => typeof part === "string" ? part : part.label).join("").trim();
  return { displayQuestion, displayParts, references, replyTo };
}

export type ModelSelection = {
  version: string;
  model: string;
};
export type ModelService = ModelSelection & {
  revision: string;
  name: string;
  baseURL: string;
  temperature: number;
  hasKey: boolean;
  isDefault: boolean;
};
export type HistoryChoice = "include" | "omit";

export type ConversationSettings = {
  title: string | null;
  pinned: boolean;
  archived: boolean;
};

export type ConversationSummary = {
  id: string;
  title: string;
  pinned: boolean;
  archived: boolean;
  preview: string;
  matchTurn?: number;
  model: string;
  updatedAt: string;
  count: number;
};

export type Scenario = ReturnType<typeof import("@/domain/price-scenario").priceScenario> & {
  symbol: string;
  currency: string;
};

export type AssistantStep =
  | { kind: "context"; service?: string; model: string; day: string; messages: number }
  | { kind: "tool"; round: number; name: string; skill?: string; input: unknown; output?: unknown; scenario?: Scenario }
  | { kind: "review"; note: string }
  | { kind: "finish"; rounds: number; elapsedMs: number };

export const recordKinds = ["deposit","withdrawal","valuation"] as const;
export type RecordKind = typeof recordKinds[number];
export const recordLabels: Record<RecordKind,string> = {
  deposit:"入金", withdrawal:"出金", valuation:"手工估值",
};
export type RecordTarget = {
  reference: string; kind: RecordKind; day: string; amount: string; currency: string; balance?:string; mode:"correct"|"void";
};
export type FundingFields = {
  bookId: InvestmentBookId | null;
  kind: RecordKind | null;
  target?: RecordTarget;
  account?: string;
  day: string;
  amount: string;
  currency: "USD" | "CNY" | null;
  note: string;
};

export type RecordCheck = {recordId: string} | {recordSource: string; recordDay: string};

export type FundingCard =
  | { state: "pending"; fields: FundingFields; accounts?: Array<{key:string;label:string;name:string}>; issue?: string; connection?: string | null }
  | { state: "saved"; fields: FundingFields; check: RecordCheck; accountName?: string }
  | { state: "cancelled" };

export type AssistantView = "table" | "cost" | "categories" | "chart" | "card" | "text";
export type AssistantViewSelection = AssistantView | { kind: AssistantView; step: string };

// 新 data-view 使用独立 id，并在 data.step 关联工具回执，允许同一结果展示多种组件。
export type AssistantMessage = UIMessage<QuestionInfo, {
  step: AssistantStep;
  view: AssistantViewSelection;
  funding: FundingCard;
  suggestions: string[];
}>;

export function fundingCard(message: AssistantMessage | undefined) {
  return message?.parts.find(part => part.type === "data-funding")?.data;
}

export type Conversation = {
  id: string;
  version: string;
  model: string;
  messages: AssistantMessage[];
  contextStart?: number;
  settings?: ConversationSettings;
};

function tableCells(line: string) {
  const value = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  if (!value.includes("|")) return [];
  return value.split(/(?<!\\)\|/).map(cell => cell.trim());
}

// 模型偶尔会把工具明细重新画成 Markdown 表格。资产数据只由可核对的界面组件展示，
// 因而从正文和后续上下文里去掉完整表格，同时保留普通段落与行内竖线。
export function withoutMarkdownTables(text: string) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  let fence: "```" | "~~~" | null = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const trimmed = line.trimStart();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      const next = trimmed.slice(0, 3) as "```" | "~~~";
      fence = fence === next ? null : fence ?? next;
      kept.push(line);
      continue;
    }
    const cells = fence ? [] : tableCells(line);
    const separator = fence ? [] : tableCells(lines[index + 1] ?? "");
    if (
      cells.length >= 2 &&
      separator.length === cells.length &&
      separator.every(cell => /^:?-{3,}:?$/.test(cell))
    ) {
      index += 2;
      while (index < lines.length && lines[index].trim() && tableCells(lines[index]).length) index++;
      if (kept.length && kept.at(-1)?.trim() && lines[index]?.trim()) kept.push("");
      index--;
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function messageText(message: AssistantMessage) {
  const text = message.parts.flatMap(part => part.type === "text" ? [part.text] : []);
  return message.role === "user"
    ? text.join("").trim()
    : withoutMarkdownTables(text.map(value => value.trim()).filter(Boolean).join("\n\n"));
}

export function displayText(message: AssistantMessage) {
  return (message.role === "user" && message.metadata?.displayQuestion) || messageText(message);
}

export function previewText(text: string) {
  return text.replace(/^(更正|作废)记录 #[a-f0-9]{16}$/i, "$1所选记录")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/\*\*|__|~~|`+|^#+ +/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ").trim();
}
