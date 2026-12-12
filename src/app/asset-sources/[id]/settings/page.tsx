import { redirect, notFound } from "next/navigation";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { evmPreferenceGroups } from "@/ui/evm-token-preference-model";
import { EvmTokenPreferenceSettings } from "@/ui/evm-token-preference-settings";
import { VibeLink } from "@/ui/vibe/vibe-button";
import { WorkbenchPageHeader } from "@/ui/workbench-page-header";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";

export default async function AssetSourceSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: PageSearchParams;
}) {
  const { id } = await params;
  await redirectLoopbackIpToLocalhost(
    `/asset-sources/${encodeURIComponent(id)}/settings`,
    searchParams,
  );

  const services = getServices();
  if ((await services.auth.currentSession()) === null) redirect("/");
  const source = (await services.assetSources.list()).find(
    (item) => item.id === id,
  );
  if (!source || !source.kind.startsWith("evm-watch-")) notFound();

  const name = assetSourceDisplayName(source);

  return (
    <WorkbenchPage>
      <WorkbenchPageHeader
        actions={(
          <VibeLink
            href={`/asset-sources/${encodeURIComponent(source.id)}`}
            variant="outline"
          >
            返回来源详情
          </VibeLink>
        )}
        title="管理资产范围"
      />
      <EvmTokenPreferenceSettings
        key={source.id}
        sourceId={source.id}
        name={name}
        network={source.kind === "evm-watch-bsc" ? "BSC" : "ETH"}
        assets={evmPreferenceGroups(source)}
      />
    </WorkbenchPage>
  );
}
