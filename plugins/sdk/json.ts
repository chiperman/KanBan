export type JsonRecord = Record<string, unknown>;

export interface JsonDecoder {
  record(value: unknown, context?: string): JsonRecord;
  credentialRecord(value: string): JsonRecord;
  list(value: unknown, context: string): JsonRecord[];
  text(value: unknown, field: string): string;
  nonNegativeDecimal(value: unknown, field: string): string;
  identifier(value: unknown, field: string): string;
}

export function createJsonDecoder(provider: string): JsonDecoder {
  const response = `${provider} 响应`;

  function record(value: unknown, context = response): JsonRecord {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error(`${context}格式无效`);
    }
    return value as JsonRecord;
  }

  function list(value: unknown, context: string): JsonRecord[] {
    if (!Array.isArray(value)) throw new Error(`${context}格式无效`);
    return value.map((item) => record(item, context));
  }

  function credentialRecord(value: string): JsonRecord {
    try {
      return record(JSON.parse(value), `${provider} 凭证`);
    } catch {
      // 不暴露 JSON 解析异常，它可能包含凭证正文。
      throw new Error(`${provider} 只读凭证格式无效`);
    }
  }

  function text(value: unknown, field: string): string {
    if (typeof value !== "string" || value.length === 0) {
      throw new Error(`${response}缺少 ${field}`);
    }
    return value;
  }

  function nonNegativeDecimal(value: unknown, field: string): string {
    if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value)) {
      throw new Error(`${provider} 响应中的 ${field} 不是有效非负十进制数`);
    }
    return value;
  }

  function identifier(value: unknown, field: string): string {
    if (typeof value === "string" && value.length > 0) return value;
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
      return String(value);
    }
    throw new Error(`${response}缺少 ${field}`);
  }

  return { record, credentialRecord, list, text, nonNegativeDecimal, identifier };
}

export class AccountIdentityError extends Error {
  constructor() { super("平台未返回可核实的账户 UID，无法排除重复计入。请核对账户读取权限后重试。"); }
}

export function accountUid(value: unknown) {
  const uid = typeof value === "string" || Number.isSafeInteger(value) ? String(value) : "";
  if (!/^[1-9][0-9]*$/.test(uid)) throw new AccountIdentityError();
  return uid;
}
