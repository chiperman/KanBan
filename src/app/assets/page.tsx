import { withLocalTzzb } from "../asset-sources/tzzb/current";
import { redirect } from "next/navigation";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { scopeAssetObservations } from "@/domain/total-asset-trend";
import { isCalendarDay } from "@/shared/guards";
import { redirectLoopbackIpToLocalhost, type PageSearchParams } from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { readPortfolio } from "@/server/portfolio";
import { readAssetRefreshState } from "@/server/refresh/asset-refresh-state";
import { assetRefreshRegistration, workbenchSource } from "@/server/workbench-pages";
import { HistoricalAccount } from "@/ui/assets-holdings-workspace";
import { PortfolioWorkspace } from "@/ui/portfolio-workspace";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";

export default async function AssetsPage({ searchParams }: { searchParams: PageSearchParams }) {
  await redirectLoopbackIpToLocalhost("/assets", searchParams);
  const query = await searchParams;
  const services = getServices();
  const session = await services.auth.currentSession();
  if (session === null) redirect("/");
  const currentDay = shanghaiDay(services.clock.now());
  const day = query.day;
  if (!isCalendarDay(day) || day > currentDay) {
    const data = await readPortfolio(services, session, "assets");
    return withLocalTzzb(data.sources, <PortfolioWorkspace data={data} />);
  }

  const id = typeof query.source === "string" ? query.source : "";
  const [stored, refresh, manualRecords, books, observation] = await Promise.all([
    services.assetSources.list(),
    readAssetRefreshState(services),
    services.manualAssetRecords.list(),
    services.investmentBooks.readInvestmentBooks(),
    services.dailyAssetSnapshots.readTrendObservation(day),
  ]);
  const sources = stored.map(workbenchSource);
  const source = sources.find(row => row.id === id);
  const archived = observation && scopeAssetObservations({
    observations: [observation], sources, currentDay, members: books.members, manualRecords,
  })[0].byId.get(id);
  const fallback = !archived && source && source.kind !== "manual"
    ? (await services.assetSourceDetails.readSourceHistory({ sourceId: id, from: day, to: day }))?.find(row => row.day === day)
    : undefined;
  return (
    <WorkbenchPage currentDay={currentDay} refreshRegistration={assetRefreshRegistration(refresh, stored)}>
      <HistoricalAccount day={day} source={source} archived={archived} fallback={fallback}
        manualRecords={manualRecords.filter(row => row.sourceId === id)} />
    </WorkbenchPage>
  );
}
