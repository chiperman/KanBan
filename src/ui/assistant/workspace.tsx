"use client";

import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import { Textarea } from "@ui-sdk/react/textarea";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { AssistantState, Reading, Turn } from "@/shared/assistant";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { useWorkbenchDisplayPreferences } from "../workbench-display-preferences";
import { useAssetRefresh } from "../asset-refresh-provider";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon, type VibeIconName } from "../vibe/vibe-icon";
import { VibeSearchField, VibeSelect } from "../vibe/vibe-field";
import { VibeCheckbox } from "../vibe/vibe-choice-control";
import { formatShanghaiDateTime } from "../shanghai-date-time";
import { AccessChanged, request, type Request } from "./client";
import { describe, issue, type Query } from "./selection";
import { Analysis, asQuery, Evidence, Summary, type View } from "./reading";
import { Conditions } from "./conditions";
import { Models, Journal, Briefs, type Entry } from "./tools";

type Pane = "history" | "conditions" | "models" | "journal" | "briefs";
type Thread = {
  id: string; text: string; model: string | null; query: Query; view: View;
  reading?: Reading; entry?: Entry; error?: string;
};
function fresh(state: AssistantState, currency: Query["selection"]["currency"], turn?: Turn): Thread {
  return {
    id: turn?.thread ?? crypto.randomUUID(), text: "", model: null, view: { chart: "chart" },
    query: turn ? asQuery(turn) : { kind: "overview", selection: {
      scope: { kind: "all" }, currency, start: state.today, end: state.today, trial: null,
    } },
  };
}

function Icon({ label, name, act }: { label: string; name: VibeIconName; act(): void }) {
  return <VibeButton size="compact" variant="text" shape="square" aria-label={label} title={label} onClick={act}>
    <VibeIcon name={name} />
  </VibeButton>;
}

type ModalProps = { onModalChange(active: boolean): void };

export function Assistant({ onModalChange }: ModalProps) {
  const { showSensitiveInfo: visible } = useWorkbenchDisplayPreferences();
  const [started, start] = useState(false);
  const [open, show] = useState(false);
  const [error, fail] = useState("");
  const launcher = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const clear = () => flushSync(() => { start(false); show(false); fail(""); });
    window.addEventListener(OWNER_LOCK_EVENT, clear);
    window.addEventListener("pagehide", clear);
    return () => {
      window.removeEventListener(OWNER_LOCK_EVENT, clear);
      window.removeEventListener("pagehide", clear);
    };
  }, []);
  function close() {
    show(false);
    requestAnimationFrame(() => launcher.current?.focus());
  }
  return <>
    {visible && !open && <VibeButton ref={launcher} variant="primary" className="ap-launch aa-launch"
      onClick={() => { start(true); show(true); fail(""); }}><VibeIcon name="assistant" />资产助手</VibeButton>}
    {visible && open && error && <div className="aa-notice">
      <p role="alert">{error}</p>
      <VibeButton onClick={() => { fail(""); start(true); }}>重新读取</VibeButton>
      <VibeButton variant="text" onClick={close}>关闭</VibeButton>
    </div>}
    {started && <Session onModalChange={onModalChange} open={open && visible} close={close} denied={message => { start(false); fail(message); }} />}
  </>;
}

function Session({ open, close, denied, onModalChange }: ModalProps & { open: boolean; close(): void; denied(message: string): void }) {
  const [state, update] = useState<AssistantState>();
  const { currency, toggleSensitiveInfo } = useWorkbenchDisplayPreferences();
  const { dataChanged } = useAssetRefresh();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [id, select] = useState("");
  const [expanded, expand] = useState(false);
  const [chart, mobileChart] = useState(false);
  const [pane, setPane] = useState<Pane | null>(null);
  const [editing, edit] = useState<Query>();
  const [pending, setPending] = useState("");
  const [search, filter] = useState("");
  const active = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const panel = useRef<HTMLElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = threads.find(t => t.id === id);
  const turns = state?.turns.filter(t => t.thread === id).sort((a,b) => a.at.localeCompare(b.at)) ?? [];
  const reading = thread?.reading ?? turns.at(-1);
  const busy = !!pending;
  const modal = open && (expanded || !!pane);
  useLayoutEffect(() => {
    if (!modal) return;
    onModalChange(true);
    return () => onModalChange(false);
  }, [modal, onModalChange]);

  useEffect(() => {
    const c = new AbortController();
    controller.current = c;
    request(c.signal, undefined).then(next => {
      if (c.signal.aborted) return;
      const list = [fresh(next, currency)];
      const seen = new Set<string>();
      for (const t of [...next.turns].sort((a,b) => b.at.localeCompare(a.at))) {
        if (!seen.has(t.thread)) list.push(fresh(next, currency, t));
        seen.add(t.thread);
      }
      update(next);
      setThreads(list);
      select(list[0].id);
    }).catch(e => {
      if (!c.signal.aborted) denied(e instanceof AccessChanged ? e.message : "无法读取助手，请检查连接后重试。");
    });
    return () => c.abort();
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    if (!pane) panel.current?.focus({ preventScroll: true });
    else panel.current?.querySelector<HTMLElement>(".ap-drawer button")?.focus();
  }, [open, pane, id, expanded]);
  useLayoutEffect(() => {
    const el = messages.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [open, id, turns.length, thread?.reading, thread?.error]);
  useEffect(() => {
    if (!open) { setPane(null); filter(""); edit(undefined); }
  }, [open]);

  if (!open) return null;
  if (!state || !thread) return <div className="aa-notice"><p role="status">正在读取助手…</p>
    <VibeButton onClick={close}>关闭</VibeButton></div>;

  function patch(change: Partial<Thread> | ((t: Thread) => Partial<Thread>)) {
    setThreads(list => list.map(t => t.id === id ? { ...t, ...(typeof change === "function" ? change(t) : change) } : t));
  }
  const send: Request = command => request(controller.current!.signal, command, state.view);
  async function run(task: () => Promise<void>) {
    if (active.current) return;
    active.current = true;
    setPending(id);
    patch({ error: undefined });
    try { await task(); }
    catch (e) {
      if (controller.current?.signal.aborted) return;
      if (e instanceof AccessChanged) denied(e.message);
      else patch({ error: e instanceof Error && !(e instanceof TypeError) ? e.message :
        "连接中断，请核对当前状态再重试。记账请重试原提案。" });
    } finally {
      active.current = false;
      setPending("");
    }
  }
  function switchTo(next: string) {
    select(next); setPane(null); mobileChart(false); filter("");
  }
  const create = () => {
    const t = fresh(state, currency);
    setThreads(list => [t, ...list]);
    switchTo(t.id);
  };
  const tools = { state, request: send, update: (next: AssistantState) => {
    update(next);
    setThreads(list => list.map(t => t.model && !next.models.some(m => m.id === t.model) ? { ...t, model: null } : t));
  }, run, busy };
  const openConditions = () => { edit(thread.query); setPane("conditions"); };
  const valid = issue(thread.query, state);
  const model = state.models.find(m => m.id === thread.model);
  const entry = thread.entry ?? { funding: {
    day: state.today, book: "us-stocks", kind: "deposit", amount: "", currency: "USD",
  } };
  const failure = thread.error && <p role="alert" className="aa-error">{thread.error}</p>;
  const sendQuestion = (includeHistory: boolean, includeQuestion: boolean) => run(async () => {
    const turn = await send({ action: "send", ...thread.query, question: thread.text.trim(), thread: id,
      model: model?.id ?? null, includeHistory: !!model && includeHistory, includeQuestion: !!model && includeQuestion });
    update(s => s && { ...s, turns: [...s.turns, turn] });
    patch(t => ({ reading: undefined, view: { chart: "chart" }, text: t.text === thread.text ? "" : t.text }));
  });
  const analysis = reading && <Analysis reading={reading} view={thread.view} change={view => patch({ view })}
    follow={query => {
      patch({ query, text: thread.text.trim() || !query.selection.trial ? thread.text :
        `${query.selection.trial.symbol} 涨跌 ${query.selection.trial.changePercent}% 后，组合会怎样？` });
      mobileChart(false);
      requestAnimationFrame(() => input.current?.focus());
    }} />;
  const drawer = pane && <aside className="ap-drawer aa-stack" aria-label="助手工具">
    <div className="ap-row"><b>资产助手</b><Icon label="返回对话" name="close" act={() => setPane(null)} /></div>
    {failure}
    {pane === "history" && <>
      <h2>历史会话</h2>
      <VibeSearchField label="搜索会话" fieldId="aa-search" value={search} onValueChange={filter} hideLabel placeholder="搜索会话" />
      <History threads={threads} state={state} search={search} id={id} select={switchTo} />
    </>}
    {pane === "conditions" && editing && <Conditions query={editing} state={state} change={edit} question={thread.text}
      apply={() => { patch({ query: editing, error: undefined }); setPane(null); }} />}
    {pane === "models" && <Models {...tools} />}
    {pane === "briefs" && <Briefs {...tools} />}
    {pane === "journal" && <Journal {...tools} entry={entry} change={entry => patch({ entry })} recorded={dataChanged} />}
  </aside>;
  const content = <section ref={panel} className="ap-panel" tabIndex={-1} aria-label="资产助手" data-split={expanded} data-chart={chart}
      onKeyDown={e => {
        if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing ||
          e.currentTarget.querySelector('[aria-expanded="true"][aria-haspopup]')) return;
        if (pane) setPane(null);
        else if (expanded) { expand(false); mobileChart(false); }
        else close();
      }}>
      <section className="ap-chat" inert={!!pane} aria-hidden={!!pane || undefined}>
        <header className="ap-chat-head">
          <h2>资产助手</h2>
          <div className="ap-tools">
            <Icon name="clock" label="历史会话" act={() => { filter(""); setPane("history"); }} />
            <Icon name="plus" label="新对话" act={create} />
            <Icon name="eye" label="隐藏助手和工作台信息" act={toggleSensitiveInfo} />
            <Icon name="fullscreen" label={expanded ? "收回浮窗" : "展开分析"}
              act={() => { expand(!expanded); mobileChart(false); }} />
            <Icon name="minus" label="收起助手" act={close} />
          </div>
        </header>
        <div className="ap-conversation">
          <div className="ap-messages" ref={messages} key={id}>
            {!turns.length && !thread.reading && <div className="aa-welcome">
              <h2>想了解哪些资产？</h2>
              <p>输入问题后核对查询条件，也可以只在本机查数。</p>
              <VibeButton size="compact" onClick={openConditions}>选择范围和动作</VibeButton>
            </div>}
            {turns.map(turn => <article className="aa-turn" key={turn.id}>
              <p className="ap-ask aa-text">{turn.question}</p>
              <small>{turn.modelName || "仅本机"} · {formatShanghaiDateTime(turn.at)}</small>
              <p className="aa-text">{turn.answer}</p>
              {turn.warning && <p role="status">{turn.warning}</p>}
              <Evidence reading={turn} accounts={state.accounts} />
              {reading !== turn && <VibeButton size="compact" variant="text" onClick={() => patch({ reading: turn, view: { chart: "chart" } })}>查看此轮数据</VibeButton>}
            </article>)}
            {expanded && thread.reading && <section className="ap-live">
              <small>{"id" in thread.reading ? "历史数据" : "本机查询"} · {describe(asQuery(thread.reading), state.accounts)}</small>
              <Summary reading={thread.reading} />
              <Evidence reading={thread.reading} accounts={state.accounts} />
            </section>}
            {reading && !expanded && <section className="ap-live">
              <small>{describe(asQuery(reading), state.accounts)}</small>
              {analysis}
              {thread.reading && <Evidence reading={reading} accounts={state.accounts} />}
            </section>}
            {failure}
          </div>
          {busy && <small role="status">{pending === id ? "正在处理，请稍候…" : "其他会话正在处理，可先编辑草稿。"}</small>}
          <div className="aa-actions">
            <VibeButton variant="text" size="compact" onClick={() => setPane("briefs")}>简报</VibeButton>
            <VibeButton variant="text" size="compact" onClick={() => setPane("journal")}>记一笔</VibeButton>
            <VibeButton variant="text" size="compact" onClick={() => setPane("models")}>模型设置</VibeButton>
            {expanded && <VibeButton className="aa-mobile" size="compact" variant="text" onClick={() => mobileChart(true)}>图表</VibeButton>}
          </div>
          <div className="ap-composer">
            <VibeButton variant="text" size="compact" wrap onClick={openConditions}>
              <VibeIcon name="sliders" />{describe(thread.query, state.accounts)}
            </VibeButton>
            <Textarea ref={input} aria-label="问题草稿" rows={1} autoComplete="off" spellCheck={false} maxLength={4000}
              value={thread.text} onValueChange={text => patch({ text })} placeholder="输入问题…" />
            <div className="ap-row">
              <VibeSelect fieldId="aa-model" variant="compact" hideLabel label="本轮模型"
                options={[{ label: "仅本机", value: "local" }, ...state.models.map(m => ({ label: m.name, value: m.id }))]}
                value={model?.id ?? "local"} onValueChange={v => patch({ model: v === "local" ? null : v })} />
              <VibeButton size="compact" disabled={busy || !!valid} onClick={() => run(async () => {
                const reading = await send({ action: "query", ...thread.query });
                patch({ reading, view: { chart: "chart" } });
              })}>本机查询</VibeButton>
              {!model && <VibeButton size="compact" variant="primary" disabled={busy || !!valid || !thread.text.trim()}
                onClick={() => sendQuestion(false, false)}>{pending === id ? "处理中" : "发送"}</VibeButton>}
            </div>
            {valid && <small>{valid}</small>}
            {model && <Consent key={JSON.stringify([id, model.id, thread.query, thread.text, pane])}
              name={model.name} disabled={busy || !!valid || !thread.text.trim()} send={sendQuestion} />}
          </div>
        </div>
        {expanded && <section className="ap-analysis" inert={!!pane} aria-hidden={!!pane || undefined} aria-label="分析">
          <div className="ap-row ap-section"><h2>数据分析</h2>
            <VibeButton className="aa-mobile" size="compact" onClick={() => mobileChart(false)}>返回对话</VibeButton>
          </div>
          {reading ? <>
            <p>{describe(asQuery(reading), state.accounts)}</p>
            {analysis}
            <Evidence reading={reading} accounts={state.accounts} />
          </> : <p>查询后在这里查看数据与依据。</p>}
        </section>}
      </section>
      {drawer && <><div aria-hidden="true" className="ap-scrim" onClick={() => setPane(null)} />{drawer}</>}
    </section>;
  if (!expanded && !pane) return <div className="ap-preview aa-owner" data-mode="float">{content}</div>;
  return <Dialog defaultOpen modal dismissible={false}>
    <DialogContent className="ap-preview aa-owner" data-mode={expanded ? "expanded" : "float"}
      aria-label={pane ? "助手工具" : "资产助手"} finalFocus={() => panel.current}
      initialFocus={() => panel.current?.querySelector<HTMLElement>(".ap-drawer button") ?? panel.current}>
      {content}
    </DialogContent>
  </Dialog>;
}

function Consent({ name, disabled, send }: {
  name: string; disabled: boolean; send(history: boolean, question: boolean): void;
}) {
  const [history, allowHistory] = useState(false);
  const [question, allowQuestion] = useState(false);
  return <div className="aa-permissions">
    <small>默认仅向 {name} 发送本轮摘要。授权原问题前请移除敏感信息。</small>
    <label><VibeCheckbox checked={question} onCheckedChange={v => allowQuestion(!!v)} /> 本次附上原问题</label>
    <label><VibeCheckbox checked={history} onCheckedChange={v => allowHistory(!!v)} /> 本次附上同范围历史摘要</label>
    <VibeButton variant="primary" size="compact" disabled={disabled} onClick={() => {
      send(history, question);
      allowHistory(false); allowQuestion(false);
    }}>发送</VibeButton>
  </div>;
}

function History({ threads, state, search, id, select }: {
  threads: Thread[]; state: AssistantState; search: string; id: string; select(id: string): void;
}) {
  const items = threads.map((t, i) => {
    const turns = state.turns.filter(v => v.thread === t.id);
    const title = t.text.trim() || turns.at(-1)?.question || (t.reading && describe(asQuery(t.reading), state.accounts)) ||
      (t.entry && (t.entry.receipt ? "已记账" : "记账草稿"));
    if (!title || ![title, ...turns.map(v => v.question)].some(v => v.toLowerCase().includes(search.trim().toLowerCase()))) return null;
    return <VibeButton key={t.id} wrap variant={id === t.id ? "outline" : "text"}
      aria-current={id === t.id ? "true" : undefined} onClick={() => select(t.id)}>
      {t.text.trim() ? "草稿" : "会话"} {threads.length - i} · {Array.from(title).slice(0, 40).join("")}
    </VibeButton>;
  });
  return items.some(Boolean) ? items : <p>{search ? "没有匹配的会话" : "暂无历史会话"}</p>;
}
