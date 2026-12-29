import type { UIMessageStreamWriter } from "ai";
import type { AssistantMessage, AssistantStep, AssistantView } from "@/shared/assistant";
import { isRecord } from "@/shared/guards";
import { replyText } from "./suggestions";

type ToolStep = Extract<AssistantStep, { kind: "tool" }>;
type Choice = [AssistantView, string];
export type VisualView = Exclude<AssistantView, "text">;

export const visualViews = ["table", "card", "chart", "cost", "categories"] as const satisfies readonly VisualView[];

function choices(step: ToolStep): Choice[] {
  const result = step.output;
  if (!isRecord(result) || result.issue) return [];
  switch (step.name) {
    case "holdings": {
      const options: Choice[] = [["table", "持仓市值与占比表"]];
      const rows = Array.isArray(result.positions) ? result.positions : [];
      if (rows.some(row => isRecord(row) && "averageCost" in row)) options.push(["cost", "成本和浮盈亏表"]);
      if (rows.length === 1 && !result.gaps) options.push(["card", "单项持仓卡"]);
      return options;
    }
    case "allocation":
      return Array.isArray(result.categories) && result.categories.length
        ? [["table", "主要持仓表"], ["categories", "资产类别表"]]
        : [["table", "主要持仓表"]];
    case "performance":
      return result.profit == null ? [["table", "账本收支表"]] : [["table", "分账收益表"], ["card", "区间盈亏卡"]];
    case "scenario": return step.scenario ? [["card", "交互试算卡"]] : [];
    case "trend": return [["chart", "趋势图"], ["table", "按日数据表"]];
    case "historicalHoldings": return [["table", "历史持仓表"]];
    case "records": return [["table", "逐笔记录"]];
    case "market": return [["card", "公开市场信息卡"]];
    default: return [];
  }
}

const prefix = "[[view:";
const views = new Set<AssistantView>(["table", "card", "chart", "cost", "categories", "text"]);

export function requestedViews(question: string): VisualView[] {
  const intent = question.replace(
    /(?:请|需要)?\s*(?:严格)?按\s*[“"']?(?:文字|正文)(?:[^。！？\n]*?)(?:顺序|穿插)(?:[^。！？\n]*)/g,
    "",
  );
  const pattern =
    /资产类别表|成本(?:与浮盈亏)?表|交互试算卡|试算卡|持仓卡|趋势图|折线图|走势图|图表|卡片|表格|(?:主要持仓|持仓明细|持仓|按日数据|数据|明细|账本|分账|逐笔|历史持仓)表/g;
  const views = Array.from(intent.matchAll(pattern), ([label]) => {
    if (label.includes("资产类别")) return "categories";
    if (label.startsWith("成本")) return "cost";
    if (label.includes("卡")) return "card";
    if (label.includes("图")) return "chart";
    return "table";
  });
  // 同一类型只展示一次；末尾“文字、表格、文字、卡片”的顺序复述不会额外增加组件。
  return [...new Set(views)];
}

export function preferredViewTools(question: string): Partial<Record<VisualView, ToolStep["name"]>> {
  const preferred: Partial<Record<VisualView, ToolStep["name"]>> = {};
  if (/试算|涨跌|下跌|上涨|影响/.test(question)) preferred.card = "scenario";
  else if (/持仓/.test(question)) preferred.card = "holdings";
  if (/趋势|走势|折线/.test(question)) preferred.chart = "trend";
  if (/资产类别|资产配置|配置比例/.test(question)) preferred.categories = "allocation";
  if (/成本|浮盈|浮亏/.test(question)) preferred.cost = "holdings";
  if (/按日数据|收益走势|账本收益|收益率/.test(question)) preferred.table = "trend";
  else if (/持仓明细|持仓表|主要持仓/.test(question)) preferred.table = "holdings";
  else if (/净流入|盈亏|收益|账本/.test(question)) preferred.table = "performance";
  return preferred;
}

export function presentationDirection(view: VisualView, tool?: ToolStep["name"]) {
  if (view === "cost") return "本轮持仓的成本、浮盈亏和计算口径";
  if (view === "categories") return "本轮的资产类别构成、占比和集中度";
  if (view === "chart") return "本轮的走势摘要、时间范围和缺口口径";
  if (view === "card") {
    if (tool === "scenario") return "本轮的假设涨跌、持仓前后值和对总资产的影响";
    if (tool === "performance") return "本轮区间盈亏及其口径";
    if (tool === "holdings") return "本轮单项持仓的市值、数量和占比";
    return "当前组件对应的本轮查询结论";
  }
  if (tool === "holdings" || tool === "allocation") return "本轮的持仓市值、占比和集中度";
  if (tool === "performance") return "本轮的区间收益、账本贡献和资金口径";
  if (tool === "trend") return "同一份走势的按日观测和缺口口径";
  if (tool === "records") return "本轮的逐笔记录范围和笔数";
  if (tool === "historicalHoldings") return "本轮历史持仓的日期、范围和明细口径";
  return "当前表格对应的本轮查询结论";
}

// 兼容模型最自然的函数式指令。只在独占一行时转换，避免把正文里的说明误当组件。
function normalizeRenderCalls(raw: string) {
  let source = raw.replace(
    /renderView\s*\(\s*(\{[^{}\n]*\})\s*\)/gi,
    (whole, object: string) => {
      try {
        const call = JSON.parse(object) as { index?: unknown; view?: unknown };
        const index = Number(call.index);
        if (!Number.isInteger(index) || index < 1 || !views.has(call.view as AssistantView)) return whole;
        const marker = prefix + index + ":" + String(call.view) + "]]";
        return marker + " ".repeat(Math.max(0, whole.length - marker.length));
      } catch {
        return whole;
      }
    },
  );
  const call = "renderView(";
  for (let length = Math.min(call.length, source.length); length >= 3; length--) {
    if (source.toLowerCase().endsWith(call.slice(0, length).toLowerCase())) {
      source = source.slice(0, -length);
      break;
    }
  }
  const partial = /renderView\s*\([\s\S]*$/i.exec(source);
  if (partial) source = source.slice(0, partial.index);
  return source;
}

// 同一份有序片段同时用于流式输出与落库。模型只见本轮可选标记，不能传入组件属性、金额或操作。
export function createReply(
  writer: UIMessageStreamWriter<AssistantMessage>,
  steps: Map<string, AssistantStep>,
  preferred: Partial<Record<VisualView, ToolStep["name"]>> = {},
) {
  const parts: AssistantMessage["parts"] = [];
  const allowed = new Map<string, { id: string; kind: AssistantView }>();
  const placed = new Set<string>();
  let active: { type: "text"; text: string } | undefined;
  let textId = 0;
  let cursor = 0;
  let hasText = false;

  function instructions() {
    const menu: string[] = [];
    const examples: string[] = [];
    allowed.clear();
    for (const [id, step] of steps) {
      if (step.kind !== "tool") continue;
      const options = choices(step);
      if (!options.length) continue;
      const index = menu.length + 1;
      const labels = options.map(([kind, label]) => {
        const token = prefix + index + ":" + kind + "]]";
        allowed.set(token, { id, kind });
        return label + " -> renderView({\"index\":" + index + ",\"view\":\"" + kind + "\"})";
      });
      const example = options.find(([kind]) => kind !== "text" && !placed.has(id + ":" + kind));
      if (example) {
        examples.push("renderView({\"index\":" + index + ",\"view\":\"" + example[0] + "\"})");
      }
      const complete = options.every(([kind]) => placed.has(id + ":" + kind));
      menu.push(index + ". " + (step.skill ?? step.name) + "：" + (complete ? "已展示" : labels.join(" 或 ")));
    }
    if (!menu.length) return "";
    const example = examples.slice(0, 3).flatMap((call, index) => [
      ["正文一。", "正文二。", "正文三。"][index],
      call,
    ]);
    if (example.length) example.push("正文收尾。");
    return [
      "按阅读顺序回答。要展示某项查询结果时，先写对应的一段解释，再原样单独写一行 renderView 指令，然后继续下一段。每次只写一个组件前的短段，一次只展示一个组件。",
      "组件是回答中的阅读位置，不要在第一个组件前写完全部段落，也不要把多个组件连续堆到末尾。组件前的正文只给结论、解释或衔接，不逐行复述表格字段，不写项目符号清单。",
      "renderView 不是结束标志。同一组件最多一次。多项比较用 table，单个重点用 card，趋势用 chart，成本用 cost，资产类别用 categories。纯文字不是这里的组件选项。不要自行画 Markdown 表格。",
      ...example,
      ...menu,
    ].filter(Boolean).join("\n");
  }

  function say(chunk: string) {
    if (!active) {
      chunk = chunk.trimStart();
      if (!chunk) return;
      active = { type: "text", text: "" };
      parts.push(active);
      writer.write({ type: "text-start", id: String(++textId) });
      hasText = true;
    }
    if (!chunk) return;
    active.text += chunk;
    writer.write({ type: "text-delta", id: String(textId), delta: chunk });
  }

  function closeText() {
    if (!active) return;
    writer.write({ type: "text-end", id: String(textId) });
    active = undefined;
  }

  function append(id: string, kind: AssistantView) {
    const key = id + ":" + kind;
    if (placed.has(key)) return false;
    placed.add(key);
    closeText();
    const view = {
      type: "data-view" as const,
      id: key,
      data: { kind, step: id },
    };
    parts.push(view);
    writer.write(view);
    return true;
  }

  function place(token: string) {
    const parsed = /^\[\[view:\d+:([a-z]+)\]\]$/.exec(token);
    const fallback = parsed && views.has(parsed[1] as AssistantView)
      ? fallbackToken(parsed[1] as AssistantView)
      : null;
    const choice = allowed.get(fallback ?? token);
    return choice ? append(choice.id, choice.kind) : false;
  }

  function token(index: number, view: AssistantView) {
    return prefix + index + ":" + view + "]]";
  }

  function fallbackToken(view: AssistantView) {
    const matches = Array.from(allowed).filter(([, choice]) => choice.kind === view);
    const available = matches.filter(([, choice]) => !placed.has(choice.id + ":" + view));
    if (available.length === 1) return available[0][0];
    const wanted = visualViews.includes(view as VisualView) ? preferred[view as VisualView] : undefined;
    if (!wanted) return null;
    return available.find(([, choice]) => {
      const step = steps.get(choice.id);
      return step?.kind === "tool" && step.name === wanted;
    })?.[0] ?? null;
  }

  function resolveChoice(index: number, view: AssistantView) {
    if (allowed.has(token(index, view))) return view;
    const atIndex = Array.from(allowed).filter(([candidate]) =>
      candidate.startsWith(prefix + index + ":")
    );
    const kinds = new Set(atIndex.map(([, choice]) => choice.kind));
    if (kinds.size === 1) return kinds.values().next().value as AssistantView;
    const fallback = fallbackToken(view);
    if (fallback) {
      const match = /^\[\[view:\d+:([a-z]+)\]\]$/.exec(fallback);
      if (match?.[1] && views.has(match[1] as AssistantView)) return match[1] as AssistantView;
    }
    return null;
  }

  function callFor(view: AssistantView) {
    const available = Array.from(allowed).filter(([, choice]) =>
      choice.kind === view && !placed.has(choice.id + ":" + choice.kind)
    );
    const wanted = visualViews.includes(view as VisualView) ? preferred[view as VisualView] : undefined;
    const match = (wanted
      ? available.find(([, choice]) => {
          const step = steps.get(choice.id);
          return step?.kind === "tool" && step.name === wanted;
        })
      : undefined) ?? available[0];
    if (!match) return null;
    const index = /^\[\[view:(\d+):/.exec(match[0])?.[1];
    return index ? "renderView({\"index\":" + index + ",\"view\":\"" + view + "\"})" : null;
  }

  function canPlace(index: number, view: AssistantView) {
    return allowed.has(token(index, view)) || fallbackToken(view) !== null;
  }

  function placeChoice(index: number, view: AssistantView) {
    const preferred = token(index, view);
    return allowed.has(preferred) ? place(preferred) : place(fallbackToken(view) ?? "");
  }

  function placeKind(view: AssistantView) {
    const matches = Array.from(allowed).filter(([, choice]) =>
      choice.kind === view && !placed.has(choice.id + ":" + choice.kind)
    );
    const wanted = visualViews.includes(view as VisualView) ? preferred[view as VisualView] : undefined;
    const match = (wanted
      ? matches.find(([, choice]) => {
          const step = steps.get(choice.id);
          return step?.kind === "tool" && step.name === wanted;
        })
      : undefined) ?? matches[0];
    return match ? place(match[0]) : false;
  }

  function markTextOnly() {
    for (const [id, step] of steps)
      if (step.kind === "tool" && choices(step).length) append(id, "text");
  }

  function placedCount(view: AssistantView) {
    return Array.from(placed).filter(key => key.endsWith(":" + view)).length;
  }

  function unplacedCount(view: AssistantView) {
    return Array.from(allowed.values()).filter(choice =>
      choice.kind === view && !placed.has(choice.id + ":" + view)
    ).length;
  }

  // 只消费已确定的前缀。标记可能跨多个 delta，未闭合时暂存至行尾，不让半截标记漏进正文。
  function stream(
    raw: string,
    end = false,
    accept?: (index: number, view: AssistantView) => AssistantView | null,
    stop?: () => boolean,
  ) {
    const source = normalizeRenderCalls(replyText(raw));
    while (cursor < source.length && !stop?.()) {
      const next = source.slice(cursor).search(/[`\[]/);
      if (next < 0) {
        say(source.slice(cursor));
        cursor = source.length;
        break;
      }
      say(source.slice(cursor, cursor + next));
      cursor += next;
      // 有些模型会给标记套行内代码或围栏。只去掉包裹标记的反引号，普通 Markdown 原样保留。
      const wrap = /^(`{1,3})\s*/.exec(source.slice(cursor));
      const at = cursor + (wrap?.[0].length ?? 0);
      const head = source.slice(at, at + prefix.length).split(/[\r\n]/, 1)[0].toLowerCase();
      if (head.length < prefix.length && prefix.startsWith(head)) {
        if (!end && at + head.length === source.length) break;
        if (head.startsWith("[[v")) {
          cursor = at + head.length;
          continue;
        }
      }
      if (head !== prefix) {
        say(wrap?.[0] ?? "[");
        cursor = wrap ? at : at + 1;
        continue;
      }
      const stop = source.indexOf("]]", at + prefix.length);
      const newline = source.indexOf("\n", at + prefix.length);
      if (newline >= 0 && (stop < 0 || newline < stop)) {
        cursor = newline;
        continue;
      }
      if (stop < 0) break;
      let after = stop + 2;
      if (wrap) {
        const rest = source.slice(after).trimStart();
        if (!end && wrap[1].startsWith(rest) && rest.length < wrap[1].length) break;
        if (rest.startsWith(wrap[1])) after = source.length - rest.length + wrap[1].length;
      }
      cursor = after;
      const marker = source.slice(at, stop + 2).toLowerCase();
      const parsed = /^\[\[view:(\d+):([a-z]+)\]\]$/.exec(marker);
      if (!accept) place(marker);
      else if (parsed && views.has(parsed[2] as AssistantView)) {
        const view = accept(Number(parsed[1]), parsed[2] as AssistantView);
        if (view && !place(token(Number(parsed[1]), view))) place(fallbackToken(view) ?? "");
      }
    }
    if (stop?.()) {
      closeText();
      cursor = 0;
      return;
    }
    if (end) {
      closeText();
      cursor = 0;
    }
  }

  function reset() {
    if (parts.length) {
      writer.write({ type: "reset-step" });
      for (const [id, data] of steps) writer.write({ type: "data-step", id, data });
    }
    parts.length = 0;
    placed.clear();
    active = undefined;
    cursor = 0;
    hasText = false;
  }

  return {
    parts,
    instructions,
    say,
    stream,
    closeText,
    reset,
    canPlace,
    resolveChoice,
    callFor,
    placeChoice,
    placeKind,
    markTextOnly,
    placedCount,
    unplacedCount,
    get hasText() { return hasText; },
  };
}
