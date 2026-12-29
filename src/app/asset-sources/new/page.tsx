import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { connectedAccountCounts } from "@/domain/asset-sources";
import { redirect } from "next/navigation";

import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin";
import { sourceAuthorizationProvider } from "@/server/asset-source-plugins/provider-id";
import { getServices } from "@/server/composition";
import { AssetSourceFlow } from "@/ui/asset-source-flow";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";

export default async function NewAssetSourcePage({
  searchParams,
}: {
  searchParams: PageSearchParams;
}) {
  await redirectLoopbackIpToLocalhost("/asset-sources/new", searchParams);
  const services = getServices();
  if ((await services.auth.currentSession()) === null) redirect("/");

  const query = await searchParams;
  const plugin = typeof query.plugin === "string" && !query.longbridge_error && !query.longbridge_preview
    ? query.plugin : "";
  const initialProvider = sourceAuthorizationProvider(plugin) ?? undefined;

  return (
    <WorkbenchPage className="page-workbench-destination page-asset-source-flow">
      <AssetSourceFlow
        key={initialProvider}
        initialProvider={initialProvider}
        accountCounts={connectedAccountCounts(await services.assetSources.listConnections())}
        currentDay={shanghaiDay(services.clock.now())}
      />
    </WorkbenchPage>
  );
}
