"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { displayText, previewText, type Conversation, type ConversationSettings, type ConversationSummary } from "@/shared/assistant";
import { formatShanghaiDateTime } from "../shanghai-date-time";
import { VibeButton, VibeButtonSurface, VibeLink } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeField, VibeSearchField } from "../vibe/vibe-field";
import { VibeNotice } from "../vibe/vibe-notice";
import { AssistantFeedback } from "./feedback";
import { assistantRequest, requestError } from "./request";
import type { LocalThread, OpenThread } from "./use-conversations";

function highlight(text: string, needle: string) {
  const start = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (start < 0) return text;
  const end = start + needle.length;
  return <>{text.slice(0, start)}<mark>{text.slice(start, end)}</mark>{text.slice(end)}</>;
}

function ThreadMenu({ id, title, settings, disabled, updateSettings, remove }: {
  id: string;
  title: string;
  settings?: ConversationSettings;
  disabled: boolean;
  updateSettings(id: string, settings: ConversationSettings): void;
  remove(): void;
}) {
  const [open, toggle] = useState(false);
  const [name, rename] = useState<string>();
  const [saving, save] = useState(false);
  const [error, report] = useState("");
  function show(value: boolean) {
    toggle(value);
    rename(undefined);
    report("");
  }
  async function apply(patch: Partial<ConversationSettings>) {
    if (saving || disabled) return;
    save(true);
    report("");
    try {
      const result = await assistantRequest<{ settings: ConversationSettings }>("conversations/" + id, "PATCH", patch);
      updateSettings(id, result.settings);
      show(false);
    } catch (reason) {
      report(requestError(reason));
    } finally {
      save(false);
    }
  }
  return <Popover open={open && !disabled} onOpenChange={show} dismissible={!saving}>
    <PopoverTrigger render={<VibeButtonSurface type="button" variant="text" size="compact" shape="square"
      disabled={disabled} aria-label="管理会话" title="管理会话"><VibeIcon name="more" still /></VibeButtonSurface>} />
    <PopoverContent align="end" sideOffset={6} collisionPadding={12} aria-label="管理当前会话"
      className={name === undefined ? "workbench-tools-panel" : "assistant-rename"}>
      {error && <VibeNotice role="alert" tone="error">{error}</VibeNotice>}
      {name !== undefined ? <form onSubmit={event => {
        event.preventDefault();
        if (name.trim()) void apply({ title: name.trim() });
      }}>
        <VibeField fieldId="assistant-rename" label="会话名称" autoFocus maxLength={60} value={name}
          onFocus={event => event.currentTarget.select()} onChange={event => rename(event.target.value)} disabled={saving} />
        <div className="assistant-row">
          {settings?.title && <VibeButton variant="text" type="button" size="compact" disabled={saving}
            onClick={() => void apply({ title: null })}>恢复原名</VibeButton>}
          <div className="assistant-actions">
            <VibeButton type="button" variant="text" size="compact" disabled={saving} onClick={() => show(false)}>取消</VibeButton>
            <VibeButton type="submit" variant="primary" size="compact" disabled={saving || !name.trim()}>保存</VibeButton>
          </div>
        </div>
      </form> : <>
        <VibeButton type="button" variant="text" disabled={saving} onClick={() => rename(title.slice(0, 60))}>
          <VibeIcon name="edit" still />重命名
        </VibeButton>
        <VibeButton type="button" variant="text" disabled={saving} onClick={() => void apply({ pinned: !settings?.pinned })}>
          <VibeIcon name="pin" still />{settings?.pinned ? "取消置顶" : "置顶"}
        </VibeButton>
        <VibeButton type="button" variant="text" disabled={saving} onClick={() => void apply({ archived: !settings?.archived })}>
          <VibeIcon name="archive" still />{settings?.archived ? "移出归档" : "归档"}
        </VibeButton>
        <AssistantFeedback />
        <VibeButton type="button" variant="text" tone="danger" disabled={saving} onClick={() => { show(false); remove(); }}>
          <VibeIcon name="trash" still />删除会话
        </VibeButton>
      </>}
    </PopoverContent>
  </Popover>;
}

export function ConversationHistory({ current, local, revision, busy, running, select, updateSettings, create, remove, minimize,
  settingsHref, returnTo, children, inboxButton }: {
  inboxButton: ReactNode;
  current: Pick<Conversation, "id" | "messages" | "settings">;
  updateSettings(id: string, settings: ConversationSettings): void;
  local: LocalThread[];
  revision: number;
  busy: boolean;
  running: boolean;
  select(thread: OpenThread, turn?: number): void;
  create(): void;
  remove(): void;
  minimize(): void;
  settingsHref: string;
  returnTo: string;
  children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<ConversationSummary[]>();
  const [pending, setPending] = useState<{ id: string; turn?: number }>();
  const [archived, showArchive] = useState(false);
  const [listError, setListError] = useState("");
  const [openError, setOpenError] = useState<{ id: string; message: string; turn?: number }>();
  const [retry, refresh] = useState(0);
  const title = current.settings?.title ?? (current.messages.length ? displayText(current.messages[0]) : "新对话");
  const needle = query.trim().toLowerCase();
  const today = formatShanghaiDateTime(new Date()).slice(0, 10);
  const results = new Map(rows?.map(item => [item.id, item]));
  const live = new Map(local.map(item => [item.id, item]));
  const items = [
    ...local.filter(item => !results.has(item.id) && item.title.toLowerCase().includes(needle)).map(item => ({
      id: item.id, title: item.title, archived: !!item.settings?.archived, pinned: !!item.settings?.pinned,
      preview: "", updatedAt: "", matchTurn: undefined,
    })),
    ...(rows ?? []),
  ].filter(item => item.archived === archived || (!!needle && !archived));

  useEffect(() => {
    const controller = new AbortController();
    setListError("");
    const timer = window.setTimeout(async () => {
      try {
        const result = await assistantRequest<{ conversations: ConversationSummary[] }>("conversations",
          query.trim() ? "POST" : "GET", query.trim() ? { query } : undefined, controller.signal);
        if (!controller.signal.aborted) setRows(result.conversations);
      } catch (reason) { if (!controller.signal.aborted) setListError(requestError(reason)); }
    }, query ? 200 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [query, retry, revision, current.id]);

  // 读取历史期间旧对话仍在生成，但不能在旧输入框发送给错误的会话或服务。
  function requestThread(id?: string, turn?: number) {
    setOpenError(undefined);
    if (id && (live.has(id) || current.id === id)) {
      setPending(undefined);
      select(id, turn);
    } else setPending(id ? { id, turn } : undefined);
  }

  const open = useEffectEvent((thread: Conversation, turn?: number) => select(thread, turn));
  useEffect(() => {
    if (!pending) return;
    if (busy) { setPending(undefined); return; }
    const controller = new AbortController();
    assistantRequest<{ conversation: Conversation }>("conversations/" + pending.id, "GET", undefined, controller.signal)
      .then(({ conversation }) => {
        if (controller.signal.aborted) return;
        setPending(undefined);
        open(conversation, pending.turn);
      })
      .catch(reason => {
        if (controller.signal.aborted) return;
        setPending(undefined);
        setOpenError({ ...pending, message: requestError(reason) });
      });
    return () => controller.abort();
  }, [pending, busy]);

  return <section className="assistant-history-grid">
    <aside aria-label="会话列表">
      <header className="assistant-row">
        <h1>{archived ? "已归档" : "历史会话"}</h1>
        <div className="assistant-actions">
        <VibeButton type="button" variant="text" size="compact" shape="square" disabled={busy}
          title={archived ? "返回历史会话" : "已归档的会话"} aria-label={archived ? "返回历史会话" : "已归档的会话"}
          onClick={() => { requestThread(); showArchive(!archived); }}>
          <VibeIcon name={archived ? "arrow-left" : "archive"} still />
        </VibeButton>
        <VibeButton type="button" variant="text" size="compact" disabled={busy}
          onClick={() => { requestThread(); showArchive(false); setQuery(""); create(); }}><VibeIcon name="plus" />新对话</VibeButton>
        </div>
      </header>
      <VibeSearchField label="搜索会话" fieldId="assistant-search" hideLabel placeholder="搜索会话"
        value={query} onValueChange={value => { setQuery(value); setRows(undefined); }} />
      {(openError || listError) && <VibeNotice tone="error" role="alert" actions={
        <VibeButton type="button" variant="outline" disabled={busy}
          onClick={() => openError ? requestThread(openError.id, openError.turn) : refresh(n => n + 1)}>重试</VibeButton>
      }>{openError ? "未切换会话。" + openError.message : listError}</VibeNotice>}
      <div className="assistant-list">
        {items.map(item => {
          const local = live.get(item.id);
          const time = item.updatedAt && formatShanghaiDateTime(item.updatedAt);
          const loading = pending?.id === item.id;
          const preview = previewText(item.preview);
          return <div key={item.id} className="assistant-list-item" data-selected={item.id === current.id || undefined}>
            <VibeButton type="button" variant="text" aria-current={item.id === current.id || undefined}
              disabled={busy} aria-busy={loading} onClick={() => requestThread(item.id, item.matchTurn)}>
              <span className="assistant-list-heading">
                {item.pinned && <VibeIcon name="pin" still />}
                {item.archived && !archived && <VibeIcon name="archive" still />}
                <span className="assistant-list-title" title={item.title}>{highlight(item.title, needle)}</span>
                {loading ? <span role="status">读取中…</span> : local ?
                  <span role="status" className={local.running ? "assistant-answering" : undefined}>
                    {local.running ? "回答中" : "草稿"}
                  </span> : time && <time dateTime={item.updatedAt} title={time}>
                    {time.startsWith(today) ? time.slice(-5) : time.slice(5, 10)}
                  </time>}
              </span>
              {preview && <span className="assistant-preview">{highlight(preview, needle)}</span>}
            </VibeButton>
          </div>;
        })}
        {!rows && !listError && <p role="status">正在读取会话…</p>}
        {!items.length && rows && !listError &&
          <p className="assistant-hint">{query.trim() ? "没有匹配的会话" : archived ? "暂无归档会话" : "暂无历史会话"}</p>}
      </div>
    </aside>
    <section className="assistant-dialog" aria-label="当前会话" aria-busy={!!pending} inert={!!pending}>
      <header className="assistant-row">
        <h2 title={title}>{title}</h2>
        <div className="assistant-actions">
          {current.settings?.archived && <span className="assistant-hint">已归档</span>}
          <VibeLink href={returnTo} onNavigate={minimize} variant="text" size="compact">
            <VibeIcon name="assistant" />在悬浮窗继续
          </VibeLink>
          {inboxButton}
          <VibeLink href={settingsHref} variant="text" shape="square" size="compact" title="模型设置" aria-label="模型设置">
            <VibeIcon name="settings" still />
          </VibeLink>
          {current.messages.length > 0 && !running && <ThreadMenu key={current.id} id={current.id} title={title}
            settings={current.settings} disabled={busy} remove={remove} updateSettings={updateSettings} />}
        </div>
      </header>
      {children}
    </section>
  </section>;
}
