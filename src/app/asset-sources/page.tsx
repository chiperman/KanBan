import { withLocalTzzb } from "./tzzb/current";
import { redirect } from "next/navigation";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { projectTotalAssetTrendObservations, scopeAssetObservations } from "@/domain/total-asset-trend";
import { redirectLoopbackIpToLocalhost, type PageSearchParams } from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { readAssetRefreshState } from "@/server/refresh/asset-refresh-state";
import { assetRefreshRegistration, readProfitColorScheme, workbenchSource } from "@/server/workbench-pages";
import { AssetSourcesWorkspace } from "@/ui/asset-sources-workspace";
import { prepareOverviewTrend } from "@/ui/daily-overview/model";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";

export default async function AssetSourcesPage({ searchParams }: { searchParams: PageSearchParams }) {
  await redirectLoopbackIpToLocalhost("/asset-sources", searchParams);
  const services = getServices();
  if ((await services.auth.currentSession()) === null) redirect("/");
  const currentDay = shanghaiDay(services.clock.now());
  const [stored, observations, imported, manualRecords, books, refresh, profitColorScheme] = await Promise.all([
    services.assetSources.list(),
    services.dailyAssetSnapshots.listTrendObservations(),
    services.dailyAssetSnapshots.listImportedSourceHistoryObservations(),
    services.manualAssetRecords.list(),
    services.investmentBooks.readInvestmentBooks(),
    readAssetRefreshState(services),
    readProfitColorScheme(),
  ]);
  const sources = stored.map(workbenchSource);
  const scoped = scopeAssetObservations({ observations, sources, members: books.members, manualRecords });
  const history = prepareOverviewTrend(projectTotalAssetTrendObservations(scoped, imported), currentDay, books.members);
  return withLocalTzzb(sources,
    <WorkbenchPage currentDay={currentDay} refreshEnabled refreshRegistration={assetRefreshRegistration(refresh, stored)}>
      <AssetSourcesWorkspace
        currentDay={currentDay}
        sources={sources}
        prior={{ USD: history.USD.prior, HKD: history.HKD.prior, CNY: history.CNY.prior }}
        profitColorScheme={profitColorScheme}
        cleanupPending={(await searchParams)?.notice === "source-cleanup-pending"}
      />
    </WorkbenchPage>
  );
}
