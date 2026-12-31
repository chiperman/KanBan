import { trendRangeBounds, type InvestmentPerformanceIntervalPreset } from "@/domain/investment-performance-trend";
import { notFound, redirect } from "next/navigation";

import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { longbridgeReferenceRates } from "@/domain/valuation";
import { defaultManualAssetRecordCurrency } from "@/domain/manual-asset-records";
import { manualSourceBookAssetHistory } from "@/domain/investment-books";
import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin";
import { readSourceDirectoryHistory } from "@/server/source-directory";
import { getServices } from "@/server/composition";
import { readAssetRefreshState } from "@/server/refresh/asset-refresh-state";
import { assetRefreshRegistration, readProfitColorScheme } from "@/server/workbench-pages";
import { AssetSourceDetail } from "@/ui/asset-source-detail";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";

export default async function AssetSourceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: PageSearchParams;
}) {
  const { id } = await params;
  await redirectLoopbackIpToLocalhost(
    `/asset-sources/${encodeURIComponent(id)}`,
    searchParams,
  );

  const services = getServices();
  if ((await services.auth.currentSession()) === null) redirect("/");
  const currentDay = shanghaiDay(services.clock.now());
  const query = await searchParams;
  const value = query?.interval;
  const preset: InvestmentPerformanceIntervalPreset = typeof value === "string" && ["7d", "month-to-date", "1m", "6m", "year-to-date", "1y", "all", "custom"].includes(value) ? value as InvestmentPerformanceIntervalPreset : "all";
  function validDay(value: unknown): value is string {
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value && value <= currentDay;
  }
  const customRange = preset === "custom" && validDay(query?.from) && validDay(query?.to) && query.from <= query.to ? {startDay: query.from, endDay: query.to} : null;
  const effectivePreset = preset === "custom" && !customRange ? "all" : preset;
  const range = trendRangeBounds(effectivePreset, currentDay, undefined, customRange);
  const overview = query?.view !== "manage";
  const [detail, fullRefreshState] = await Promise.all([
    services.assetSourceDetails.readSourceDetail({
      sourceId: id, includeHistory: overview, from: range?.startDay, to: range?.endDay,
    }),
    readAssetRefreshState(services),
  ]);
  const { sources, manualRecords, history } = detail;
  const storedSource = sources.find((source) => source.id === id);
  if (!storedSource) notFound();

  const { credentialReference: _credentialReference, ...source } = storedSource;
  const manual = source.kind === "manual";
  const books = await services.investmentBooks.readInvestmentBooks();
  const trendHistory = overview && manual
    ? manualSourceBookAssetHistory({ state: books, source, currentDay }) : null;
  const firstDay = [trendHistory?.firstDay, detail.firstDay, detail.funding[0]?.day]
    .filter(day => day !== undefined).sort()[0];
  const longbridge = overview && source.kind === "longbridge";
  const [profitColorScheme, directory] = await Promise.all([
    readProfitColorScheme(),
    longbridge ? readSourceDirectoryHistory(services, sources, currentDay, books.members) : null,
  ]);
  function priorForSource(prior: NonNullable<typeof directory>["prior"]["USD"]) {
    return prior && { day: prior.day, amount: prior.sources.find(([key]) => key === id)?.[1] ?? null };
  }

  return (
    <WorkbenchPage
      currentDay={currentDay}
      portfolioToolbar={overview}
      className={longbridge ? "page-workbench-destination page-broker-account" : "page-workbench-destination page-asset-source-detail"}
      refreshRegistration={assetRefreshRegistration(fullRefreshState, sources)}
    >
      <AssetSourceDetail
        key={source.id}
        view={overview ? "overview" : "manage"}
        directory={directory && {
          recorded: directory.coverage[id],
          prior: {
            USD: priorForSource(directory.prior.USD),
            HKD: priorForSource(directory.prior.HKD),
            CNY: priorForSource(directory.prior.CNY),
          },
        }}
        initialUpdate={query?.action === "update"}
        checkRecordDay={validDay(query?.checkDay) ? query.checkDay : undefined}
        defaultCurrency={defaultManualAssetRecordCurrency(manualRecords)}
        member={books.members.findLast(member => member.sourceId === id)}
        initialPreset={effectivePreset}
        initialCustomRange={customRange}
        firstDay={firstDay}
        currentDay={currentDay}
        history={history}
        funding={detail.funding}
        profitColorScheme={profitColorScheme}
        reportingExchangeRates={overview ? longbridgeReferenceRates(sources) : []}
        source={manual ? { ...source, manualRecords, trendHistory } : source}
      />
    </WorkbenchPage>
  );
}
