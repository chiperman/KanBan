import { redirect } from "next/navigation";
import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { readAssetRefreshState } from "@/server/refresh/asset-refresh-state";
import { assetRefreshRegistration, workbenchSource } from "@/server/workbench-pages";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { parseManualAssetRecordDay } from "@/domain/manual-asset-records";
import { InvestmentBooksWorkspace } from "@/ui/investment-books-workspace";
import { scopeAssetObservations } from "@/domain/total-asset-trend";
import { automaticBookValues, findBookVoidCheck, INVESTMENT_BOOKS, linkedFundingRecordIds } from "@/domain/investment-books";
import { WorkbenchPage } from "@/ui/workbench-page";

export const dynamic = "force-dynamic";

export default async function PerformancePage({
  searchParams,
}: {
  searchParams: PageSearchParams;
}) {
  await redirectLoopbackIpToLocalhost("/performance", searchParams);
  const services = getServices();
  if ((await services.auth.currentSession()) === null) redirect("/");
  const currentDay = shanghaiDay(services.clock.now());
  const query = await searchParams;
  const book = INVESTMENT_BOOKS.find(book => book.id === query?.book) ?? INVESTMENT_BOOKS[0];
  const [
    sources,
    trendObservations,
    fullRefreshState,
    books,
    manualRecords,
  ] = await Promise.all([
    services.assetSources.list(),
    book.automatic ? services.dailyAssetSnapshots.listTrendObservations() : [],
    readAssetRefreshState(services),
    services.investmentBooks.readInvestmentBooks(),
    services.manualAssetRecords.list(),
  ]);
  const { members, historyThroughDay, unassignedLegacyIds } = books;
  const records = books.records.filter(row => row.bookId === book.id ||
    (!row.voidedAt && (row.kind === "opening" || (unassignedLegacyIds.length > 0 && row.kind !== "valuation"))));
  const unassigned = new Set(unassignedLegacyIds);
  const linked = unassigned.size ? linkedFundingRecordIds(books) : null;
  const unassignedCashflows = unassigned.size
    ? (await services.investmentCashflows.list()).filter(flow => unassigned.has(flow.id))
    : [];
  const automaticValues = automaticBookValues(book.id, members,
    scopeAssetObservations({ observations: trendObservations, sources, members, manualRecords }), currentDay, records);
  let initialRecordDay: string | undefined;
  try {
    const day = parseManualAssetRecordDay(query?.recordDay);
    if (day <= currentDay) initialRecordDay = day;
  } catch { /* 无效核对日期沿用全部历史，不据此判断记录缺失。 */ }

  return (
    <WorkbenchPage
      currentDay={currentDay}
      refreshEnabled
      refreshRegistration={assetRefreshRegistration(fullRefreshState, sources)}
    >
      <InvestmentBooksWorkspace
          state={{ members, records, historyThroughDay, unassignedLegacyIds }}
          key={book.id}
          bookId={book.id}
          voidCheck={await findBookVoidCheck(records, book.id, query?.voidCheck)}
          initialRecordDay={initialRecordDay}
          checkSourceId={typeof query?.recordSource === "string" ? query.recordSource : undefined}
          view={query?.view === "records" || query?.view === "manage" ? "records" : "performance"}
          sources={sources.map(workbenchSource)}
          automaticValues={automaticValues}
          manualRecords={book.automatic ? manualRecords.filter(row => row.sourceId === query?.recordSource) : manualRecords}
          unassignedCashflows={unassignedCashflows}
          linkedRecordIds={linked ? records.filter(row => !row.voidedAt && linked.has(row.id)).map(row => row.id) : []}
          currentDay={currentDay}
        />
    </WorkbenchPage>
  );
}
