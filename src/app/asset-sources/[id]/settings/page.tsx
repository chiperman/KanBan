import { redirect, notFound } from "next/navigation";

import { walletAssetChoices } from "@/domain/evm-token-preferences";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { readAssetRefreshState } from "@/server/refresh/asset-refresh-state";
import { assetRefreshRegistration } from "@/server/workbench-pages";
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
  const [source, refresh] = await Promise.all([
    services.assetSources.get(id),
    readAssetRefreshState(services),
  ]);
  if (!source || !source.kind.startsWith("evm-watch-")) notFound();

  const name = assetSourceDisplayName(source);

  return (
    <WorkbenchPage refreshRegistration={assetRefreshRegistration(refresh, [source])}>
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
        assets={walletAssetChoices(source)}
      />
    </WorkbenchPage>
  );
}
