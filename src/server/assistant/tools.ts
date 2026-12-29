import { allHoldings, explicitSymbols, scenarioChange, scenarioIssue, scenarioLimits } from "@/shared/assistant-input";
import { randomUUID } from "node:crypto";
import { asSchema, tool, type ToolSet } from "ai";
import { z } from "zod";
import type { AppServices } from "../app-services";
import type { FundingCard, Scenario, ToolShortcut } from "@/shared/assistant";
import { isRecord } from "@/shared/guards";
import { AssistantError } from "./errors";
import type { portfolioReader } from "./portfolio";
import { chartAnalysis, chartParagraphs, chartSummary } from "./chart";
import type { fundingRequest } from "./funding";
import type { ReferenceScope } from "./references";
import { historicalReader } from "./history";
import { journalIntent, prepareJournal } from "./journal";
import { marketReader } from "./market";
import { bookNames, periodFor, queryFields, statedPeriod } from "./query";
import { activeRows, manualNames, recordList, rowKind } from "./records";

const symbol = z.string().trim().min(1).max(40).describe("证券或代币代码，如 MSFT、NVDA、BTC");

type ToolRequest = {
  reader: ReturnType<typeof portfolioReader>;
  question: string;
  services: AppServices;
  day: string;
  signal: AbortSignal;
  previous?: FundingCard;
  contextSymbols?: string[];
  funding?: ReturnType<typeof fundingRequest>;
  scope?: ReferenceScope;
  selected?: string;
};

export function querySymbols(text: string, scope?: ReferenceScope, contextSymbols?: string[]) {
  if (scope?.symbols.length) return scope.symbols;
  const exact = explicitSymbols(text);
  if (exact.length || scope || !contextSymbols || allHoldings(text) || bookNames(text).length) return exact;
  if (!/这只|它|该股|那只|这些|这[几两]只|这[几两]个|这个(?:标的|持仓|股票)|(?:占比|市值|持仓|成本|浮盈亏?|财报|新闻|行情)呢/.test(text)) return exact;
  return contextSymbols;
}

function toolContext(request: ToolRequest) {
  const { question, services, day, signal, previous, contextSymbols, scope } = request;
  const text = question.normalize("NFKC");
  const codes = querySymbols(text, scope, contextSymbols);
  const code = codes.length === 1 ? codes[0] : undefined;
  const page = Math.min(100000, Math.max(1, Number(text.match(/第\s*(\d+)\s*页/)?.[1] ?? 1)));
  const journal = journalIntent(text, previous);
  const selection = request.selected;
  const market = marketReader(services, text, code, signal,
    selection === "quote" || selection === "news" || selection === "financials" ? selection : undefined);
  const books = scope?.books ?? bookNames(text);
  const archive = historicalReader(services, day, books, scope?.historicalAccounts ?? scope?.accounts);
  const explicitPeriod = statedPeriod(text, day);
  return { ...request, text, codes, code, page, journal, market, books, archive, explicitPeriod } as const;
}

type Context = ReturnType<typeof toolContext>;

function summaryOutput({ output }: { output: unknown }) {
  const value = isRecord(output) ? output.issue ?? output.summary : null;
  return { type: "text" as const, value: typeof value === "string" ? value : "已列出可核对的数据。" };
}

function trendOutput({ output }: { output: unknown }) {
  if (!isRecord(output) || !Array.isArray(output.days) || !Array.isArray(output.lines)) return summaryOutput({ output });
  return {
    type: "text" as const,
    value: JSON.stringify({
      days: output.days,
      lines: output.lines,
      summary: output.summary,
      analysis: output.analysis,
      safeParagraphs: output.safeParagraphs,
      basis: output.basis,
      carried: output.carried,
    }),
  };
}

function scenarioSummary(result: Scenario, scope: string) {
  const { symbol, currency, changePercent, total, after, impact, impactPercent, position, positionAfter } = result;
  return `假设 ${symbol} ${changePercent < 0 ? "下跌" : "上涨"} ${Math.abs(changePercent)}%，持仓市值从 ${position} 变为 ${positionAfter} ${currency}，${scope}总资产从 ${total} 变为 ${after} ${currency}，变化 ${impact} ${currency}${impactPercent ? `（${impactPercent}）` : ""}。`;
}

// 每个工具在注册时声明可发现的用法。空数组表示仅供内部使用，条件工具也可在发送前发现。
const definitions = {
  holdings: {
    shortcuts: [
      { id: "holdings", group: "资产分析", order: 10, icon: "holdings", label: "看持仓", hint: "市值、占比和浮动盈亏", keywords: ["总资产", "仓位", "成本", "holdings"],
        starter: { prompt: "我的持仓里，哪一项占比最大？请按市值排序。" } },
    ],
    create: ({ reader, codes, scope, text }: Context) => tool({
      description: "查询当前总资产、持仓数量、占比、市值、成本和浮动盈亏。查询全部持仓传 {}，按市值返回前 15 组。",
      inputSchema: z.object({
        symbol: symbol.nullish().describe("单只资产代码。查询所有持仓省略或填小写 all，查询美股 ALL 请用 ALL.US。"),
      }),
      execute: ({ symbol }) => {
        const symbols = codes.length || scope || allHoldings(text) || !symbol || symbol === "all" ? codes : [symbol];
        return reader.holdings(symbols, /成本|浮盈|浮亏|持仓明细|明细表/.test(text));
      },
    }),
  },
  allocation: {
    shortcuts: [
      { id: "allocation", group: "资产分析", order: 30, icon: "security", label: "分析持仓风险", hint: "资产配置和集中度", keywords: ["风险敞口", "risk", "allocation"],
        starter: { prompt: "从当前持仓看，哪些资产的集中度最值得关注？" } },
    ],
    create: ({ reader, codes, text }: Context) => tool({
      description: "按类别统计当前资产配置，了解主要持仓、集中度和估值缺口。",
      inputSchema: z.object({}),
      execute: () => reader.allocation(/资产类别|资产配置|配置比例|各类资产|类别表/.test(text) ? [] : codes),
    }),
  },
  performance: {
    shortcuts: [
      { id: "performance", group: "资产分析", order: 20, icon: "performance", label: "看近 30 天收益", hint: "账本盈亏和收益率", keywords: ["收益率", "回报", "performance"],
        starter: { prompt: "扣除出入金，最近 30 天投资赚了多少？" } },
      { id: "netFlow", group: "账本核对", order: 90, icon: "overview", label: "净流入", hint: "本月入金和出金汇总", keywords: ["净投入", "统计", "flow"] },
    ],
    create: ({ reader, text, day, selected }: Context) => tool({
      description:
        "查询扣除出入金后的投资盈亏、收益率、各账本贡献及净流入。最近一个月用 1m，近 30 天用 30d，当月用 month-to-date，指定起止日用 custom。",
      inputSchema: z.object(queryFields),
      execute: async (input) => {
        const result = await reader.performance(periodFor(text, day, input));
        if (
          (selected === "netFlow" || (!selected && /入金|出金|净流入|净流出|资金流/.test(text) && !/盈亏|收益|赚|亏|回报/.test(text))) &&
          "netFlow" in result &&
          result.netFlow !== null &&
          result.issue
        ) {
          return { ...result, profitIssue: result.issue, issue: null };
        }
        return result;
      },
    }),
  },
  scenario: {
    shortcuts: [
      { id: "scenario", needs: "scenario", group: "历史与试算", order: 130, icon: "sliders", label: "价格试算", hint: "单项涨跌对总资产的影响", keywords: ["模拟", "假设", "scenario"] },
    ],
    create: ({ reader, code, codes, text }: Context) => tool({
      description: "用当前持仓试算单个标的假设涨跌对组合总额的影响。只读，所有数字由工具计算。",
      inputSchema: z.object({
        symbol,
        changePercent: z.number().min(scenarioLimits.min).max(scenarioLimits.max).describe("带正负号的百分数。跌 20% 传 -20，涨 5% 传 5"),
      }),
      execute: async ({ symbol, changePercent }) => {
        if (codes.length > 1) return { issue: "每次只试算一个标的，请指定其中一个。" };
        const change = scenarioChange(text) ?? changePercent;
        const issue = scenarioIssue(change);
        if (issue) return { issue };
        return reader.simulate(code ?? symbol, change);
      },
      toModelOutput: ({ output }) => "scenario" in output && output.scenario
        ? { type: "text", value: scenarioSummary(output.scenario, output.scope) + output.assumption + output.basis }
        : summaryOutput({ output }),
    }),
  },
  historicalHoldings: {
    shortcuts: [
      { id: "historicalHoldings", needs: "date", group: "历史与试算", order: 100, icon: "history", label: "历史持仓", hint: "查看指定日期的快照", keywords: ["昨天", "history"] },
    ],
    create: ({ archive, explicitPeriod, day, text, code, codes, page }: Context) => tool({
      description: "查询指定日期的历史持仓明细。必须是用户给出的具体日期。不代表所有账户。",
      inputSchema: z.object({}),
      execute: async () => {
        if (codes.length > 1) return { issue: "历史持仓明细一次只支持一个代码，请指定其中一个。" };
        const date = /月初|年初/.test(text)
          ? (explicitPeriod.start ??
            (explicitPeriod.period === "month-to-date"
              ? day.slice(0, 7) + "-01"
              : explicitPeriod.period === "year-to-date"
                ? day.slice(0, 4) + "-01-01"
                : null))
          : explicitPeriod.end;
        if (!date || (explicitPeriod.start !== explicitPeriod.end && !/月底|年末|月末|最后一天|月初|年初/.test(text)))
          return { issue: "请给出具体持仓日期，例如「2026-10-15 持仓明细」。" };
        return archive.holdings(date, code, page);
      },
      toModelOutput: summaryOutput,
    }),
  },
  records: {
    shortcuts: [
      { id: "flows", group: "账本核对", order: 70, icon: "list", label: "出入金明细", hint: "逐笔查看、更正或作废", keywords: ["流水", "出金", "修改", "删除", "资金记录", "cashflow"] },
      { id: "valuations", group: "账本核对", order: 80, icon: "calendar", label: "估值明细", hint: "逐笔查看、更正或作废", keywords: ["余额", "修改", "删除", "估值记录"] },
    ],
    create: ({ services, text, day, page, books, scope, selected }: Context) => tool({
      description: "列出逐笔出入金或估值记录。由系统核对范围和分页。",
      inputSchema: z.object({}),
      execute: async () => {
        const [state, balances] = await Promise.all([
          services.investmentBooks.readStoredInvestmentBooks(),
          services.manualAssetRecords.list(),
        ]);
        const kind = selected === "flows" ? "funds" : selected === "valuations" ? "valuation" : rowKind(text);
        const needsNames =
          balances.length && (kind === "all" || kind === "valuation") && (!books.length || books.includes("a-shares"));
        const names = needsNames ? await manualNames(services) : undefined;
        const rows = activeRows(state, balances).filter(row => !scope?.manual ||
          (row.origin === "balance" && row.sourceId === scope.manual));
        return recordList(rows, periodFor(text, day, {}, "all"), day, kind, page, names);
      },
      toModelOutput: summaryOutput,
    }),
  },
  trend: {
    shortcuts: [
      { id: "assets", group: "历史与试算", order: 110, icon: "performance", label: "资产走势", hint: "近 30 天总资产曲线", keywords: ["画图", "图表", "趋势", "trend"] },
      { id: "returns", group: "历史与试算", order: 120, icon: "overview", label: "收益对比", hint: "各账本收益率曲线", keywords: ["画图", "图表", "趋势", "走势", "compare"] },
    ],
    create: ({ reader, text, day, books, selected }: Context) => tool({
      description: "画资产、账本收益率和盈亏曲线，比较多个账本。系统从当前问题确认口径。",
      inputSchema: z.object({}),
      execute: async () => {
        const metric = selected === "assets" ? "assets" : selected === "returns" ? "return" : /盈亏|赚|亏|利润|收益额|收益金额/.test(text)
          ? "profit"
          : /回报|收益/.test(text)
            ? "return"
            : "assets";
        const compare = selected === "returns" || books.length > 1 || /各.*账本|分别/.test(text) || (books.length === 0 && /比较|对比/.test(text));
        const chart = await reader.trend(periodFor(text, day, {}, selected ? "30d" : "1m"), metric, compare);
        return "lines" in chart
          ? {
              ...chart,
              summary: chartSummary(chart),
              analysis: chartAnalysis(chart),
              safeParagraphs: chartParagraphs(chart),
            }
          : chart;
      },
      toModelOutput: trendOutput,
    }),
  },
  market: {
    shortcuts: [
      { id: "quote", needs: "symbol", group: "公开市场数据", order: 140, icon: "performance", label: "查行情", hint: "查看指定代码的报价", keywords: ["股价", "价格", "quote"] },
      { id: "news", needs: "symbol", group: "公开市场数据", order: 150, icon: "list", label: "查新闻", hint: "最新标题和原文链接", keywords: ["资讯", "消息", "news"] },
      { id: "financials", needs: "symbol", group: "公开市场数据", order: 160, icon: "database", label: "查财报", hint: "营收、净利润等指标", keywords: ["季报", "年报", "financials"] },
    ],
    create: ({ market }: Context) => tool({
      description: "仅应用户明确要求，查询其指定代码的公开行情、新闻标题或财报。只使用当前问题中指定的信息。",
      inputSchema: z.object({}),
      execute: market,
    }),
  },
  prepareRecord: {
    shortcuts: [
      { id: "valuation", recordKind: "valuation", group: "记账 · 确认后保存", order: 60, icon: "card", label: "记估值", hint: "手工记录账户总额", keywords: ["记账", "记一笔", "余额", "valuation"] },
    ],
    create: ({ services, journal, question, day, previous, scope }: Context) => tool({
      description: "核对用户描述的手工估值、出入金和估值更正或作废，生成一笔待确认卡，不能下单或保存。",
      inputSchema: z.object({}),
      execute: async () =>
        journal
          ? prepareJournal(services, journal, question, day, previous, scope?.manual)
          : { issue: "请明确要记录的出入金、估值或更正内容。" },
      toModelOutput: () => ({ type: "text", value: "请在本机核对卡片，尚未改动账本。" }),
    }),
  },
  prepareFunding: {
    shortcuts: [
      { id: "deposit", recordKind: "deposit", group: "记账 · 确认后保存", order: 40, starter: { label: "记一笔", prompt: "记一笔出入金" }, icon: "plus", label: "记入金", hint: "资金转入账本", keywords: ["记账", "记一笔", "存入", "deposit"] },
      { id: "withdrawal", recordKind: "withdrawal", group: "记账 · 确认后保存", order: 50, icon: "minus", label: "记出金", hint: "资金转出账本", keywords: ["记账", "记一笔", "提现", "withdraw"] },
    ],
    create: ({ funding }: Context) => funding?.action,
  },
} satisfies Record<string, { shortcuts: ToolShortcut[]; create(context: Context): ToolSet[string] | undefined }>;

type ToolName = keyof typeof definitions;
export type SelectedSkill = ToolShortcut & { tool: ToolName };
const registered = (Object.keys(definitions) as ToolName[])
  .flatMap<SelectedSkill>(tool => definitions[tool].shortcuts.map(item => ({ ...item, tool })))
  .sort((a, b) => a.order - b.order);
export const toolShortcuts: ToolShortcut[] = registered.map(({ tool, ...item }) => item);

export function selectedSkills(ids: string[]) {
  if (new Set(ids).size !== ids.length) throw new AssistantError("请移除重复选择的功能。");
  return ids.map(id => {
    const skill = registered.find(item => item.id === id);
    if (!skill) throw new AssistantError("功能已变更，请移除后用 / 重新选择。");
    return skill;
  });
}

type RegisteredTools = { [K in keyof typeof definitions]: ReturnType<(typeof definitions)[K]["create"]> };

export function financialTools(request: ToolRequest) {
  const context = toolContext(request);
  // 仅注册本次请求获准使用的工具，不向模型发送菜单文案。
  return Object.fromEntries(Object.entries(definitions).flatMap(([name, definition]) => {
    const action = definition.create(context);
    return action ? [[name, action]] : [];
  })) as RegisteredTools & ToolSet;
}

// 只读标签由本机绑定参数并调用同一执行器。绝不把浏览器提供的工具名或参数当作调用。
export function selectedQuery(request: ToolRequest, skill: SelectedSkill) {
  const { tool: name, id } = skill;
  if (name === "prepareFunding" || name === "prepareRecord") throw new AssistantError("记账请单独发送。");
  const context = toolContext({ ...request, selected: id });
  const options = { toolCallId: randomUUID(), messages: [], abortSignal: request.signal, context: {} };
  const action: ToolSet[string] = definitions[name].create(context);
  const input = name === "scenario" ? { symbol: context.code, changePercent: scenarioChange(context.text) }
    : name === "performance" ? { period: id === "netFlow" ? "month-to-date" : "30d" }
    : name === "holdings" && context.code ? { symbol: context.code } : {};
  return {
    input,
    async run() {
      const parsed = await asSchema(action.inputSchema).validate?.(input);
      if (!parsed?.success) throw new AssistantError("请检查「" + skill.label + "」的输入。");
      const output: unknown = await action.execute!(parsed.value, options);
      // 复用模型自主调用时的输出边界。明细里的本机显示名、操作键等不能进入模型。
      const projection = await action.toModelOutput?.({ toolCallId: options.toolCallId, input: parsed.value, output });
      const data = projection?.type === "text" ? projection.value : projection ?? output;
      return { output, data };
    },
  };
}
