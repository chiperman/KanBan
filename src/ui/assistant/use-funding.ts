"use client";

import { useEffect, useRef, useState } from "react";
import { fundingCard, type AssistantMessage, type Conversation, type FundingFields, type ModelService } from "@/shared/assistant";
import { isRecord } from "@/shared/guards";
import { useAssetRefresh } from "../asset-refresh-provider";
import { RecordSaveOutcomeUnknown, RecordSaveRejected, saveRecordRequest } from "../financial-record-requests";
import { assistantRequest, requestError } from "./request";

type Editor = {
  id: string;
  fields?: FundingFields;
  editing?: boolean;
  duplicate?: string;
  problem?: string;
  check?: boolean;
  working?: "confirm" | "cancel" | "check" | "void";
};

// 编辑和保存状态跟随会话，浮窗收起或切换挂载位置不会重置字段、重复发送。
export function useFunding(threadId: string, messages: AssistantMessage[], providers: ModelService[] | undefined,
  refreshCard: (next: AssistantMessage[], thread?: Conversation) => void) {
  const { dataChanged } = useAssetRefresh();
  const [editor, update] = useState<Editor>();
  const request = useRef<AbortController | null>(null);
  const latest = messages.findLast(message => fundingCard(message));
  const card = fundingCard(latest);
  const active = latest && card?.state === "pending" ? latest.id : undefined;
  const state = editor?.id === active ? editor : undefined;
  const fields = state?.fields ?? (card?.state === "pending" ? card.fields : undefined);
  const expired = card?.state === "pending" && (card.connection === null ||
    !!providers && !providers.some(provider => provider.version === card.connection));

  useEffect(() => () => request.current?.abort(), []);

  async function decide(action: NonNullable<Editor["working"]>) {
    if (!active || !fields || request.current || (state?.check && action !== "check")) return;
    if ((action === "confirm" || action === "void") && (expired || !providers)) return;
    if (action === "void" && fields.target?.mode !== "void") return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const path = "conversations/" + threadId;
    update({ ...state, id: active, working: action });
    try {
      if (action === "check") {
        const { conversation } = await assistantRequest<{ conversation: Conversation }>(path, "GET", undefined,
          AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
        if (signal.aborted) return;
        const updated = conversation.messages.find(message => message.id === active);
        if (!updated) throw new Error("未找到这张卡片，请到收益页核对最新记录。");
        refreshCard(conversation.messages, conversation);
        const result = fundingCard(updated);
        if (result?.state === "pending") {
          update({ ...state, id: active, check: false, problem: result.connection ? "这张卡片尚未保存，请核对输入后再确认。" : undefined });
        } else {
          update(undefined);
          if (fundingCard(updated)?.state === "saved") dataChanged();
        }
        return;
      }
      const { target, ...values } = fields;
      const result = await saveRecordRequest("/api/assistant/" + path + "/funding", {
        method: "POST", cancellation: signal,
        body: action !== "confirm" ? { action, answerId: active }
          : { action, answerId: active, ...values, duplicate: state?.duplicate },
      });
      if (signal.aborted) return;
      if (typeof result.duplicate === "string") {
        update({ id: active, fields, duplicate: result.duplicate });
        return;
      }
      if (!isRecord(result.answer) || result.answer.id !== active || result.answer.role !== "assistant" ||
          !Array.isArray(result.answer.parts)) {
        throw new RecordSaveOutcomeUnknown();
      }
      const answer: AssistantMessage = { id: active, role: "assistant", parts: result.answer.parts, metadata: latest?.metadata };
      if (fundingCard(answer)?.state !== (action === "cancel" ? "cancelled" : "saved")) throw new RecordSaveOutcomeUnknown();
      refreshCard(messages.map(message => message.id === active ? answer : message));
      update(undefined);
      if (action !== "cancel") dataChanged();
    } catch (error) {
      if (signal.aborted) return;
      const unknown = error instanceof RecordSaveOutcomeUnknown;
      const problem = unknown ? "还无法确认这笔记录的状态，请先核对。输入已保留。" : requestError(error);
      update({ ...state, id: active, problem, check: unknown || action === "check" || (error instanceof RecordSaveRejected && error.status === 409) });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  return {
    active, fields, state, expired, dirty: !!state?.fields, busy: !!state?.working, decide,
    reset: () => update(undefined),
    edit: (editing: boolean) => { if (active) update({ id: active, editing, fields: state?.fields }); },
    change: (next: FundingFields) => { if (active) update({ id: active, editing: true, fields: next }); },
  };
}

export type FundingEditor = ReturnType<typeof useFunding>;
