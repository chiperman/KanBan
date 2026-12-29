"use client";

import { toLabel, type TokenInputValue } from "@ui-sdk/react/token-input";
import { Chat, useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useRef, useState } from "react";
import {
  displayText, questionInfo, type AssetReference, type ToolShortcut, type QuestionPart, type AssistantMessage, type Conversation, type ConversationSettings, type HistoryChoice, type ModelSelection,
} from "@/shared/assistant";
import { assistantFetch, assistantRequest, AssistantRequestError, requestError } from "./request";

const transport = new DefaultChatTransport<AssistantMessage>({
  api: "/api/assistant/chat",
  fetch: assistantFetch,
  prepareSendMessagesRequest({ id, messages, body }) {
    // 只发本次问题和选择。历史、工具回执和连接凭证始终由服务端读取。
    return { body: {
      id, turns: (messages.length - 1) / 2, question: body?.question,
      version: body?.version, model: body?.model, currency: body?.currency, historyChoice: body?.historyChoice, replyTo: body?.replyTo,
    } };
  },
});

type Session = {
  chat: Chat<AssistantMessage>;
  title: string;
  settings?: ConversationSettings;
  draft: TokenInputValue;
  notice: string;
  contextStart: number;
  replyTo?: string;
  excluded?: string[];
  recovered?: { draft: TokenInputValue; replyTo?: string };
  verification?: { answer: string; draft: TokenInputValue; checking?: boolean };
  last?: ModelSelection;
  selection?: ModelSelection;
  running?: ModelSelection;
};

type Attempt = {
  chat: Chat<AssistantMessage>;
  previous: AssistantMessage[];
  draft: TokenInputValue;
  replyTo?: string;
  selection: ModelSelection;
};

export type OpenThread = Conversation | string;
export type LocalThread = { id: string; title: string; running: boolean; settings?: ConversationSettings };

function retained(session: Session) {
  return session.running || toLabel(session.draft).trim() || session.replyTo || session.recovered || session.verification ||
    (session.last && session.selection &&
      (session.selection.version !== session.last.version || session.selection.model !== session.last.model));
}

// 首项是当前会话。只订阅它的流，后台任务只在完成时更新列表。
export function useConversations(visible: boolean) {
  const attempts = useRef(new Map<string, Attempt>());
  const [sessions, setSessions] = useState<Session[]>(() => [createSession()]);
  const [historyRevision, refresh] = useState(0);
  const current = sessions[0];
  const { messages, error, setMessages, stop } = useChat({ chat: current.chat, throttle: 40 });

  useEffect(() => {
    const runs = attempts.current;
    const stopAll = () => { for (const { chat } of runs.values()) void chat.stop(); };
    if (!visible) stopAll();
    return stopAll;
  }, [visible]);

  function createSession(thread?: Conversation): Session {
    const id = thread?.id ?? crypto.randomUUID();
    const chat = new Chat<AssistantMessage>({
      id, transport, messages: thread?.messages,
      onFinish({ message, isAbort, isError, isDisconnect, finishReason }) {
        const attempt = attempts.current.get(id);
        if (!attempt || attempt.chat !== chat) return;
        attempts.current.delete(id);
        const interrupted = !isAbort && (isDisconnect || (!isError && finishReason !== "stop"));
        const failed = isAbort || isError || interrupted;
        const conflict = chat.error instanceof AssistantRequestError && chat.error.status === 409;
        if (failed) chat.messages = attempt.previous;
        setSessions(items => items.map(item => {
          if (item.chat !== chat) return item;
          if (!failed) return {
            ...item, running: undefined, last: attempt.selection, excluded: undefined,
            contextStart: item.last?.version !== attempt.selection.version ? attempt.previous.length : item.contextStart,
          };
          // 用户可能已经在输入下一条。保留两个问题，不用中止的输入覆盖新草稿。
          const written = !!toLabel(item.draft).trim() || !!item.replyTo;
          return {
            ...item, running: undefined, draft: written ? item.draft : attempt.draft,
            replyTo: written ? item.replyTo : attempt.replyTo,
            recovered: written ? { draft: attempt.draft, replyTo: attempt.replyTo } : undefined,
            verification: interrupted || conflict ? { answer: message.id, draft: attempt.draft } : undefined,
            notice: isAbort ? (written ? "已停止生成，当前草稿已保留。" : "已停止生成，问题已放回输入框。")
              : interrupted ? "连接中断，问题已保留。请先核对本机会话，避免重复发送。" : "",
          };
        }).filter((item, index) => !index || retained(item)));
        refresh(value => value + 1);
      },
    });
    const last = thread ? { version: thread.version, model: thread.model } : undefined;
    return { chat, title: thread ? displayText(thread.messages[0]) : "", last, selection: last, draft: [], notice: "",
      settings: thread?.settings, contextStart: thread?.contextStart ?? 0 };
  }

  function activate(target?: OpenThread, remove = false) {
    const id = typeof target === "string" ? target : target?.id;
    const existing = sessions.find(item => item.chat.id === id);
    if (!existing && typeof target === "string") return;
    const next = existing ?? createSession(typeof target === "string" ? undefined : target);
    setSessions(items => [
      items.find(item => item.chat === next.chat) ?? next,
      ...items.filter(item => item.chat !== next.chat && !(remove && item.chat === current.chat) && retained(item)),
    ]);
    if (remove) refresh(value => value + 1);
  }

  function change(patch: Partial<Pick<Session, "draft" | "recovered" | "notice" | "selection" | "replyTo" | "excluded" | "verification">>) {
    if (error) current.chat.clearError();
    setSessions(items => items.map(item => item.chat === current.chat ? { ...item, notice: "", ...patch } : item));
  }

  function updateSettings(id: string, settings: ConversationSettings) {
    setSessions(items => items.map(item => item.chat.id === id ? { ...item, settings } : item));
    refresh(value => value + 1);
  }

  function refreshCard(next: AssistantMessage[], thread?: Conversation) {
    setMessages(next);
    if (thread) {
      const last = { version: thread.version, model: thread.model };
      const contextStart = thread.contextStart ?? 0;
      const answers = new Set(next.slice(contextStart).filter(message => message.role === "assistant").map(message => message.id));
      setSessions(items => items.map(item => {
        if (item.chat.id !== thread.id) return item;
        const replyTo = item.replyTo && answers.has(item.replyTo) ? item.replyTo : undefined;
        const recovered = item.recovered;
        // 另一窗口可能追加了新问题。不要把它的范围套在本窗口已写好的草稿上。
        const changed = !replyTo && messages.at(-1)?.id !== next.at(-1)?.id && !!toLabel(item.draft).trim();
        return {
          ...item, last, settings: thread.settings, contextStart, replyTo,
          excluded: changed ? next.at(-1)?.metadata?.references.map(ref => ref.key) : item.excluded,
          recovered: recovered?.replyTo && !answers.has(recovered.replyTo) ? { draft: recovered.draft } : recovered,
        };
      }));
    }
    refresh(value => value + 1);
  }

  // 最后一帧断线时本机可能已经保存，以回答 ID 核对，绝不自动重发或覆盖刚写的新问题。
  async function verify() {
    const { chat, verification } = current;
    if (!verification || verification.checking) return;
    change({ verification: { ...verification, checking: true }, notice: "正在核对本机会话…" });
    try {
      const { conversation } = await assistantRequest<{ conversation: Conversation }>(
        "conversations/" + chat.id, "GET", undefined, AbortSignal.timeout(15_000));
      const found = conversation.messages.some(item => item.role === "assistant" && item.id === verification.answer);
      refreshCard(conversation.messages, conversation);
      change({
        verification: undefined,
        ...(found && current.draft === verification.draft && { draft: [], replyTo: undefined, excluded: undefined }),
        ...(found && current.recovered?.draft === verification.draft && { recovered: undefined }),
        notice: found ? "已找回完整回答。" : "已更新本机会话，问题已保留，请核对后再发送。",
      });
    } catch (error) {
      if (error instanceof AssistantRequestError && error.status === 404) {
        if (current.last) {
          const replacement = createSession();
          setSessions(items => items.map(item => item.chat !== chat ? item : {
            ...replacement, selection: item.selection, draft: item.draft,
            recovered: item.recovered && { draft: item.recovered.draft },
            notice: "原会话已删除，问题已移到新对话。",
          }));
          refresh(value => value + 1);
        } else change({ verification: undefined, notice: "本机还没有这条回答。请核对问题后再发送。" });
      } else change({ verification, notice: "未能核对本机会话。" + requestError(error) });
    }
  }

  function send(draft: TokenInputValue, selection: ModelSelection, currency: string, shortcuts: ToolShortcut[], historyChoice?: HistoryChoice) {
    const { chat, replyTo } = current;
    const text = toLabel(draft).trim();
    const question: QuestionPart[] = draft.map(part => typeof part === "string" ? part :
      part.type === "skill" ? { skill: part.value } : { key: part.value });
    const references = draft.flatMap(part => typeof part === "string" || part.type === "skill" ? [] :
      [{ key: part.value, kind: part.type as AssetReference["kind"], label: part.label.slice(1) }]);
    if (!visible || current.verification || attempts.current.has(chat.id) || !text) return;
    chat.clearError();
    attempts.current.set(chat.id, { chat, previous: chat.messages, draft, selection, replyTo });
    setSessions(items => items.map(item => item.chat !== chat ? item : {
      ...item, running: selection, selection, draft: [], notice: "", recovered: undefined, replyTo: undefined,
      title: item.last ? item.title : text,
    }));
    void chat.sendMessage({ text, metadata: questionInfo(question, references, shortcuts, replyTo) },
      { body: { ...selection, currency, historyChoice, question, replyTo } });
  }

  const local: LocalThread[] = sessions.filter(item => item.running || toLabel(item.draft).trim() || item.replyTo || item.recovered || item.verification)
    .map(item => ({
      id: item.chat.id, settings: item.settings, title: item.settings?.title ?? (item.last || item.running ? item.title : toLabel(item.draft)).slice(0, 60),
      running: !!item.running,
    }));
  return { current, local, historyRevision, messages, error, refreshCard, stop, activate, change, send, updateSettings, verify };
}
