import { randomUUID } from "node:crypto";
import type { SecretStore } from "../ports";
import type { SqliteAssistantStore, StoredModel } from "../persistence/sqlite-assistant-store";
import type { Command } from "./commands";
import { AssistantError, conflict } from "./errors";
import { complete, normalizeBaseURL } from "./gateway";

export function publicModels(store: SqliteAssistantStore) {
  return store.models().map(({ keyReference, ...model }) => ({ ...model, hasKey: keyReference !== null }));
}

type Services = { store: SqliteAssistantStore; secrets: SecretStore; check(): void };
export async function configureModel(
  { store, secrets, check }: Services, command: Extract<Command, { action: "configure" | "removeModel" }>,
) {
  const id = command.action === "configure" ? command.model.id : command.id;
  const previous = id ? store.models().find(model => model.id === id) : null;
  if (id && !previous) conflict();
  let next: StoredModel | undefined;
  if (command.action === "configure") {
    const { name, model, temperature, apiKey } = command.model;
    const baseURL = normalizeBaseURL(command.model.baseURL);
    if (previous?.keyReference && previous.baseURL !== baseURL && apiKey === undefined) {
      throw new AssistantError("服务地址已变化，请重新填写密钥或明确选择免密。");
    }
    if (apiKey && [name, model, baseURL].some(field => field === apiKey || (apiKey.length >= 8 && field.includes(apiKey)))) {
      throw new AssistantError("请只在密钥栏填写 API Key。");
    }
    const keyReference = apiKey === undefined ? previous?.keyReference ?? null : apiKey ? await secrets.put(apiKey) : null;
    next = { id: randomUUID(), name, model, temperature, baseURL, keyReference };
  }
  try {
    check();
    if (!store.replaceModel(id, next)) conflict();
  } catch (error) {
    if (next?.keyReference && next.keyReference !== previous?.keyReference && !store.models().some(m => m.id === next.id)) {
      await secrets.remove(next.keyReference);
    }
    throw error;
  }
  if (previous?.keyReference && previous.keyReference !== next?.keyReference) {
    try { await secrets.remove(previous.keyReference); }
    catch { throw new AssistantError("模型配置已更新，但旧密钥清理失败。请检查本机凭证目录权限。", 500); }
  }
}

export async function askModel(
  { store, secrets, check }: Services, service: StoredModel, summary: string, history: string[],
  question: string | null, signal: AbortSignal,
) {
  const key = service.keyReference ? await secrets.get(service.keyReference).catch(() => null) : null;
  if (service.keyReference && !key) throw new AssistantError("无法读取 API Key，请在模型设置中重新填写。");
  check();
  if (!store.models().some(model => model.id === service.id)) conflict();
  return complete(service, key, summary, history, question, signal);
}
