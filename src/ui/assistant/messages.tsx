"use client";

import { Slider, SliderControl, SliderTrack, SliderIndicator, SliderThumb } from "@ui-sdk/react/slider";
import { Children, createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remend, { isWithinCodeBlock } from "remend";
import { INVESTMENT_BOOKS, investmentBook } from "@/domain/investment-books";
import { priceScenario } from "@/domain/price-scenario";
import { fundingCard, displayText, previewText, withoutMarkdownTables, type AssistantMessage, type AssistantStep, type AssistantView, type Scenario } from "@/shared/assistant";
import { isIsoInstant, isRecord, type RecordValue } from "@/shared/guards";
import { formatAssetAmount, formatAssetQuantity } from "../asset-price-display";
import { PositionAmount } from "../holdings/table";
import { withdrawalMagnitude } from "../investment-books/period-values";
import { DEFAULT_PROFIT_COLOR_SCHEME, isProfitColorScheme, profitDirection, PROFIT_COLOR_SCHEME_STORAGE_KEY } from "../profit-color-scheme";
import { signedAmount } from "../signed-amount";
import { formatShanghaiDateTime } from "../shanghai-date-time";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeSegmentedControl } from "../vibe/vibe-segmented-control";
import { decimal, label, rows, ExtraEvidence } from "./evidence";
import { Funding } from "./funding-card";
import type { FundingEditor } from "./use-funding";

const tools: Record<string, string> = {
  prepareRecord:"核对投资记录", records:"读取账本流水", historicalHoldings:"核对当天持仓明细",
  trend:"计算趋势与区间对比", market:"查询公开市场数据",
  prepareFunding: "准备出入金草稿", holdings: "核对持仓与来源", allocation: "汇总资产配置",
  performance: "扣除资金流，计算区间收益", scenario: "按持仓市值试算涨跌",
};

function direction() {
  try {
    const saved = localStorage.getItem(PROFIT_COLOR_SCHEME_STORAGE_KEY);
    if (isProfitColorScheme(saved)) return saved;
  } catch { /* 未允许浏览器存储时沿用默认配色。 */ }
  return DEFAULT_PROFIT_COLOR_SCHEME;
}

function ScenarioCard({ result, scope }: { result: Scenario; scope: string }) {
  const [change, adjust] = useState(result.changePercent);
  const { total, position, currency, symbol } = result;
  const { impact, after, positionAfter } = priceScenario(total, position, change);
  const down = result.changePercent < 0;
  const limit = Math.max(40, Math.ceil(Math.abs(result.changePercent) / 20) * 20);
  const original = result.changePercent === change;
  const label = symbol + (down ? " 跌幅" : " 涨幅");
  return <section className="assistant-scenario" aria-label="持仓价格试算">
    <div className="assistant-row"><span>{scope}总资产变化</span>
      <strong><PositionAmount value={impact} unit={currency} scheme={direction()} visible /></strong>
    </div>
    <div className="assistant-row"><strong>{label}</strong><span>{Math.abs(change)}%</span></div>
    <Slider aria-label={label} min={0} max={limit} step={1} value={Math.abs(change)}
      onValueChange={value => adjust(Number(value) * (down ? -1 : 1))}>
      <SliderControl className="assistant-range">
        <SliderTrack className="assistant-track">
          <SliderIndicator className="assistant-fill" />
          <SliderThumb className="assistant-thumb" aria-label={"调整" + label} />
        </SliderTrack>
      </SliderControl>
    </Slider>
    <div className="assistant-ticks">{[0, 1, 2, 3, 4].map(i => <span key={i}>{limit * i / 4}%</span>)}</div>
    <div className="assistant-row"><span>持仓市值</span><span>{formatAssetAmount(position)} → {formatAssetAmount(positionAfter)}</span></div>
    <div className="assistant-row"><span>总资产</span><span>{formatAssetAmount(total)} → {formatAssetAmount(after)}</span></div>
    {!original && <div className="assistant-row"><span>仅本地试算，未改变原回答</span>
      <VibeButton type="button" variant="text" size="compact" onClick={() => adjust(result.changePercent)}>还原</VibeButton>
    </div>}
  </section>;
}

type ToolStep = Extract<AssistantStep, { kind: "tool" }>;

function PerformanceRow({ item, total = false }: { item: RecordValue; total?: boolean }) {
  const rate = typeof item.returnPercent === "string" && item.returnPercent.endsWith("%")
    ? decimal(item.returnPercent.slice(0, -1)) : null;
  const scheme = direction();
  return <tr>
    <th scope="row">{total ? "合计" : label(item.name)} <span>{label(item.currency)}</span></th>
    <td><PositionAmount value={decimal(item.netFlow)} visible /></td>
    <td><PositionAmount value={decimal(item.profit)} scheme={scheme} visible /></td>
    <td>{rate === null ? "—" : <span className="profit-color-value" data-profit-color-scheme={scheme}
      data-profit-direction={profitDirection(rate)}>{signedAmount(rate)}%</span>}</td>
  </tr>;
}

const PerformanceTable = memo(function PerformanceTable({ value, compact }: { value: RecordValue; compact?: boolean }) {
  const books = rows(value.books).filter(book => book.active);
  const profit = decimal(value.profit);
  const rate = typeof value.returnPercent === "string" && value.returnPercent.endsWith("%")
    ? decimal(value.returnPercent.slice(0,-1)) : null;
  const showTotal = books.length !== 1 || books[0].currency !== value.currency;
  const table = <div className="assistant-table-wrap">
      <table aria-label="账本收益">
        <caption>{label(value.startDay)} 至 {label(value.endDay)}</caption>
        <thead><tr><th scope="col">账本</th><th scope="col">净流入</th><th scope="col">盈亏</th><th scope="col">收益率</th></tr></thead>
        <tbody>{books.map((book, index) => <PerformanceRow item={book} key={index} />)}</tbody>
        {showTotal && <tfoot><PerformanceRow item={value} total /></tfoot>}
      </table>
    </div>;
  return <div className={compact ? "assistant-data assistant-summary" : "assistant-data"}>
    {profit !== null && <div className="assistant-profit">
      <span>{label(value.startDay)} 至 {label(value.endDay)} · {value.estimated ? "估算盈亏" : "盈亏"} · {label(value.currency)}</span>
      <div><strong>{signedAmount(profit, formatAssetAmount)}</strong>
        {rate !== null && <span className="profit-color-value" data-profit-color-scheme={direction()}
          data-profit-direction={profitDirection(rate)}>{signedAmount(rate)}%</span>}
      </div>
    </div>}
    {compact ? <details className="assistant-extra">
      <summary>分账明细<VibeIcon name="chevron" still /></summary>{table}
    </details> : table}
    <div className="assistant-flows"><span>入金 <PositionAmount value={decimal(value.incoming)} visible /></span>
      <span>出金 <PositionAmount value={withdrawalMagnitude(decimal(value.outgoing))} visible /></span>
      {label(value.currency)}
    </div>
    {books.map((book,index) => (!!book.openingCarriedFrom || !!book.closingCarriedFrom) && <span key={index}>
      {label(book.name)} 估算 · {typeof book.openingCarriedFrom==="string" && "期初沿用 "+book.openingCarriedFrom+" "}
      {typeof book.closingCarriedFrom==="string" && "期末沿用 "+book.closingCarriedFrom}
    </span>)}
    {rows(value.carriedRates).map(item=><span key={label(item.quote)}>{label(item.quote)} 汇率沿用 {label(item.day)}</span>)}
    {books.map((book, index) => typeof book.issue === "string" && book.issue &&
      <span key={index}>{book.issue}</span>)}
  </div>;
});

const PositionsTable = memo(function PositionsTable({ value, allocation, question, view }: {
  value: RecordValue; allocation: boolean; question: string; view?: AssistantView;
}) {
  const [expanded, setExpanded] = useState(false);
  const positions = rows(Array.isArray(value.largest) ? value.largest : value.positions);
  const hasCategories = allocation && Array.isArray(value.categories);
  const hasCosts = !allocation && positions.some(item => "averageCost" in item);
  const [detail, setDetail] = useState(view ? view === "categories" || view === "cost" :
    hasCategories ? !/集中度|风险|占比最高/.test(question) : /成本|浮盈|浮亏|盈亏/.test(question));
  const categories = hasCategories && (detail || !positions.length);
  const costs = hasCosts && detail;
  const items = categories ? rows(value.categories) : positions;
  const asOf = isIsoInstant(value.latestSnapshot) ? formatShanghaiDateTime(value.latestSnapshot) : null;
  const scope = typeof value.scope === "string" ? value.scope : "";
  const title = scope + (categories ? "资产配置" : allocation ? "主要持仓" : costs ? "持仓成本与浮盈亏" : "持仓明细");
  const switchable = hasCosts || (hasCategories && positions.length > 0);
  const truncated = items.length > 5;
  const shown = truncated && !expanded ? items.slice(0, 5) : items;
  return <div className="assistant-data">
    <div className="assistant-table-header">
      {switchable ? <VibeSegmentedControl label="查看数据"
        options={[{ value: "main", label: allocation ? "主要持仓" : "市值占比" }, { value: "detail", label: allocation ? "资产类别" : "成本与浮盈亏" }]}
        value={detail ? "detail" : "main"} onValueChange={key => { setDetail(key === "detail"); setExpanded(false); }} /> :
        <span>{title}</span>}
      <span>{label(value.currency)}{asOf && " · " + asOf}</span>
    </div>
    {typeof value.gaps === "string" && value.gaps && <span role="status">{value.gaps}</span>}
    <div className="assistant-table-wrap">
      <table aria-label={title}>
        <thead><tr>
          <th scope="col">{categories ? "类别" : "资产"}</th>
          {!allocation && <th scope="col">数量</th>}
          <th scope="col">{costs ? "成本价" : "市值"}</th><th scope="col">{costs ? "浮盈亏" : "占比"}</th>
        </tr></thead>
        <tbody>{shown.map((item, index) => {
          const quantity = decimal(item.quantity);
          return <tr key={index}>
            <th scope="row">{label(categories ? item.label : item.symbol)}</th>
            {!allocation && <td>{quantity === null ? "—" : formatAssetQuantity(quantity)}</td>}
            <td><PositionAmount value={decimal(categories ? item.amount : costs ? item.averageCost : item.value)} visible /></td>
            <td>{costs ? <PositionAmount value={decimal(item.floatingProfit)} visible scheme={direction()} /> : label(item.share)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    {truncated && <VibeButton variant="text" type="button" size="compact" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{expanded ? "收起明细" : "再看 " + (items.length - shown.length) + " 项"}
      <VibeIcon name="chevron" still /></VibeButton>}
    {typeof value.omitted === "number" && value.omitted > 0 && <span>工具只返回市值前 {items.length} 项，另有 {value.omitted} 项。</span>}
    {!items.length && <span>没有可拆分的明细。</span>}
    <div className="assistant-row"><span>{scope ? scope + "总资产" : "总资产"}</span>
      <PositionAmount value={decimal(value.total)} unit={label(value.currency)} visible />
    </div>
    {!value.complete && <span>部分来源未更新，显示最近可用快照。</span>}
    {(!!value.detailGaps || !!value.aggregateOnly) && <span>部分来源明细不全，明细之和可能与总额不同。</span>}
  </div>;
});

function PositionCard({ value, item }: { value: RecordValue; item: RecordValue }) {
  const quantity = decimal(item.quantity);
  const time = isIsoInstant(value.latestSnapshot) ? formatShanghaiDateTime(value.latestSnapshot) : null;
  return <section className="assistant-data assistant-summary" aria-label="单项持仓">
    <div className="assistant-table-header">
      <strong>{label(item.symbol)}</strong>
      <span>{time}</span>
    </div>
    <div className="assistant-row"><span>持仓市值</span>
      <PositionAmount value={decimal(item.value)} unit={label(value.currency)} visible />
    </div>
    <div className="assistant-row"><span>持有数量</span><span>{quantity === null ? "—" : formatAssetQuantity(quantity)}</span></div>
    <div className="assistant-row"><span>占{value.scope ? label(value.scope) : ""}总资产</span><span>{label(item.share)}</span></div>
    {!value.complete && <span>部分来源未更新，显示最近可用快照。</span>}
    {(!!value.detailGaps || !!value.aggregateOnly) && <span>部分来源明细不全，明细之和可能与总额不同。</span>}
    <details className="assistant-extra">
      <summary>持仓明细<VibeIcon name="chevron" still /></summary>
      <PositionsTable value={value} allocation={false} question="" />
    </details>
  </section>;
}

function Evidence({ call, ask, disabled, question, view }: ChatActions & { call: ToolStep; question: string; view?: AssistantView }) {
  const value = call.output;
  if (!isRecord(value) || value.issue) return null;
  if (call.scenario) return <>
    <ScenarioCard result={call.scenario} scope={typeof value.scope === "string" ? value.scope : ""} />
    {!value.complete && <span className="assistant-hint">按最近可用快照试算，部分来源未更新。</span>}
  </>;
  if (call.name === "performance") return <PerformanceTable value={value} compact={view === "card"} />;
  if (call.name === "holdings" || call.name === "allocation") {
    const items = rows(value.positions);
    if (view === "card" && call.name === "holdings" && items.length === 1) return <PositionCard value={value} item={items[0]} />;
    return <PositionsTable value={value} allocation={call.name === "allocation"} question={question} view={view} />;
  }
  return <ExtraEvidence name={call.name} value={value} ask={ask} disabled={disabled} tableOnly={view === "table"} />;
}

function ReplyProgress({ steps }: { steps: AssistantStep[] }) {
  const calls = steps.filter(step => step.kind === "tool");
  const pending = calls.find(call => call.output === undefined);
  const label = pending ? tools[pending.name] ?? "正在查询" : calls.length ? "正在整理回答"
    : steps.length ? "正在分析问题" : "正在连接模型";
  return <div className="assistant-progress" role="status">
    <span aria-hidden="true"><i /><i /><i /></span>{label}
  </div>;
}

function Basis({ call }: { call: ToolStep }) {
  const value = call.output;
  if (!isRecord(value)) return <p>正在读取数据…</p>;
  if (typeof value.issue === "string") return <p>{value.issue}</p>;
  const start = isIsoInstant(value.earliestSnapshot) ? formatShanghaiDateTime(value.earliestSnapshot) : undefined;
  const end = isIsoInstant(value.latestSnapshot) ? formatShanghaiDateTime(value.latestSnapshot) : undefined;
  const period = typeof value.startDay === "string" && typeof value.endDay === "string"
    ? value.startDay + " 至 " + value.endDay : undefined;
  const scope = typeof value.scope === "string" && value.scope ? value.scope : typeof value.book === "string" ? value.book :
    end ? "全部账户" : undefined;
  const details = [scope, value.currency, period, end && (start && start !== end ? start + " 至 " + end : end)]
    .filter(item => typeof item === "string").join(" · ");
  return <>
    {details && <p>{details}</p>}
    {typeof value.gaps === "string" && value.gaps && <p>{value.gaps}</p>}
    {typeof value.basis === "string" && <p>{value.basis.replace("null 表示缺少依据。", "缺少依据的金额显示为「—」。")}</p>}
    {typeof value.assumption === "string" && <p>{value.assumption}</p>}
  </>;
}

function ToolReceipt({ call }: { call: ToolStep }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>工具参数与回执</summary>
    {open && <>
      <pre>{call.name + " " + JSON.stringify(call.input, null, 2)}</pre>
      <pre>{call.output === undefined ? "读取中…" : JSON.stringify(call.output, null, 2)}</pre>
    </>}
  </details>;
}

function RunSteps({ steps }: { steps: AssistantStep[] }) {
  const calls = steps.filter(step => step.kind === "tool");
  const last = steps.find(step => step.kind === "finish");
  const context = steps.find(step => step.kind === "context");
  const label = calls.length ? "查看依据" : "查看运行过程";
  return <details className="assistant-steps">
    <summary><VibeIcon name="database" still />{label}
      <VibeIcon name="chevron" still /></summary>
    {steps.map((step, index) => step.kind === "review" ? <p key={index}>{step.note}</p> :
      step.kind !== "tool" ? null : <section key={index}>
      <strong>{step.skill ?? tools[step.name] ?? step.name}</strong>
      <Basis call={step} />
      <ToolReceipt call={step} />
    </section>)}
    {context && <p>{context.service && context.service + " / "}{context.model} · 上海日期 {context.day} · 携带 {context.messages} 条历史消息</p>}
    {last && <p>{last.rounds} 轮模型请求 · {(last.elapsedMs / 1000).toFixed(1)} 秒</p>}
  </details>;
}

// 账本可能在确认前被用户更改。以后续实际保存的账本为准，不能沿用草稿的归属。
function followUps(message: AssistantMessage) {
  const prompts = message.parts.find(part => part.type === "data-suggestions")?.data ?? [];
  const card = fundingCard(message);
  if (card?.state !== "saved" || !card.fields.bookId) return prompts;
  const name = investmentBook(card.fields.bookId).name;
  if (card.fields.kind==="valuation") return [name+"估值明细", name+"本月收益如何"];
  if (card.fields.target) return [name+"出入金流水", name+"本月净流入多少"];
  const matched = prompts.map(prompt => prompt
    .replace(/(?:该|这个|本)(?:美股|A股|虚拟货币)?账本/g, name)
    .replace(/(美股|A股|虚拟货币)(?:账本|账户)/g, "$1"))
    .filter(prompt => prompt.includes(name) && !INVESTMENT_BOOKS.some(row => row.name !== name && prompt.includes(row.name)));
  return matched.length ? [...new Set(matched)] : [name + "本月净流入多少", name + "近 30 天收益如何"];
}

type ChatActions = {
  disabled: boolean;
  ask?: (text: string) => void;
  funding?: FundingEditor;
  quote?: (id: string) => void;
  edit?: (message: AssistantMessage) => void;
  repeat?: (message: AssistantMessage) => void;
};

function CopyAnswer({ content }: { content: RefObject<HTMLElement | null> }) {
  const [state, setState] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!state) return;
    const timer = window.setTimeout(() => setState(undefined), state === "failed" ? 4500 : 1800);
    return () => window.clearTimeout(timer);
  }, [state]);
  return <>
    <VibeButton type="button" variant="text" shape="square" size="compact" aria-label="复制回答" title="复制回答"
      onClick={async () => {
        // 仅复制界面上读到的正文，排除被过滤的图片、链接地址和标记。
        const nodes = content.current?.querySelectorAll<HTMLElement>(":scope > .assistant-prose");
        if (!nodes?.length) return;
        const text = Array.from(nodes, node => node.innerText.replaceAll("\u00a0", " ").trim()).join("\n\n");
        try {
          await navigator.clipboard.writeText(text);
          setState("copied");
        } catch {
          if (nodes.length === 1 && nodes[0].isConnected) window.getSelection()?.selectAllChildren(nodes[0]);
          setState("failed");
        }
      }}><VibeIcon name={state === "copied" ? "check" : "copy"} still /></VibeButton>
    <span className={state === "failed" ? "assistant-hint" : "assistant-announcement"} role="status">
      {state === "failed" ? "请手动复制正文" : state === "copied" && "已复制回答"}
    </span>
  </>;
}

const words = new Intl.Segmenter("zh-CN", { granularity: "word" });

function withoutPlacementLabel(text: string) {
  const trimmed = text.trimEnd();
  const cleaned = trimmed.replace(/(^|\n)[ \t]*[^\n]{0,36}(?:->|→|[:：])[ \t]*$/u, "$1");
  return cleaned === trimmed ? text : cleaned;
}

function streamingText(text: string) {
  // GFM 表格可省略两侧竖线。暂存表头和未收全的行，完整行末尾的数字无需再截断。
  const raw = text.replace(/\r\n?/g, "\n");
  const boundary = raw.lastIndexOf("\n\n");
  const start = boundary < 0 ? 0 : boundary + 2;
  const lines = raw.slice(start).split("\n");
  let end = raw.length;
  let offset = start;
  for (const [index, line] of lines.entries()) {
    const pipe = line.search(/(?<!\\)\|/);
    if (pipe >= 0 && /^[ \t:|-]*$/.test(lines[index + 1] ?? "") && !isWithinCodeBlock(raw, offset + pipe)) {
      end = lines.length - index >= 4 ? raw.lastIndexOf("\n") : offset;
      break;
    }
    offset += line.length + 1;
  }
  const prose = end < raw.length ? raw.slice(0, end).trimEnd() : raw.replace(/[+−$¥￥-]?\d[\d.,]*$/u, "");
  return remend(prose, {
    pendingInlineMarkers: true, linkMode: "text-only",
  });
}

// 收尾时保留同一段落节点，移除分词用的 span，不打断仍在进行的入场动画。
const StreamingContext = createContext(false);
function StreamingParagraph({ children }: { children?: ReactNode }) {
  if (!useContext(StreamingContext)) return <p>{children}</p>;
  return <p>{Children.map(children, child => typeof child !== "string" ? child :
    Array.from(words.segment(child), ({ index, segment }) => <span key={index}>{segment}</span>))}</p>;
}

// 编辑下一条问题时，不重复解析历史回答中的 Markdown。
const ReplyText = memo(function ReplyText({ text, running }: { text: string; running: boolean }) {
  return <StreamingContext value={running}>
    <Markdown skipHtml remarkPlugins={[remarkGfm]} disallowedElements={["img", "a", "input"]} unwrapDisallowed
      components={{ p: StreamingParagraph }}>
      {text.replace(/(\d) +(?=USD|CNY|HKD|RMB|美元|港元|人民币|[%％])/gi, "$1\u00a0")}
    </Markdown>
  </StreamingContext>;
});

const Question = memo(function Question({ message, quoted }: { message: AssistantMessage; quoted?: AssistantMessage }) {
  return <div className="assistant-question"><span>
    {quoted && <span className="assistant-quoted"><VibeIcon name="reply" still /><span>{previewText(displayText(quoted))}</span></span>}
    {message.metadata?.displayParts?.map((part, index) => typeof part === "string" ? part :
      <span key={index} className="assistant-reference" title={part.label}>
        <VibeIcon name={part.icon} still /><span className="assistant-tag-label">{part.label.slice(1)}</span>
      </span>) ?? displayText(message).replace(/^(更正|作废)记录 #[a-f0-9]{16}$/i,"$1所选记录")}
  </span></div>;
});

// 已经读过的段落和卡片保持在原位。只编排流中新增的块，包括同一帧内到达的多个片段。
function useReplyOrder(running: boolean, message?: AssistantMessage) {
  const content = useRef<HTMLElement>(null);
  const sequence = useRef<{ shown: WeakSet<Element>; next: number } | null>(null);
  useLayoutEffect(() => {
    if (!content.current || (!running && !sequence.current)) return;
    const cursor = sequence.current ?? { shown: new WeakSet<Element>(), next: 0 };
    sequence.current = running ? cursor : null;
    const nodes = content.current.querySelectorAll(":scope > .assistant-prose > *, :scope > :not(.assistant-prose, .assistant-progress)");
    const blocks = Array.from(nodes).filter(node => !cursor.shown.has(node));
    if (!blocks.length) return;
    for (const block of blocks) cursor.shown.add(block);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const style = getComputedStyle(content.current);
    const time = style.getPropertyValue("--vibe-duration-fast").trim();
    const duration = parseFloat(time) * (time.endsWith("ms") ? 1 : 1000);
    const easing = style.getPropertyValue("--ease").trim();
    const now = performance.now();
    const afterProse = blocks[0].previousElementSibling?.classList.contains("assistant-prose");
    cursor.next = Math.max(cursor.next, afterProse ? now + duration / 2 : now);
    const gap = Math.min(duration / 2, Math.max(0, now + duration * 3 - cursor.next) / blocks.length);
    for (const block of blocks) {
      const delay = cursor.next - now;
      cursor.next += gap;
      if (!delay && block.parentElement?.hasAttribute("data-streaming")) continue;
      block.animate([
        { opacity: 0, visibility: "hidden", transform: "translateY(var(--vibe-space-1))" },
        { opacity: 1, visibility: "visible", transform: "translateY(0)" },
      ], { duration, easing, fill: "backwards", delay });
    }
  }, [running, message]);
  return content;
}

const Answer = memo(function Answer({ question, message, running, ...actions }: ChatActions & {
  question: AssistantMessage; message?: AssistantMessage; running: boolean;
}) {
  const content = useReplyOrder(running, message);
  const parts = message?.parts ?? [];
  const steps: AssistantStep[] = [];
  const calls = new Map<string, ToolStep>();
  for (const part of parts) {
    if (part.type !== "data-step") continue;
    const step = part.data;
    steps.push(step);
    if (part.id && step.kind === "tool" && isRecord(step.output) && !step.output.issue) calls.set(part.id, step);
  }
  const prompt = displayText(question);
  const card = fundingCard(message);
  const blocks: ReactNode[] = [];
  const used = new Set<string>();
  const hiddenText = new Set<string>();
  const rendered = new Set<string>();
  for (const [index, part] of parts.entries()) {
    if (part.type === "text") {
      const streaming = running && part.state !== "done";
      const body = !running && card?.state === "pending" && !actions.funding ? "这张草稿已由新卡片替代，未保存。" :
        actions.funding?.state?.check ? "" : part.text;
      const prose = calls.size ? withoutMarkdownTables(body) : body;
      const text = streaming ? streamingText(withoutPlacementLabel(prose)) : prose.trim();
      if (text) blocks.push(<div className="assistant-prose" key={"text-" + index} data-streaming={streaming || undefined}
        role={card?.state === "cancelled" ? "status" : undefined}>
        <ReplyText text={text} running={streaming} />
      </div>);
    } else if (part.type === "data-view" && part.id && !card) {
      const view = typeof part.data === "string" ? part.data : part.data.kind;
      const step = typeof part.data === "string" ? part.id : part.data.step;
      const call = calls.get(step);
      if (!call) continue;
      const key = step + ":" + view;
      if (view === "text") hiddenText.add(step);
      else {
        used.add(step);
        if (!rendered.has(key)) blocks.push(<Evidence key={"view-" + key} call={call} question={prompt}
          view={view} ask={actions.ask} disabled={actions.disabled} />);
      }
      rendered.add(key);
    }
  }
  return <article className="assistant-answer" ref={content}>
    {blocks.length ? blocks : running && <ReplyProgress steps={steps} />}
    {!running && message && <>
      {card ? <Funding id={message.id} card={card} editor={actions.funding} disabled={actions.disabled} />
        : <UnplacedResults calls={calls} used={used} hidden={calls.size > 0 && Array.from(calls.keys()).every(id => hiddenText.has(id))}
          question={prompt} {...actions} />}
      <AnswerActions question={question} message={message} steps={steps} content={content} {...actions} />
    </>}
  </article>;
});

// 模型未指定展示位置或解读中断时，保留可核对的本机结果。不要在文末再次渲染已编排的组件。
function UnplacedResults({ calls, used, hidden, question, ask, disabled }: ChatActions & {
  calls: Map<string, ToolStep>; used: Set<string>; hidden: boolean; question: string;
}) {
  // 已经有组件被放回正文时，未选用的查询留在依据里，不在文末另排一套结果打断阅读。
  if (hidden || used.size) return null;
  const all = Array.from(calls.values());
  const main = all.findLast(step => step.scenario) ?? all.findLast(step => step.name === "performance") ??
    (/集中度|配置|风险/.test(question) && all.find(step => step.name === "allocation") || all[0]);
  return Array.from(calls, ([id, call]) => {
    if (used.has(id)) return null;
    const result = <Evidence key={id} call={call} question={question} ask={ask} disabled={disabled} />;
    return !used.size && (call === main || call.skill) ? result : <details key={id} className="assistant-extra">
      <summary>{call.skill ?? tools[call.name] ?? call.name}<VibeIcon name="chevron" still /></summary>{result}
    </details>;
  });
}

function AnswerActions({ question, message, steps, content, funding, disabled, ask, quote, edit, repeat }: ChatActions & {
  question: AssistantMessage; message: AssistantMessage; steps: AssistantStep[]; content: RefObject<HTMLElement | null>;
}) {
  const card = fundingCard(message);
  const suggestions = ask && followUps(message);
  const canRepeat = !card && !question.metadata?.replyTo && steps.some(step => step.kind === "tool") &&
    !steps.some(step => step.kind === "tool" && (step.name === "prepareFunding" || step.name === "prepareRecord"));
  const prompt = displayText(question);
  return <>
    <div className="assistant-response-tools">
      {steps.length > 0 && <RunSteps steps={steps} />}
      {(!card || card.state === "cancelled" || funding?.expired) && <div className="assistant-message-actions">
        {!card && <CopyAnswer content={content} />}
        {!card && quote && <VibeButton type="button" variant="text" shape="square" size="compact" aria-label="引用回答" title="引用回答"
          onClick={() => quote(message.id)}><VibeIcon name="reply" still /></VibeButton>}
        {edit && !/^(更正|作废)记录 #/.test(prompt) &&
          <VibeButton type="button" variant="text" shape="square" size="compact" aria-label="编辑原问题" title="编辑原问题"
            onClick={() => edit(question)}><VibeIcon name="edit" still /></VibeButton>}
        {repeat && canRepeat && <VibeButton type="button" variant="text" shape="square" size="compact"
          aria-label="重新查询" title="重新查询，保留原回答" onClick={() => repeat(question)}>
          <VibeIcon name="refresh" still />
        </VibeButton>}
      </div>}
    </div>
    {ask && !disabled && (!card || card.state === "saved") && !!suggestions?.length &&
      <div className="assistant-suggestions" role="group" aria-label="快捷追问">
        {suggestions.map(prompt => <VibeButton key={prompt} type="button" size="compact" variant="outline" wrap
          onClick={() => ask(prompt)}>{prompt}</VibeButton>)}
      </div>}
  </>;
}

function Turn({ question, answer, quoted, running, ...actions }: ChatActions & {
  question: AssistantMessage; answer?: AssistantMessage; quoted?: AssistantMessage; running: boolean;
}) {
  const [sentHere] = useState(running && !answer);
  return <div className="assistant-turn" data-sent={sentHere || undefined}>
    <Question message={question} quoted={quoted} />
    <Answer question={question} message={answer} running={running} {...actions} />
    {sentHere && <span className="assistant-announcement" role="status">
      {!running && answer && (actions.funding ? "记账卡已生成，请核对" : !fundingCard(answer) && "回答已完成")}
    </span>}
  </div>;
}

function scrollBehavior(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
}

export function Messages({ messages, running, funding, disabled, ask, edit, quote, repeat, contextStart, match, jumpTarget }: ChatActions & {
  messages: AssistantMessage[]; running: boolean; contextStart: number; match?: { turn: number };
  jumpTarget: HTMLDivElement | null;
}) {
  const log = useRef<HTMLDivElement>(null);
  const followEnd = useRef(false);
  const previousTop = useRef(0);
  const [below, setBelow] = useState(false);
  const question = messages.findLastIndex(message => message.role === "user");
  const questionId = messages[question]?.id;
  const checkScroll = useCallback((el: HTMLDivElement) => {
    const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
    setBelow(!followEnd.current && remaining > 20);
  }, []);
  // 编辑或出现校验提示时，优先露出卡片底部的确认动作，不滚动背后的资产页。
  const revealForm = useCallback(() => {
    const el = log.current;
    if (!el || running || !funding?.active) return;
    const form = el.querySelector(".assistant-funding:has(.assistant-funding-fields, .vibe-notice)");
    if (!form) return;
    const bounds = el.getBoundingClientRect();
    const box = form.getBoundingClientRect();
    if (box.bottom > bounds.bottom && box.top >= bounds.top) {
      el.scrollTop += Math.min(box.top - bounds.top, box.bottom - bounds.bottom + parseFloat(getComputedStyle(el).paddingTop));
    }
  }, [running, funding?.active]);
  useLayoutEffect(() => {
    const el = log.current;
    const turn = match ? el?.children.item(match.turn - 1) : el?.lastElementChild;
    if (!el || !(turn instanceof HTMLElement)) return;
    followEnd.current = false;
    // 超长问题也要露出回复的开头。滚动只作用于对话，不带动背后的资产页。
    const top = turn.offsetTop - parseFloat(getComputedStyle(el).paddingTop);
    const height = turn.firstElementChild?.clientHeight ?? 0;
    const target = top + (match ? 0 : Math.max(0, height - el.clientHeight / 2));
    const nearby = Math.abs(target - el.scrollTop) < el.clientHeight * 1.5;
    el.scrollTo({ top: target, behavior: nearby && turn.hasAttribute("data-sent") ? scrollBehavior() : "instant" });
    checkScroll(el);
  }, [questionId, match, checkScroll]);
  useLayoutEffect(() => {
    const el = log.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (running && followEnd.current) el.scrollTop = el.scrollHeight;
      revealForm();
      checkScroll(el);
    });
    observer.observe(el);
    if (el.lastElementChild) observer.observe(el.lastElementChild);
    return () => observer.disconnect();
  }, [questionId, running, checkScroll, revealForm]);
  useLayoutEffect(() => {
    const el = log.current;
    if (!running && el && followEnd.current) {
      el.scrollTop = el.scrollHeight;
      followEnd.current = false;
    }
  }, [running]);
  useLayoutEffect(revealForm, [revealForm, funding?.state?.editing, funding?.state?.problem, funding?.state?.duplicate]);
  return <div className="assistant-transcript">
    <div ref={log} className="assistant-messages" role="log" tabIndex={0} aria-label="对话内容" aria-live="off"
      onScroll={event => {
        const el = event.currentTarget;
        const turn = el.lastElementChild;
        if (el.scrollTop < previousTop.current) followEnd.current = false;
        else if (running && turn instanceof HTMLElement && el.scrollTop > turn.offsetTop &&
          el.scrollHeight - el.scrollTop - el.clientHeight < 8) followEnd.current = true;
        previousTop.current = el.scrollTop;
        checkScroll(el);
      }}>
      {messages.map((message, index) => {
        if (message.role !== "user") return null;
        const answer = messages[index + 1];
        const replyTo = message.metadata?.replyTo;
        return <Turn key={message.id} question={message} answer={answer} running={running && index === question}
          quoted={replyTo ? messages.find(item => item.id === replyTo) : undefined}
          edit={edit} quote={index >= contextStart ? quote : undefined}
          funding={answer && answer.id === funding?.active ? funding : undefined} disabled={disabled}
          repeat={index === question ? repeat : undefined} ask={index === question ? ask : undefined} />;
      })}
    </div>
    {below && jumpTarget && createPortal(<VibeButton type="button" variant="outline" shape="circle" size="compact"
      className="assistant-latest" aria-label="跳到最新消息" title="跳到最新消息" onClick={() => {
        const el = log.current;
        if (!el) return;
        followEnd.current = running;
        el.focus({ preventScroll: true });
        el.scrollTo({ top: el.scrollHeight, behavior: scrollBehavior() });
      }}><VibeIcon name="chevron" still /></VibeButton>, jumpTarget)}
  </div>;
}
