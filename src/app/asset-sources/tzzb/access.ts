import { headers } from "next/headers";
import type { PluginManagementStatus } from "@/domain/plugin-management";
import { tzzbEntry, type TzzbSetupData } from "@/shared/tzzb-preview";
import { allowsTzzbRenewal, localTzzbPage, tzzbEnabled } from "@/server/asset-source-plugins/tzzb-access";

// Called after the owner check. The picker and marketplace never need a portfolio.
export async function localTzzbSetup(plugins: PluginManagementStatus | undefined): Promise<TzzbSetupData | undefined> {
  if (!localTzzbPage(await headers()) || !tzzbEnabled(plugins)) {
    return undefined;
  }
  const { localTzzbSync } = await import("@/server/asset-source-plugins/tzzb-sync");
  const connection = localTzzbSync();
  await connection.ready;
  return { status: connection.status(), allowRenewal: allowsTzzbRenewal() };
}

export async function localTzzbEntry(plugins: PluginManagementStatus | undefined) {
  const setup = await localTzzbSetup(plugins);
  return setup && tzzbEntry(setup.status);
}
