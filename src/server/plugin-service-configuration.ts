import { PLUGIN_SERVICES } from "@/domain/plugin-services";
import type { ExternalServiceConfigurationInput } from "@/server/ports";

export type ExternalServiceVerifier = (input: ExternalServiceConfigurationInput) => Promise<void>;

// 常驻服务与路由可能来自不同的 Next.js 模块实例，只有明确的配置拒绝能回显。
const serviceRejection = Symbol.for("kanban.plugin-service-rejection");

export class ServiceConfigurationError extends Error {
  readonly [serviceRejection] = true;

  static is(error: unknown): error is ServiceConfigurationError {
    return error instanceof Error && serviceRejection in error && error[serviceRejection] === true;
  }
}

export function normalizeServiceValue({ service, value }: ExternalServiceConfigurationInput) {
  const normalized = value.trim();
  const { field } = PLUGIN_SERVICES[service];
  if (!normalized) throw new ServiceConfigurationError(`请输入${field}。`);
  if (service === "coinGecko") return normalized;
  const url = URL.parse(normalized);
  if (!url || (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost"))) {
    throw new ServiceConfigurationError(`请输入有效的 ${field}，远程节点须使用 HTTPS。`);
  }
  return url.toString();
}
