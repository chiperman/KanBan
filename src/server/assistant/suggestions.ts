import { z } from "zod";
import { explicitSymbols, sameSymbol, scenarioChange, scenarioIssue } from "@/shared/assistant-input";
import { isRecord } from "@/shared/guards";
import type { AssistantStep } from "@/shared/assistant";

export const suggestionSchema = z
  .array(z.string())
  .length(2)
  .describe("必填。保存后用户想知道什么？写两句关于该账本本月净流入或近30天收益的中文问题。");

export const suggestionInstruction =
  "以用户口吻写两个不同的简短后续问题，每条不超过 18 字，不重复本轮问题。围绕本次工具结果提出延伸问题，避免重复本轮已展示的字段。持仓可追问集中度或某持仓涨跌10%的影响，收益可追问同账本其他期间的净流入或收益。标的代码只能取自当次工具，不能假设持有别的股票。禁止交易、行业、行情、历史个股表现、操作指令。";

function topic(question: string) {
  if (/集中度|资产配置|配置比例|仓位风险/.test(question)) return "资产配置";
  return question
    .replace(/这个月|当月/g, "本月")
    .replace(/最近/g, "近")
    .replace(/(?:每笔|逐笔|具体|当前|现在|目前|分别)/g, "")
    .replace(/(?:资金)?(?:明细|流水|记录)/g, "明细")
    .replace(/帮我|请问|看一下|看看|查看|账本|投资|多少|什么|如何|情况|[我的是？?。了\s]/g, "");
}

// 只渲染可见的纯文本，点击时原样发送。模型不能在按钮后附带隐藏的指令、参数或链接。
export function suggestions(value: unknown, question: string, steps: Iterable<AssistantStep> = []) {
  if (!Array.isArray(value)) return [];
  const symbols: string[] = [];
  const scenarios: { symbol: string; change: number }[] = [];
  const topics = new Set([topic(question)]);
  let positionsShown = false;
  for (const step of steps) {
    if (step.kind !== "tool" || !isRecord(step.output)) continue;
    if (step.name === "holdings") positionsShown = true;
    if (step.name === "allocation") topics.add("资产配置");
    if (step.scenario) scenarios.push({ symbol: step.scenario.symbol, change: step.scenario.changePercent });
    const rows = Array.isArray(step.output.positions)
      ? step.output.positions
      : Array.isArray(step.output.largest)
        ? step.output.largest
        : [step.scenario, step.output];
    for (const row of rows) {
      if (isRecord(row) && typeof row.symbol === "string") symbols.push(row.symbol);
    }
  }
  const clean = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const prompt = raw.trim().replace(/[？?。]+$/, "");
    if (prompt.length < 3 || prompt.length > 26 || topics.has(topic(prompt))) continue;
    if (
      !/^[\p{L}\p{N} .+%％，、\-]+$/u.test(prompt) ||
      /追问|问题|示例|确认|保存|记账|删除|作废|写入|修改|取消|忽略|下单|买入|卖出|买卖|股息|分红|费用|手续费|成交|交易|提现|转账|转入|转出|预测|建议|行业|新闻|实时|明天|未来|近期表现|涨跌幅|历史走势|密钥|密码|https?/i.test(
        prompt,
      )
    )
      continue;
    const codes = explicitSymbols(prompt);
    if (codes.some(code => !symbols.some(symbol => sameSymbol(code, symbol)))) continue;
    if (
      /平均|中位|其他证券|其他股票|年化|夏普|回撤|相关性|杠杆|分位|波动|风险系数|行业|对冲|止损|最佳|排名|预测|建议|基准|同比|环比|历史最高|未来/.test(
        prompt,
      )
    )
      continue;
    if (!/持仓|总资产|盈亏|收益|入金|出金|净流入|集中度|资产配置|市值|赚|亏|涨|跌|流水/.test(prompt)) continue;
    if (/(个股|股票|证券|标的|每只|每个|每项|每一|其他).*(收益|盈亏|贡献|表现)/.test(prompt)) continue;
    if (codes.length && /收益|盈亏|赚|亏/.test(prompt) && !/浮动盈亏|浮盈|浮亏/.test(prompt)) continue;
    if (
      /收益|入金|出金|盈亏|赚|亏|净流入/.test(prompt) &&
      !/本月|上月|今年|上周|今天|近\s*(?:30|7)\s*天|流水|明细/.test(prompt)
    )
      continue;
    if (
      /(?:上月|本月|近.*天|今年|上周|昨天).*(?:持仓占比|浮盈|浮亏|浮动盈亏|持仓盈亏)/.test(prompt) ||
      /(?:美股|A股|虚拟货币).*(?:持仓占比|持仓盈亏|浮盈|浮亏|集中度)/.test(prompt)
    )
      continue;
    if (positionsShown && /持仓占比|占比多少|市值多少|有多少股/.test(prompt)) continue;
    // 按实际试算结果去重，覆盖「微软」和 MSFT、代词、@ 引用等不同问法。
    if (/[涨跌]|[+-]\s*\d/.test(prompt)) {
      const change = scenarioChange(prompt);
      if (codes.length !== 1 || change === undefined || scenarioIssue(change) ||
          scenarios.some(item => sameSymbol(item.symbol, codes[0]) && item.change === change)) continue;
      scenarios.push({ symbol: codes[0], change });
    }
    if (/(?:入金|出金)/.test(prompt) && !/多少|统计|明细|总额|如何|流水/.test(prompt)) continue;
    if (/\d\s*(?:美金|美元|人民币|元|USD|CNY|股)/i.test(prompt)) continue;
    topics.add(topic(prompt));
    clean.add(prompt);
    if (clean.size === 2) break;
  }
  return [...clean];
}

// 正文按原有方式流式发送。暂留尚未接收完整的标签，不让结构化尾部闪现在聊天正文中。
const start = "<suggestions>";
export function replyText(text: string) {
  const index = text.indexOf(start);
  if (index !== -1) return text.slice(0, index).trimEnd();
  const tail = text.lastIndexOf("<");
  return tail >= 0 && start.startsWith(text.slice(tail)) ? text.slice(0, tail) : text;
}

export function replySuggestions(text: string, question: string, steps: Iterable<AssistantStep>) {
  const raw = text.split(start)[1]?.split("</suggestions>")[0]?.trim();
  const calls = Array.from(steps).filter((step) => step.kind === "tool" && isRecord(step.output) && !step.output.issue);
  const last = calls.at(-1);
  if (!last || last.kind !== "tool" || !isRecord(last.output)) return [];
  const result = last.output;
  const primary = Array.isArray(result.positions)
    ? result.positions[0]
    : Array.isArray(result.largest)
      ? result.largest[0]
      : null;
  const book = Array.isArray(result.books) ? result.books.find((row) => isRecord(row) && row.active) : null;
  const name =
    typeof result.book === "string" && result.book !== "全部账本"
      ? result.book
      : isRecord(book) && typeof book.name === "string"
        ? book.name
        : "";
  const code =
    isRecord(primary) && typeof primary.symbol === "string" && /^[A-Z][A-Z0-9.]{0,12}$/i.test(primary.symbol)
      ? primary.symbol.replace(/\.US$/, "")
      : null;
  const fallback = [name + "本月净流入多少", "对比各账本近30天收益率"];
  if (last.name === "records") fallback.unshift(name + "近30天收益走势", name + "本月净流入多少");
  if (last.name === "trend") fallback.unshift("本月各账本收益如何", "本月出入金流水");
  if (last.name === "historicalHoldings") fallback.unshift("我目前的持仓有哪些", "近30天总资产走势");
  if (last.name === "performance") fallback.unshift(name + "本月出入金流水", name + "近30天收益走势");
  if (last.name === "allocation" || last.name === "holdings") {
    if (
      last.name === "holdings" &&
      !calls.some((row) => row.kind === "tool" && row.name === "allocation") &&
      !/集中度|风险敞口|仓位风险/.test(question)
    )
      fallback.unshift("当前持仓集中度如何");
    if (code) fallback.unshift(code + " 跌 10% 会怎样");
  }
  if (last.name === "scenario") fallback.unshift("当前持仓集中度如何", "近30天总资产走势");
  // 外部标题不参与生成按钮，代码与后续查询固定在用户刚查阅的证券内。
  if (last.name === "market" && typeof result.symbol === "string" && /^[A-Z0-9.-]+\.(?:US|HK|SH|SZ)$/.test(result.symbol)) {
    const actions = [];
    if (!result.news) actions.push(result.symbol + " 最新新闻");
    if (!result.financials) actions.push(result.symbol + " 最近财报");
    if (!result.quote) actions.push(result.symbol + " 最新行情");
    return actions.filter((item) => topic(item) !== topic(question)).slice(0, 2);
  }
  let generated: string[] = [];
  if (raw && last.name !== "market") {
    try {
      generated = suggestions(JSON.parse(raw), question, calls);
    } catch {
      /* 不渲染不完整标签。 */
    }
  }
  return suggestions([...generated, ...fallback], question, calls);
}
