"use client";

import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import { Textarea } from "@ui-sdk/react/textarea";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { offsetDay } from "@/domain/calendar-day";
import type { AssistantState, Reading, Turn } from "@/shared/assistant";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { useWorkbenchDisplayPreferences } from "../workbench-display-preferences";
import { useAssetRefresh } from "../asset-refresh-provider";
import { useNarrowViewport } from "../vibe/use-narrow-viewport";
import { VibeDisclosure } from "../vibe/vibe-disclosure";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon, type VibeIconName } from "../vibe/vibe-icon";
import { VibeSearchField, VibeSelect } from "../vibe/vibe-field";
import { VibeCheckbox } from "../vibe/vibe-choice-control";
import { formatShanghaiDateTime } from "../shanghai-date-time";
import { AccessChanged, request, type Request } from "./client";
import { changeKind, describe, issue, kinds, type Query } from "./selection";
import { Analysis, asQuery, Evidence, type View } from "./reading";
import { Conditions } from "./conditions";
import { Models, Journal, Briefs, type Entry } from "./tools";

type Pane = "history" | "conditions" | "models" | "journal" | "briefs" | "consent" | "tools";
type Thread = {
  id: string; draft: { text: string; suggested?: boolean }; model: string | null; query: Query; view: View;
  reading?: Reading; entry?: Entry; error?: string;
};
function fresh(state: AssistantState, currency: Query["selection"]["currency"], turn?: Turn): Thread {
  return {
    id: turn?.thread ?? crypto.randomUUID(), draft: { text: "" }, model: null, view: { chart: "chart" },
    query: turn ? asQuery(turn) : { kind: "overview", selection: {
      scope: { kind: "all" }, currency, start: state.today, end: state.today, trial: null,
    } },
  };
}

const desktopQuery = "(min-width: 1024px)";
const shortcuts = [
  ["overview", "database"], ["holdings", "book-open"], ["performance", "performance"], ["trend", "calendar"],
] as const;

function suggestedQuestion({ kind, selection: { start, end, trial } }: Query, today: string) {
  if (kind === "overview") return "现在总资产是多少？";
  if (kind === "holdings") return "今天的持仓占比如何？";
  if (kind === "scenario") {
    if (!trial) return "";
    const direction = trial.changePercent < 0 ? "下跌" : "上涨";
    return `${trial.symbol} ${direction} ${Math.abs(trial.changePercent)}% 后，组合会怎样？`;
  }
  const period = end === today && start === offsetDay(today, -6) ? "近 7 天" :
    start === end ? start : `${start} 至 ${end}`;
  return period + (kind === "performance" ? "收益是多少？" : "的总资产走势如何？");
}

function Icon({ label, name, act, pressed }: {
  label: string; name: VibeIconName; act(): void; pressed?: boolean;
}) {
  return <VibeButton size="compact" variant="text" shape="square"
    aria-label={label} aria-expanded={pressed} title={label} onClick={act}>
    <VibeIcon name={name} />
  </VibeButton>;
}

const rosette = <svg className="aa-rosette" viewBox="0 0 88 88" fill="currentColor" aria-hidden="true">
  {Array.from({ length: 32 }, (_, i) => <g key={i} transform={`rotate(${i * 11.25} 44 44)`}>
    {[0, 1, 2, 3, 4].map(j => <circle key={j} cx={44 + j * 1.35}
      cy={8 + j * 5.4 + 3.4 * Math.sin(i * Math.PI / 4)} r={1.4 + .47 * Math.sin(j * .8 + i / 4)} />)}
  </g>)}
</svg>;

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
  const narrow = useNarrowViewport();
  const [sideOpen, setSideOpen] = useState(true);
  const [wide, setWide] = useState(() => window.matchMedia(desktopQuery).matches);
  useEffect(() => {
    const media = window.matchMedia(desktopQuery);
    const resize = () => setWide(media.matches);
    resize();
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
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
  const desktop = expanded && wide;
  const sidebar = desktop && sideOpen;
  const journalStep = pane === "journal" && (thread?.entry?.receipt ?? thread?.entry?.proposal?.id);
  const modal = open && (expanded || narrow || !!pane);
  useLayoutEffect(() => {
    if (desktop && pane === "history") {
      setPane(null);
      setSideOpen(true);
    }
  }, [desktop, pane]);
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
    const target = pane ? panel.current?.querySelector<HTMLElement>(pane === "history" ? "#aa-search" : ".aa-drawer button") :
      narrow ? panel.current : input.current;
    (target ?? panel.current)?.focus({ preventScroll: !pane });
  }, [open, pane, id, expanded, narrow, journalStep]);
  useLayoutEffect(() => {
    const el = messages.current;
    if (el) el.scrollTop = thread?.error ? el.scrollHeight : 0;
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
    select(next); setPane(null); filter("");
    if (!narrow) input.current?.focus();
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
    const turn = await send({ action: "send", ...thread.query, question: thread.draft.text.trim(), thread: id,
      model: model?.id ?? null, includeHistory: !!model && includeHistory, includeQuestion: !!model && includeQuestion });
    update(s => s && { ...s, turns: [...s.turns, turn] });
    // 即使重新输入了相同文字，也只清除发起请求时的那一份草稿。
    patch(t => ({ reading: undefined, view: { chart: "chart" },
      draft: t.draft === thread.draft && t.query === thread.query ? { text: "" } : t.draft }));
  });
  // 条件编辑仅同步自动问题，快捷提问和试算追问还可填入空白输入框。
  const applyQuery = (query: Query, prefill: boolean) => {
    const draft = thread.draft.suggested || (prefill && !thread.draft.text.trim()) ?
      { text: suggestedQuestion(query, state.today), suggested: true } : thread.draft;
    patch({ query, draft, error: undefined });
  };
  const analysis = reading && <Analysis reading={reading} view={thread.view} change={view => patch({ view })}
    follow={query => {
      applyQuery(query, true);
      requestAnimationFrame(() => input.current?.focus());
    }} />;
  const disabled = busy || !!valid || !thread.draft.text.trim();
  const description = describe(thread.query, state.accounts);
  const history = <>
    <h2>历史会话</h2>
    <VibeSearchField label="搜索会话" fieldId="aa-search" value={search} onValueChange={filter} hideLabel placeholder="搜索会话" />
    <History threads={threads} state={state} search={search} id={id} select={switchTo} />
  </>;
  function toggleHistory() {
    filter("");
    if (!desktop) setPane("history");
    else {
      setSideOpen(!sideOpen);
      if (!sideOpen) requestAnimationFrame(() => panel.current?.querySelector<HTMLInputElement>("#aa-search")?.focus());
    }
  }
  const newChat = <VibeButton variant="primary" onClick={create}><VibeIcon name="plus" />新对话</VibeButton>;
  const last = turns.at(-1);
  const current = reading && "id" in reading ? turns.find(t => t.id === reading.id) : undefined;
  const previous = turns.filter(t => t !== current);
  const empty = !reading;
  const question = (t: Turn) => <>
    <p className="ap-ask aa-text">{t.question}</p>
    <small>{t.modelName || "仅本机"} · {formatShanghaiDateTime(t.at)}</small>
    <p className="aa-text">{t.answer}</p>
    {t.warning && <p role="status">{t.warning}</p>}
  </>;

  return <Dialog defaultOpen modal={modal} dismissible={false}>
    <DialogContent inline className="aa-owner" data-mode={expanded || narrow ? "full" : "float"}
      aria-label="资产助手" initialFocus={() => panel.current}>
      <section ref={panel} className="aa-panel" tabIndex={-1} onKeyDown={e => {
        if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing ||
          e.currentTarget.querySelector('[aria-expanded="true"][aria-haspopup]')) return;
        if (pane) setPane(null);
        else if (expanded && !narrow) expand(false);
        else close();
      }}>
        {sidebar && <aside className="aa-side aa-stack" aria-label="历史会话" inert={!!pane}>
          <div className="aa-brand">{rosette}<b>资产助手</b></div>
          {newChat}
          {history}
        </aside>}
        <div className="aa-body" inert={!!pane}>
          <header className="aa-head">
            <Icon name={desktop ? "panel-right" : "clock"} pressed={desktop ? sidebar : pane === "history"}
              label={desktop ? sidebar ? "收起历史会话" : "展开历史会话" : "历史会话"} act={toggleHistory} />
            {!sidebar && <h2>资产助手</h2>}
            <div className="ap-tools">
              {!sidebar && <Icon name="plus" label="新对话" act={create} />}
              <Icon name="eye" label="隐藏助手和工作台信息" act={toggleSensitiveInfo} />
              {desktop ? <VibeButton variant="text" size="compact" onClick={() => expand(false)}>
                <VibeIcon name="shrink" />返回小窗
              </VibeButton> : !narrow && <Icon name={expanded ? "shrink" : "fullscreen"} label={expanded ? "返回小窗" : "全屏"}
                act={() => expand(!expanded)} />}
              <Icon name="minus" label="收起助手" act={close} />
            </div>
          </header>
          <div className="aa-chat" data-empty={empty}>
            <div className="aa-messages" ref={messages} key={id} role="region" aria-label="对话内容" tabIndex={0}>
              {empty && <div className="aa-welcome">
                {rosette}
                <h2>想了解哪些资产？</h2>
                <div className="aa-shortcuts">
                  {shortcuts.map(([kind, icon]) =>
                    <VibeButton key={kind} size="compact" onClick={() => {
                      const query = changeKind(thread.query, kind, state.today);
                      if (kind === "performance" || kind === "trend") {
                        query.selection.start = offsetDay(state.today, -6);
                        query.selection.end = state.today;
                      }
                      applyQuery(query, true);
                      input.current?.focus();
                    }}><VibeIcon name={icon} />{kinds[kind]}</VibeButton>)}
                </div>
              </div>}
              {!!previous.length && <VibeDisclosure key={current?.id ?? "local"} summary={`${current && current !== last ? "其他对话" : "前面的对话"} · ${previous.length} 轮`}>
                {previous.map(turn => <article className="aa-turn" key={turn.id}>
                  {question(turn)}
                  <Evidence reading={turn} accounts={state.accounts} />
                  <VibeButton size="compact" variant="text" onClick={() => patch({ reading: turn, view: { chart: "chart" } })}>
                    查看此轮数据
                  </VibeButton>
                </article>)}
              </VibeDisclosure>}
              {reading && <article className="aa-turn">
                {current && question(current)}
                <small>{current ? current !== last && "历史数据 · " : "本机查询 · "}{describe(asQuery(reading), state.accounts)}</small>
                <section className="aa-analysis">{analysis}</section>
                <Evidence reading={reading} accounts={state.accounts} />
                {last && reading !== last && <VibeButton size="compact" variant="text"
                  onClick={() => patch({ reading: undefined, view: { chart: "chart" } })}>返回最新一轮</VibeButton>}
              </article>}
              {failure}
            </div>
            <div className="aa-compose">
              {busy && <small role="status">{pending === id ? "正在处理，请稍候…" : "其他会话正在处理，可先编辑草稿。"}</small>}
              {valid && <small role="status">{valid}</small>}
              <VibeButton className="aa-condition" variant="text" size="compact" title={description} onClick={openConditions}>
                <VibeIcon name="sliders" /><span>{description}</span>
              </VibeButton>
              <Textarea ref={input} aria-label="问题草稿" rows={1} autoComplete="off" spellCheck={false} maxLength={4000}
                value={thread.draft.text} onValueChange={text => patch({ draft: { text } })} placeholder="输入问题…" />
              <div className="aa-actions">
                <Icon name="more-horizontal" label="打开工具" act={() => setPane("tools")} />
                <VibeSelect fieldId="aa-model" variant="compact" hideLabel label="本轮模型"
                  options={[{ label: "仅本机", value: "local" }, ...state.models.map(m => ({ label: m.name, value: m.id }))]}
                  value={model?.id ?? "local"} onValueChange={v => patch({ model: v === "local" ? null : v })} />
                <VibeButton variant="text" size="compact" disabled={busy || !!valid} onClick={() => run(async () => {
                  const reading = await send({ action: "query", ...thread.query });
                  patch({ reading, view: { chart: "chart" } });
                })}>本机查询</VibeButton>
                <VibeButton size="compact" variant="primary" shape={model ? "default" : "square"}
                  aria-label={model ? "核对发送" : "发送"} title={model ? "核对发送" : "发送"} disabled={disabled}
                  onClick={() => model ? setPane("consent") : sendQuestion(false, false)}>
                  {model ? "核对发送" : <VibeIcon name="arrow-up" />}
                </VibeButton>
              </div>
            </div>
          </div>
        </div>
        {pane && !(desktop && pane === "history") && <div className="aa-overlay">
          <section className="aa-drawer aa-stack" role="dialog" aria-modal="true" aria-label="助手工具" key={pane}>
            <Icon label="返回对话" name="close" act={() => setPane(null)} />
            {failure}
            {pane === "history" && <>{history}{newChat}</>}
            {pane === "tools" && <>
              <h2>工具</h2>
              <VibeButton onClick={() => setPane("briefs")}><VibeIcon name="file-text" />简报</VibeButton>
              <VibeButton onClick={() => setPane("journal")}><VibeIcon name="book-open" />记一笔</VibeButton>
              <VibeButton onClick={() => setPane("models")}><VibeIcon name="settings" />模型设置</VibeButton>
            </>}
            {pane === "conditions" && editing && <Conditions query={editing} state={state} change={edit} question={thread.draft.text}
              apply={() => { applyQuery(editing, false); setPane(null); }} />}
            {pane === "models" && <Models {...tools} />}
            {pane === "briefs" && <Briefs {...tools} />}
            {pane === "journal" && <Journal {...tools} entry={entry} change={entry => patch({ entry })} recorded={dataChanged} />}
            {pane === "consent" && model && <>
              <h2>核对发送</h2>
              <p>{description}</p>
              <p className="aa-text">{thread.draft.text}</p>
              <Consent key={JSON.stringify([id, model.id, thread.query, thread.draft.text])} name={model.name} disabled={disabled}
                send={(history, question) => { setPane(null); sendQuestion(history, question); }} />
            </>}
          </section>
        </div>}
      </section>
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
    const title = t.draft.text.trim() || turns.at(-1)?.question || (t.reading && describe(asQuery(t.reading), state.accounts)) ||
      (t.entry ? t.entry.receipt ? "已记账" : "记账草稿" : "新对话");
    const label = (t.draft.text.trim() ? "草稿" : "会话") + " " + String(threads.length - i).padStart(2, "0");
    if (![label, title, ...turns.map(v => v.question)].some(v => v.toLowerCase().includes(search.trim().toLowerCase()))) return null;
    return <VibeButton key={t.id} wrap variant="text" className="aa-item"
      aria-current={id === t.id ? "true" : undefined} onClick={() => select(t.id)}>
      <small>{label}{id === t.id && "　当前"}</small>
      {Array.from(title).slice(0, 40).join("")}
    </VibeButton>;
  });
  return items.some(Boolean) ? items : <p>{search ? "没有匹配的会话" : "暂无历史会话"}</p>;
}
