import { CHAIN_RPC, type PluginService } from "@/domain/plugin-services";
import type { Clock, EvmChain, ExternalServiceConfiguration, ExternalServiceConfigurationInput } from "@/server/ports";
import { normalizeServiceValue } from "@/server/plugin-service-configuration";

export class InMemoryExternalServiceConfiguration implements ExternalServiceConfiguration {
  private services = new Map<PluginService, { value: string; verifiedAt: string }>();

  constructor(private readonly clock: Clock) {}

  private connection(service: PluginService) {
    const entry = this.services.get(service);
    return { configured: !!entry, verifiedAt: entry?.verifiedAt ?? null };
  }

  async status() {
    return {
      coinGecko: this.connection("coinGecko"),
      ethereumRpc: this.connection("ethereumRpc"),
      bscRpc: this.connection("bscRpc"),
    };
  }

  async verifyAndSaveService(input: ExternalServiceConfigurationInput) {
    const value = normalizeServiceValue(input);
    this.services.set(input.service, { value, verifiedAt: this.clock.now().toISOString() });
    return this.connection(input.service);
  }

  async coinGeckoDemoApiKey() {
    return this.services.get("coinGecko")?.value ?? null;
  }

  async rpcUrl(chain: EvmChain) {
    return this.services.get(CHAIN_RPC[chain])?.value ?? null;
  }
}
