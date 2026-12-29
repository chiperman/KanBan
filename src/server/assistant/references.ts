import { explicitSymbols, sameSymbol, skillInputIssue } from "@/shared/assistant-input";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { INVESTMENT_BOOKS, investmentBook, type InvestmentBookId } from "@/domain/investment-books";
import { sourceInvestmentBookId } from "@/domain/source-investment-book";
import { compareNullableDecimalDescending } from "@/domain/valuation";
import { MAX_QUESTION, MAX_REFERENCES, questionInfo, type AssetReference, type QuestionPart } from "@/shared/assistant";
import { categoryOf, groupPositions, positionsFor, type HoldingGroup } from "@/ui/holdings/model";
import type { AppServices } from "../app-services";
import { AssistantError } from "./errors";
import { bookNames } from "./query";
import { reference } from "./records";
import { publicCode } from "./statements";
import { selectedSkills } from "./tools";

type Services = Pick<AppServices, "assetSources" | "clock">;
type Target =
  | { kind: "book"; id: InvestmentBookId }
  | { kind: "account"; source: WorkbenchSource }
  | { kind: "holding"; group: HoldingGroup };
type Entry = { item: AssetReference; target: Target };

export type ReferenceScope = {
  books: InvestmentBookId[];
  accounts: string[];
  holdings: string[];
  symbols: string[];
  manual?: string;
  historicalAccounts?: string[];
};

function accountName(source: WorkbenchSource) {
  return assetSourceDisplayName(source).replace(/0x[\da-f]{16,}/gi, address => address.slice(0, 6) + "…" + address.slice(-4));
}

// 复用持仓页的经济资产分组。名称只在所有者界面显示，账户余额不重复作为持仓列出。
async function directory(services: Services) {
  const sources = await services.assetSources.list();
  const entries: Entry[] = [];
  function add(target: Target, identity: string, label: string, hint: string) {
    entries.push({ target, item: { kind: target.kind, key: reference([target.kind, identity]), label, hint } });
  }
  for (const book of INVESTMENT_BOOKS) {
    add({ kind: "book", id: book.id }, book.id, book.name, book.currency);
  }
  const names = new Map<string, string>();
  const byName = Map.groupBy(sources, accountName);
  for (const source of sources) {
    const name = accountName(source);
    const same = byName.get(name)!;
    const label = same.length > 1 ? name + " · " + (same.indexOf(source) + 1) : name;
    names.set(source.id, label);
    const book = sourceInvestmentBookId(source);
    add({ kind: "account", source }, source.id, label, [categoryOf(source), book && investmentBook(book).name].filter(Boolean).join(" · "));
  }
  const groups = groupPositions(positionsFor(sources.filter(s => s.kind !== "manual"), [], shanghaiDay(services.clock.now()), "USD"));
  const bySymbol = Map.groupBy(groups, group => group.label);
  for (const group of groups.sort((a, b) => compareNullableDecimalDescending(a.value, b.value))) {
    const holding = group.holding;
    if (!holding || !publicCode(holding.symbol)) continue;
    const source = group.sources.length > 1 ? group.sources.length + " 个账户" : names.get(group.sources[0].id);
    const name = holding.name !== holding.symbol && !/0x[\da-f]{8,}/i.test(holding.name) ? holding.name : "";
    const same = bySymbol.get(group.label)!;
    const label = same.length > 1 ? holding.symbol + " · " + (same.indexOf(group) + 1) : holding.symbol;
    add({ kind: "holding", group }, group.key, label, [name, source].filter(Boolean).join(" · "));
  }
  return entries;
}

export async function listReferences(services: Services) {
  return (await directory(services)).map(entry => entry.item);
}

// 浏览器仅传文字和不透明键。发送前重新定位，展示名、来源 ID 和合约标识均不拼入模型问题。
export async function resolveQuestion(services: Services, parts: QuestionPart[], replyTo?: string) {
  const keys = parts.flatMap(part => typeof part !== "string" && "key" in part ? [part.key] : []);
  const skills = selectedSkills(parts.flatMap(part => typeof part !== "string" && "skill" in part ? [part.skill] : []));
  if (keys.length > MAX_REFERENCES) throw new AssistantError("一次最多引用 " + MAX_REFERENCES + " 个对象。");
  const entries = keys.length ? await directory(services) : [];
  const byKey = new Map(entries.map(entry => [entry.item.key, entry]));
  const selected = Array.from(new Set(keys), key => {
    const entry = byKey.get(key);
    if (!entry) throw new AssistantError("引用的账户或持仓已变化，请删除对应引用，重新输入 @ 选择。");
    return entry.target;
  });
  const accounts = selected.flatMap(t => t.kind === "account" ? [t.source] : []);
  const groups = selected.flatMap(t => t.kind === "holding" ? [t.group] : []);
  const books = selected.flatMap(t => t.kind === "book" ? [t.id] : []);
  const typed = parts.map(p => typeof p === "string" ? p : " ").join("");
  const issue = skillInputIssue(skills, typed, groups.length);
  if (issue) throw new AssistantError(typeof issue === "string" ? issue : "用 @ " + issue.pick + issue.hint + "。");
  const named = bookNames(typed.normalize("NFKC"));
  if (books.length && named.some(id => !books.includes(id)))
    throw new AssistantError("问题里的账本与引用不一致，请用 @ 选择要查询的全部账本。");
  const range = books.length ? books : named;
  const inRange = (source: WorkbenchSource) => {
    const id = sourceInvestmentBookId(source);
    return !range.length || (id && range.includes(id));
  };
  const included = (source: WorkbenchSource) => inRange(source) && (!accounts.length || accounts.some(a => a.id === source.id));
  if (accounts.some(a => !inRange(a)) || groups.some(group => !group.sources.some(included)))
    throw new AssistantError("所选账本、账户和持仓的范围不一致，请调整引用。");
  const codes = explicitSymbols(typed);
  if (codes.length > MAX_REFERENCES) throw new AssistantError("一次最多比较 " + MAX_REFERENCES + " 项持仓。");
  if (groups.length && codes.some(code => !groups.some(group => sameSymbol(group.label, code))))
    throw new AssistantError("代码与引用的持仓不一致。请移除持仓引用，或用 @ 选齐要比较的标的。");
  if (accounts.length && /(?:所有|全部|其他|其它|各个)账户/.test(typed))
    throw new AssistantError("当前只查询所选账户。要看全部账户，请先移除账户引用。");
  const manual = accounts.length === 1 && accounts[0].kind === "manual" && sourceInvestmentBookId(accounts[0]) === "a-shares"
    ? accounts[0].id : undefined;
  const scope: ReferenceScope | undefined = !keys.length ? undefined : {
    books: range,
    accounts: accounts.map(a => a.id),
    holdings: groups.map(g => g.key),
    symbols: groups.map(g => g.label),
    manual,
    // 历史明细没有合约键，仅证券账户的唯一代码可回溯到具体持仓。
    historicalAccounts: groups.length === 1 && groups[0].sources.every(s => s.kind === "longbridge")
      ? groups[0].sources.filter(included).map(s => s.id) : undefined,
  };
  const body = parts.map(part => {
    if (typeof part === "string") return part;
    if ("skill" in part) return " ";
    const target = byKey.get(part.key)!.target;
    if (target.kind === "account") return manual ? "A股手工账户" : "所选账户";
    if (target.kind === "holding") return " " + target.group.label + " ";
    return investmentBook(target.id).name;
  }).join("").trim();
  const metadata = questionInfo(parts, Array.from(new Set(keys), key => {
    const { kind, label } = byKey.get(key)!.item;
    return { key, kind, label };
  }), skills, replyTo);
  const question = [...skills.map(skill => skill.label), body].join(" ").trim();
  if (!question || Math.max(question.length, metadata?.displayQuestion.length ?? 0) > MAX_QUESTION)
    throw new AssistantError("请输入不超过 " + MAX_QUESTION + " 字的问题。");
  return { question, body, skills, metadata, scope };
}
