"use client";

import type { PluginCatalogStatus, PluginManagementStatus } from "@/domain/plugin-management";
import { PluginMarketplace } from "./plugin-marketplace";

/** Settings entry point for the three plugin sources. */
export function OfficialIntegrations({
  initialStatus,
  initialCatalog = null,
  demoMode = false,
}: {
  initialStatus: PluginManagementStatus;
  initialCatalog?: PluginCatalogStatus | null;
  demoMode?: boolean;
}) {
  return (
    <PluginMarketplace
      initialStatus={initialStatus}
      initialCatalog={initialCatalog}
      demoMode={demoMode}
    />
  );
}
