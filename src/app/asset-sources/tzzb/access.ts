import { headers } from "next/headers";
import type { PluginManagementStatus } from "@/domain/plugin-management";
import type { TzzbEntry } from "@/shared/tzzb-preview";
import { localPreviewEnabled } from "@/server/asset-source-plugins/tzzb-client";

// Called after the owner check. The picker and marketplace never need a portfolio.
export async function localTzzbEntry(plugins: PluginManagementStatus | undefined): Promise<TzzbEntry | undefined> {
  if (process.env.NODE_ENV !== "development" || !localPreviewEnabled(await headers()) ||
    !plugins?.installed.some(p => p.id === "plugin:tzzb" && p.channel === "bundled" && p.enabled && p.healthy)) {
    return undefined;
  }
  const { localTzzbSync } = await import("@/server/asset-source-plugins/tzzb-sync");
  const connection = localTzzbSync();
  await connection.ready;
  return connection.status().connected ? "manage" : "add";
}
