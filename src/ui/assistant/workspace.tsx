"use client";

import { toLabel, type TokenInputValue } from "@ui-sdk/react/token-input";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ASSISTANT_SETTINGS, displayText, fundingCard, previewText, referenceKinds, type AssistantMessage, type ToolShortcut, type ModelService, type HistoryChoice,
} from "@/shared/assistant";
import { useWorkbenchDisplayPreferences } from "../workbench-display-preferences";
import { VibeButton, VibeLink } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeNotice } from "../vibe/vibe-notice";
import { FloatingWindow } from "./floating";
import { AssistantFeedback } from "./feedback";
import type { DockSide } from "./use-floating-position";
import { ConversationHistory } from "./history";
import { PreferenceProposal } from "./profile";
import { Inbox, InboxButton } from "./inbox";
import { Messages } from "./messages";
import { useFunding } from "./use-funding";
import { ASSISTANT_CHANGED, assistantRequest, requestError } from "./request";
import { useConversations, type OpenThread } from "./use-conversations";
import { HistoryConsent, ModelPicker } from "./model-picker";
import { AssistantInput, draftIssue, editableQuestion, inheritedReferences, isPendingQuery } from "./shortcuts";

type Confirmation = "delete" | { next?: OpenThread; turn?: number } |
  { send: TokenInputValue; version: string; choice?: HistoryChoice };

export function AssistantWorkspace({ target, history, returnTo, setOpen, unread, side }: {
  side: DockSide;
  unread:number;
  target: HTMLDivElement | null;
  history: boolean;
  returnTo: string;
  setOpen(open: boolean): void;
}) {
  const path = usePathname();
  const { showSensitiveInfo: visible, toggleSensitiveInfo, currency } = useWorkbenchDisplayPreferences();
  const [settings, setSettings] = useState<{ providers: ModelService[]; shortcuts: ToolShortcut[] }>();
  const providers = settings?.providers;
  const shortcuts = settings?.shortcuts ?? [];
  const starterPrompts = shortcuts.flatMap(item => !item.starter ? [] : [
    { icon: item.icon, label: item.label, ...item.starter },
  ]);
  const [settingsError, setSettingsError] = useState("");
  const [revision, reload] = useState(0);
  const { current, local, historyRevision, messages, error, refreshCard, stop, activate, change, send, updateSettings, verify } = useConversations(visible);
  const { draft, notice, recovered, last, selection, chat, replyTo, excluded, verification } = current;
  const [remember, setRemember] = useState("");
  const [inbox, showInbox] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [match, locate] = useState<{ turn: number }>();
  const [consent, setConsent] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const input = useRef<HTMLDivElement>(null);
  const [jumpTarget, setJumpTarget] = useState<HTMLDivElement | null>(null);
  const service = providers?.find(item => selection ? item.version === selection.version : item.isDefault);
  const selected = selection ?? (service && { version: service.version, model: service.model });
  const running = !!current.running;
  // 新草稿可能先于完成标记到达。整轮完成前，旧卡及其修改仍然有效。
  const confirmedMessages = running && fundingCard(messages.at(-1)) ? messages.slice(0, -1) : messages;
  const funding = useFunding(chat.id, confirmedMessages, providers, refreshCard);
  const busy = deleting || !!confirm || funding.busy || !!verification?.checking;
  const canAsk = !busy && !running && !verification && !!service && !settingsError && !remember && !consent;
  const draftText = toLabel(draft).trim();
  const hasDraft = !!draftText || !!remember || funding.dirty || !!recovered || !!replyTo;
  const quoted = replyTo ? messages.find(item => item.id === replyTo) : undefined;
  const basis = quoted ?? messages.at(-1);
  const sameService = !!service && last?.version === service.version;
  const context = sameService && !running && !fundingCard(basis) ? basis : undefined;
  const inherited = inheritedReferences(draft, shortcuts, context, excluded);
  const issue = draftIssue(draft, shortcuts, inherited.filter(ref => ref.kind === "holding").length);
  const settingsHref = ASSISTANT_SETTINGS + "&from=" + encodeURIComponent(history ? "/conversations" : returnTo);

  useEffect(() => {
    const changed = () => { setConsent(undefined); reload(n => n + 1); };
    window.addEventListener(ASSISTANT_CHANGED, changed);
    return () => window.removeEventListener(ASSISTANT_CHANGED, changed);
  }, []);
  useEffect(() => {
    if (!target || !visible) return;
    const controller = new AbortController();
    setSettingsError("");
    assistantRequest<NonNullable<typeof settings>>("settings", "GET", undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) setSettings(result); })
      .catch(reason => { if (!controller.signal.aborted) setSettingsError(requestError(reason)); });
    return () => controller.abort();
  }, [revision, !!target, visible, history]);
  useEffect(() => {
    if (target && visible && !busy) input.current?.focus({ preventScroll: true });
  }, [target, visible, chat.id, !!providers?.length, !!confirm, !!consent, !!remember, inbox]);

  function open(next?: OpenThread, removed = false, turn?: number) {
    funding.reset();
    setRemember("");
    setConsent(undefined);
    showInbox(false);
    activate(next, removed);
    locate(turn ? { turn } : undefined);
    setConfirm(null);
    setDeleteError("");
  }

  function switchThread(next?: OpenThread, turn?: number) {
    if (busy) return;
    if ((typeof next === "string" ? next : next?.id) === chat.id) {
      showInbox(false);
      if (turn) locate({ turn });
      return;
    }
    if (funding.dirty || remember) setConfirm({ next, turn });
    else open(next, false, turn);
  }

  function create() {
    switchThread();
  }

  async function remove() {
    if (deleting || running || confirm !== "delete") return;
    setDeleting(true);
    setDeleteError("");
    try {
      await assistantRequest("conversations/" + chat.id, "DELETE");
      open(undefined, true);
    } catch (reason) {
      setDeleteError(requestError(reason));
    } finally {
      setDeleting(false);
    }
  }

  function submit(value: string | TokenInputValue, choice?: HistoryChoice, useScope = true) {
    const parts = typeof value === "string" ? [value] : value;
    const question = toLabel(parts).trim();
    const references = useScope ? inheritedReferences(parts, shortcuts, context, excluded) : [];
    if (!question || isPendingQuery(parts) || draftIssue(parts, shortcuts, references.filter(ref => ref.kind === "holding").length) ||
      !service || !selected || !visible || busy || running || settingsError || remember || verification) return;
    if (consent && (!choice || consent !== service.version)) return;
    if (parts.some(part => typeof part !== "string" && part.type === "skill" && part.value === "preference")) {
      setRemember(parts.filter(part => typeof part === "string").join("").trim());
      return;
    }
    const savePreference = question.match(/^(?:请|帮我)?(?:长期)?记住[，,：: ]*(.+)$/s);
    if (savePreference) {
      if (parts.some(part => typeof part !== "string")) {
        change({ notice: "长期偏好只保存文字，请先移除资产引用。" });
        return;
      }
      setRemember(savePreference[1].trim());
      return;
    }
    if (last && last.version !== selected.version && !choice) {
      change({ draft: parts });
      setConsent(selected.version);
      return;
    }
    setConsent(undefined);
    const scoped: TokenInputValue = [];
    for (const { key, kind, label } of references) {
      scoped.push({ type: kind, value: key, label: "@" + label }, " ");
    }
    if (funding.state?.check) {
      change({ notice: "上一笔记账的结果还未确认，请先在卡片上重新核对。" });
      locate({ turn: Math.ceil((messages.findIndex(message => message.id === funding.active) + 1) / 2) });
      return;
    }
    const outgoing = [...scoped, ...parts];
    if (funding.dirty) {
      change({ draft: parts });
      setConfirm({ send: outgoing, version: selected.version, choice });
      return;
    }
    dispatch(outgoing, choice);
  }

  function dispatch(parts: TokenInputValue, choice?: HistoryChoice) {
    if (!service || !selected || settingsError || !visible || running) return;
    locate(undefined);
    send(parts, selected, currency, shortcuts, choice);
    input.current?.focus({ preventScroll: true });
  }

  function edit(message: AssistantMessage, repeat = false) {
    const parts = editableQuestion(message, shortcuts);
    if (!parts) return change({ notice: "原问题的功能或引用已变更，请重新选择。" });
    if (repeat) return submit(parts, undefined, false);
    const oldReply = message.metadata?.replyTo;
    const available = sameService && oldReply && messages.slice(current.contextStart).some(item => item.id === oldReply);
    change({ draft: parts, replyTo: available ? oldReply : undefined,
      excluded: basis?.metadata?.references.map(ref => ref.key),
      notice: oldReply && !available ? "原回答属于其他连接，已移除该引用。" : "" });
    input.current?.focus({ preventScroll: true });
  }

  function quote(id?: string) {
    change({ replyTo: id, excluded: undefined });
    input.current?.focus({ preventScroll: true });
  }

  if (!target) return null;
  const hidden = <div className="assistant-empty">
    <p>对话和金额已隐藏</p>
    <VibeButton type="button" variant="outline" onClick={toggleSensitiveInfo}><VibeIcon name="eye" />显示关键信息</VibeButton>
  </div>;
  const prompt = confirm === "delete" ? <VibeNotice tone={deleteError ? "error" : "warning"} role="alert" actions={<>
    <VibeButton variant="outline" type="button" disabled={deleting} onClick={() => { setConfirm(null); setDeleteError(""); }}>取消</VibeButton>
    <VibeButton variant="outline" tone="danger" type="button" disabled={deleting} onClick={() => void remove()}>确认删除</VibeButton>
  </>}>{deleteError || (hasDraft ? "确认删除本机会话并放弃草稿？此操作无法恢复，不影响账本。" : "删除后无法恢复这段本机会话，不影响资产或账本。")}</VibeNotice>
    : confirm && "send" in confirm ? <VibeNotice tone="warning" role="alert" actions={<>
      <VibeButton type="button" variant="outline" onClick={() => setConfirm(null)}>继续核对</VibeButton>
      <VibeButton type="button" variant="outline" disabled={service?.version !== confirm.version || !!settingsError}
        onClick={() => { setConfirm(null); dispatch(confirm.send, confirm.choice); }}>仍然发送</VibeButton>
    </>}>记账卡有未保存的修改，生成新卡后会丢失。</VibeNotice>
    : confirm && <VibeNotice tone="warning" role="alert" actions={<>
      <VibeButton type="button" variant="outline" onClick={() => setConfirm(null)}>继续编辑</VibeButton>
      <VibeButton type="button" variant="outline" tone="danger" onClick={() => open(confirm.next, false, confirm.turn)}>放弃草稿</VibeButton>
    </>}>{funding.dirty ? "记账卡上的修改尚未保存，切换会话会丢弃修改。" : "长期偏好尚未确认，切换会话会放弃这次修改。"}</VibeNotice>;
  const failure = settingsError && <VibeNotice tone="error" role="alert" actions={<>
    <VibeButton type="button" variant="outline" onClick={() => reload(n => n + 1)}>重试</VibeButton>
    <AssistantFeedback />
  </>}>{settingsError}</VibeNotice>;

  const inboxButton=visible && <InboxButton labeled={!history} count={unread} active={inbox} onClick={()=>showInbox(!inbox)} disabled={busy} />;
  const conversation = inbox ? <>
    {prompt}
    <Inbox close={()=>showInbox(false)} ask={!canAsk || hasDraft ? undefined : question=>{showInbox(false);submit(question, undefined, false);}} settingsHref={settingsHref} />
  </> : <>
    {prompt}{failure}
    {messages.length ? <Messages key={chat.id} messages={messages} running={running} funding={funding}
      edit={canAsk && !hasDraft ? edit : undefined} quote={canAsk && sameService ? quote : undefined}
      repeat={canAsk && sameService && !hasDraft && !funding.active && !error ? message => edit(message, true) : undefined}
      contextStart={current.contextStart} match={match} jumpTarget={jumpTarget}
      disabled={busy || running || !!consent || !!remember} ask={canAsk && !hasDraft && !error ? submit : undefined} /> :
      providers?.length ? <div className="assistant-welcome">
        <div className="assistant-starters">
          <header>
            <Image className="assistant-emblem" src="/icon.svg" width={48} height={48} alt="KanBan" />
            <h2>{path === "/assets" ? "想了解哪笔持仓？" : path === "/performance" ? "想分析哪段收益？" : "今天想了解什么？"}</h2>
          </header>
          {starterPrompts.map(({ icon, label, prompt }) => <div key={icon}>
            <VibeButton type="button" size="regular" variant={history ? "outline" : "text"} disabled={!canAsk || !!draftText}
              onClick={() => submit(prompt)}>
              <VibeIcon name={icon} /><span className="assistant-starter-label">{label}</span>
            </VibeButton>
          </div>)}
        </div>
      </div> : <div className="assistant-empty">
        {providers === undefined ? !failure && <p role="status">正在读取模型设置…</p> : <>
          <h2>连接你的模型</h2>
          <p>添加兼容 OpenAI 的模型服务，就可以询问持仓、分析收益或记账。</p>
          <VibeLink href={settingsHref} variant="primary"><VibeIcon name="settings" />配置模型</VibeLink>
        </>}
      </div>}
    {!!messages.length && providers && !providers.length && !running && <VibeNotice tone="info"
      actions={<VibeLink href={settingsHref} variant="outline">配置模型</VibeLink>}>添加模型服务后可以继续对话。</VibeNotice>}
    {(!!providers?.length || running || !!verification) && <div className="assistant-compose">
      {!service && !running && <p className="assistant-hint" role="status">原服务已更改或移除，请重新选择模型。</p>}
      {consent && service && consent === service.version && <HistoryConsent service={service}
        cancel={() => setConsent(undefined)} send={choice => submit(draft, choice)} />}
      {(notice || error || recovered || verification) && <VibeNotice tone={error ? "error" : "info"} role={error ? "alert" : "status"}
        actions={verification ? <VibeButton type="button" size="compact" variant="outline" disabled={busy}
          onClick={() => { reload(n => n + 1); void verify(); }}>核对会话</VibeButton>
          : recovered ? <VibeButton type="button" size="compact" variant="text"
          onClick={() => {
            setConsent(undefined);
            change({ ...recovered, recovered: draftText || replyTo ? { draft, replyTo } : undefined });
            input.current?.focus({ preventScroll: true });
          }}>换回上个问题</VibeButton>
          : error && canAsk && draftText && !notice ? <>
            <VibeButton type="button" size="compact" variant="outline" onClick={() => submit(draft)}>重试</VibeButton>
            <AssistantFeedback />
          </> : undefined}>
        {notice || (error ? requestError(error) : verification ? "请先核对本机会话，再继续发送。" : "上个问题已保留。")}
      </VibeNotice>}
      {remember ? <PreferenceProposal value={remember} disabled={busy} finish={saved=>{
        setRemember("");
        if (saved) change({ draft: [], notice: "已加入长期偏好，可在设置中管理。" });
      }} /> : <form id="assistant-composer" onSubmit={event => { event.preventDefault(); submit(draft); }}>
        {quoted && <div className="assistant-quoted">
          <VibeIcon name="reply" still /><span>{previewText(displayText(quoted))}</span>
          <VibeButton variant="text" type="button" shape="square" size="compact" aria-label="移除引用的回答" onClick={() => quote()}>
            <VibeIcon name="close" still />
          </VibeButton>
        </div>}
        {!!inherited.length && <div className="assistant-scope" role="group" aria-label="本轮沿用的资产范围">
          {inherited.map(ref => <VibeButton key={ref.key} variant="text" type="button" size="compact"
            aria-label={"移除引用 " + ref.label} title={"移除引用 " + ref.label}
            onClick={() => { change({ excluded: [...(excluded ?? []), ref.key] }); input.current?.focus({ preventScroll: true }); }}>
            <VibeIcon name={referenceKinds[ref.kind].icon} still /><span>{ref.label}</span><VibeIcon name="close" still />
          </VibeButton>)}
        </div>}
        <AssistantInput key={chat.id} input={input} draft={draft} shortcuts={shortcuts} issue={issue} busy={busy} running={running} followUp={!!messages.length}
          change={value => { setConsent(undefined); change({ draft: value }); }}
          openInbox={() => showInbox(true)} send={submit}>
          <ModelPicker key={chat.id} services={providers ?? []} selection={selected} disabled={busy} compact={!history}
            settingsHref={settingsHref} choose={value => {
              setConsent(undefined);
              change(replyTo && value.version !== last?.version ?
                { selection: value, replyTo: undefined, notice: "已切换服务，旧回答的引用已移除。" } : { selection: value });
            }} />
          <div className="assistant-jump-slot" ref={setJumpTarget} />
          <VibeButton type={running ? "button" : "submit"} variant="text"
            className="assistant-send" shape="circle" size="compact" aria-label={running ? "停止生成" : "发送"}
            title={running ? "停止生成" : "发送"} disabled={!running && (!canAsk || !draftText || isPendingQuery(draft) || !!issue)}
            data-running={running || undefined}
            onClick={running ? event => {
              event.preventDefault();
              void stop();
              input.current?.focus({ preventScroll: true });
            } : undefined}>
            <span aria-hidden="true"><VibeIcon name="arrow-up" still /><i /></span>
          </VibeButton>
        </AssistantInput>
      </form>}
    </div>}
  </>;

  if (history) return createPortal(!visible ? hidden :
    <ConversationHistory inboxButton={inboxButton} current={{ id: chat.id, messages, settings: current.settings }}
      updateSettings={updateSettings} local={local} revision={historyRevision} busy={busy} running={running}
      select={switchThread} create={create} remove={() => setConfirm("delete")}
      settingsHref={settingsHref} returnTo={returnTo} minimize={() => setOpen(true)}>
      {conversation}
    </ConversationHistory>, target);

  return createPortal(<FloatingWindow inboxButton={inboxButton} side={side} unread={visible && unread > 0} busy={busy || !visible}
    settingsHref={settingsHref} model={visible ? selected?.model : undefined} close={() => setOpen(false)} create={create}>
    {visible ? conversation : hidden}
  </FloatingWindow>, target);
}
