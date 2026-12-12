import { redirect } from "next/navigation";
import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { readAssetRefreshState } from "@/server/refresh/asset-refresh-state";
import { AssetsHoldingsWorkspace } from "@/ui/assets-holdings-workspace";
import { assetRefreshRegistration, readProfitColorScheme, workbenchSource } from "@/server/workbench-pages";
import { SessionGuard } from "@/ui/session-guard";
import { WorkbenchShell } from "@/ui/workbench-shell";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";

export default async function AssetsPage({
  searchParams,
}: {
  searchParams: PageSearchParams;
}) {
  await redirectLoopbackIpToLocalhost("/assets", searchParams);
  const services = getServices();
  if ((await services.auth.currentSession()) === null) redirect("/");
  if ((await searchParams)?.view === "sources") {
    redirect("/settings?view=data#asset-sources");
  }
  const [storedSources, fullRefreshState, profitColorScheme] = await Promise.all([
    services.assetSources.list(),
    readAssetRefreshState(services),
    readProfitColorScheme(),
  ]);

  return (
    <SessionGuard>
      <WorkbenchShell
        refreshEnabled
        refreshRegistration={assetRefreshRegistration(fullRefreshState, storedSources)}
      >
        <WorkbenchPage className="page-workbench-destination">
          <AssetsHoldingsWorkspace sources={storedSources.map(workbenchSource)} profitColorScheme={profitColorScheme} />
        </WorkbenchPage>
      </WorkbenchShell>
    </SessionGuard>
  );
}
