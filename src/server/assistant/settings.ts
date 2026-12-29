import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AppServices } from "../app-services";
import type { StoredService } from "../persistence/sqlite-assistant-store";
import { DEFAULT_TEMPERATURE, type ModelService } from "@/shared/assistant";
import { AssistantError, conflict } from "./errors";
import { listModels, normalizeBaseURL } from "./gateway";

type Services = Pick<AppServices, "assistant" | "secrets">;
export const modelId = z.string().trim().regex(/^[^\p{C}]{1,256}$/u);
const connection = z.object({
  revision: z.uuid().nullable(),
  baseURL: z.string().trim().min(1).max(1024),
  // 未传表示保留同一地址的密钥，null 表示明确使用免密连接。
  apiKey: z.string().trim().regex(/^[!-~]{1,4096}$/).nullable().optional(),
});
const configuration = connection.extend({
  name: z.string().trim().regex(/^[^\p{C}]{1,48}$/u),
  model: modelId,
  makeDefault: z.boolean().default(false),
  temperature: z.number().min(0).max(2).optional(),
});

export function publicSettings(services: Services): ModelService[] {
  return services.assistant.providers().map(({ keyReference, ...provider }) =>
    ({ ...provider, hasKey: keyReference !== null }));
}

export async function readKey(services: Services, reference?: string | null) {
  if (!reference) return undefined;
  const key = await services.secrets.get(reference).catch(() => null);
  if (!key) throw new AssistantError("无法读取已保存的 API Key，请检查服务端加密密钥或在设置中重新填写。");
  return key;
}

function prior(services: Services, revision: string) {
  const current = services.assistant.providers().find(row => row.revision === revision);
  if (!current) conflict();
  return current;
}

function validateConnection(services: Services, input: z.infer<typeof connection>) {
  const previous = input.revision ? prior(services, input.revision) : null;
  const baseURL = normalizeBaseURL(input.baseURL);
  if (input.apiKey && input.apiKey.length >= 8 && input.baseURL.includes(input.apiKey)) {
    throw new AssistantError("请勿在服务地址中填写 API Key。");
  }
  if (previous?.keyReference && previous.baseURL !== baseURL && input.apiKey === undefined) {
    throw new AssistantError("服务地址已变化，请重新填写密钥或选择免密。");
  }
  return { baseURL, previous };
}

export async function discoverModels(services: Services, body: unknown, signal: AbortSignal) {
  const parsed = connection.strict().safeParse(body);
  if (!parsed.success) throw new AssistantError("请检查模型服务地址和 API Key。");
  const { baseURL, previous } = validateConnection(services, parsed.data);
  const key = parsed.data.apiKey === undefined ? await readKey(services, previous?.keyReference) : parsed.data.apiKey;
  return { baseURL, models: await listModels(baseURL, key ?? undefined, signal) };
}

async function applySettings(
  services: Services, previous: StoredService | null, next: Omit<StoredService, "isDefault"> | null, makeDefault = false,
) {
  const changedKey = previous?.keyReference !== next?.keyReference;
  try {
    services.assistant.configure(previous, next, makeDefault);
  } catch (error) {
    // 文件权限检查可能在 SQLite 提交后失败。仅清理确定未被引用的新密钥。
    if (changedKey && next?.keyReference && !services.assistant.providers().some(row => row.keyReference === next.keyReference)) {
      await services.secrets.remove(next.keyReference);
    }
    throw error;
  }
  if (changedKey && previous?.keyReference) {
    try { await services.secrets.remove(previous.keyReference); }
    catch { throw new AssistantError("配置已更新，但原密钥未能清理。请检查凭证目录权限并刷新设置。", 500); }
  }
  return { providers: publicSettings(services), version: next?.version ?? null };
}

export async function saveSettings(services: Services, body: unknown) {
  const parsed = configuration.strict().safeParse(body);
  if (!parsed.success) throw new AssistantError("请检查服务名称、地址、API Key、模型 ID 和温度（0～2）。");
  const { baseURL, previous } = validateConnection(services, parsed.data);
  const { apiKey, name, model, makeDefault, temperature = previous?.temperature ?? DEFAULT_TEMPERATURE } = parsed.data;
  if (apiKey && [name, model].some(value => apiKey === value || (apiKey.length >= 8 && value.includes(apiKey)))) {
    throw new AssistantError("请勿在服务名称或模型 ID 中填写 API Key。");
  }
  let keyReference = previous?.keyReference ?? null;
  if (apiKey === null) keyReference = null;
  else if (apiKey) {
    try { keyReference = await services.secrets.put(apiKey); }
    catch { throw new AssistantError("无法保存 API Key，请检查服务端加密密钥和凭证目录权限。", 500); }
  }
  const sameConnection = previous?.baseURL === baseURL && previous.keyReference === keyReference;
  const version = sameConnection ? previous.version : randomUUID();
  return applySettings(services, previous, {
    version, revision: randomUUID(), name, baseURL, model, temperature, keyReference,
  }, makeDefault);
}

export async function clearSettings(services: Services, body: unknown) {
  const parsed = z.strictObject({ revision: z.uuid() }).safeParse(body);
  if (!parsed.success) throw new AssistantError("请刷新模型设置后重试。");
  return applySettings(services, prior(services, parsed.data.revision), null);
}
