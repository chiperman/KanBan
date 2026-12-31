import { Textarea } from "@ui-sdk/react/textarea";
import { useRef, useState } from "react";
import { VibeButton } from "../vibe/vibe-button";
import { VibeDisclosure } from "../vibe/vibe-disclosure";
import { VibeSearchField } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { Loss, Scope, type Chart } from "./analysis";
import { money, original, simulate, snapshot, type Scenario, type Trial } from "./sample";

export type Thread = Scenario & {
  id: number;
  sample: boolean;
  chart: Chart;
  follow: boolean;
  draft: string | null;
};

export function newThread(id: number, sample = false): Thread {
  return { id, sample, ...original, chart: "composition", follow: false, draft: null };
}

function draftSummary(thread: Thread) {
  const text = thread.draft?.trim().replace(/\s+/g, " ");
  if (!text) return thread.follow ? simulate(thread).condition : "";
  return Array.from(text).slice(0, 32).join("");
}

export function title(thread: Thread) {
  if (thread.sample) return "NVDA 下跌对组合的影响";
  return draftSummary(thread) || "新对话";
}

function historyTitle(thread: Thread) {
  const summary = draftSummary(thread);
  if (summary) return `草稿 ${thread.id} · ${summary}`;
  return `示例 ${thread.id} · ${title(thread)}`;
}

export function History({ threads, current, select, create, close }: {
  threads: Thread[];
  current: Thread;
  select(thread: Thread): void;
  create(): void;
  close(): void;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const matches = threads.filter(t => (t.sample || t.draft?.trim()) &&
    [historyTitle(t), title(t), t.draft, t.follow ? simulate(t).condition : ""].some(value => value?.toLowerCase().includes(query)));
  return <aside className="ap-drawer" aria-label="历史会话">
    <div className="ap-row">
      <h2>历史会话</h2>
      <VibeButton variant="text" size="compact" shape="square" aria-label="收起历史" onClick={close} autoFocus>
        <VibeIcon name="close" />
      </VibeButton>
    </div>
    <VibeButton onClick={create}><VibeIcon name="plus" />新对话</VibeButton>
    <VibeSearchField fieldId="assistant-search" label="搜索会话" hideLabel placeholder="搜索会话"
      value={search} onValueChange={setSearch} />
    {matches.length === 0 && <p>{query ? "没有匹配的会话" : "暂无历史会话"}</p>}
    {matches.map(t => <VibeButton key={t.id} variant={t === current ? "outline" : "text"} wrap
      aria-current={t === current ? "true" : undefined} onClick={() => select(t)}>
      {historyTitle(t)}
    </VibeButton>)}
    <small>仅保留在本页，刷新或锁定后清空。</small>
  </aside>;
}

const answer = simulate(original);

function SampleAnswer() {
  return <>
    <p className="ap-ask">如果 NVDA 跌 {answer.drop}%，我的总资产会变成多少？</p>
    <small>原回答示例　·　全部账户　·　12/28</small>
    <div>如果 NVDA 跌 {answer.drop}%，组合会从 <b>{money(answer.base)}</b> 降至 <b>{money(answer.total)}</b>，减少 {money(answer.loss)}（{answer.rate.slice(1)}）。<p>持有 {snapshot.shares} 股，单价由 {money(snapshot.price)} 降到 {money(answer.nextPrice)}。其余 {money(answer.other)} 不变，无期权。</p>
    </div>
    <VibeDisclosure className="ap-evidence" summary={<>2 项证据 <time dateTime="2026-12-28T16:00:00+08:00">12/28 16:00 · USD</time></>}>
      持仓快照　NVDA {snapshot.shares} 股 × {money(snapshot.price)}<br />
      账户汇总　其余 {money(answer.other)} · 无期权<br />
      全部账户 · {snapshot.time} · 模拟数据
    </VibeDisclosure>
  </>;
}

export function Conversation({ thread, change, trial }: {
  thread: Thread;
  change(patch: Partial<Omit<Thread, "id">>): void;
  trial: Trial;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const draft = thread.draft ?? (thread.follow ? trial.question : "");
  function follow(drop: number) {
    change({ drop, follow: true, draft: thread.draft || null });
    input.current?.focus();
  }
  return <>
    <div className="ap-messages">
      {thread.sample ? <>
        <SampleAnswer />
        <section className="ap-live" aria-label="当前试算">
          <div className="ap-row">
            <b>当前试算</b>
            <Scope trial={trial} change={change} location="chat-scope" />
          </div>
          <div className="ap-row" aria-live="polite" aria-atomic="true">
            <strong className="ap-amount">{money(trial.total)}</strong><Loss trial={trial} />
            <small>跌 {trial.drop}%</small>
          </div>
          <div className="ap-quick">
            <VibeButton size="compact" onClick={() => change({ drop: 30 })}>跌 30%</VibeButton>
            <VibeButton size="compact" onClick={() => follow(40)}>追问跌 40%</VibeButton>
            <VibeButton size="compact" variant="text" onClick={() => change(original)}>还原</VibeButton>
          </div>
        </section>
      </> : <div className="ap-empty">
        <h2>还没有对话</h2>
        <p>可以写下草稿，或打开模拟案例体验试算。</p>
        <VibeButton onClick={() => change({ sample: true })}>查看持仓试算示例</VibeButton>
      </div>}
    </div>
    <div className="ap-composer">
      {thread.follow && <div className="ap-row">
        <small>追问条件 · {trial.condition}</small>
        <VibeButton variant="text" size="compact" shape="square" aria-label="移除追问条件"
          onClick={() => change({ follow: false })}><VibeIcon name="close" /></VibeButton>
      </div>}
      <Textarea ref={input} rows={1} aria-label="追问草稿" placeholder="继续追问…" autoComplete="off"
        spellCheck={false} value={draft} onValueChange={draft => change({ draft })} />
      <div className="ap-row">
        <small>未连接模型</small>
        {thread.sample && <VibeButton variant="text" size="compact" onClick={() => follow(trial.drop)}>
          追问当前条件
        </VibeButton>}
        <VibeButton size="compact" disabled>发送</VibeButton>
      </div>
    </div>
  </>;
}
