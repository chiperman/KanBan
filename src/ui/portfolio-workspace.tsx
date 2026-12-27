"use client";

import type { PortfolioData } from "@/server/portfolio";
import { AssetsHoldingsWorkspace as Assets } from "./assets-holdings-workspace";
import { PortfolioRealtimeContext } from "./longbridge-realtime-notice";
import { useLongbridgeRealtime } from "./use-longbridge-realtime";
import { WorkbenchPage } from "./workbench-page";
import { useMemo } from "react";
import { prepareBookIndexes } from "./investment-books/portfolio-indexes";
import { InvestmentBooksWorkspace } from "./investment-books-workspace";
import { PortfolioDetails } from "./portfolio-details";
import { DailyOverviewWorkspace } from "./daily-overview-workspace";

export function PortfolioWorkspace({ data }: { data: PortfolioData }) {
  const { sources, currentDay, profitColorScheme, manualRecords, members, bookHistory, performance, overview } = data;
  const realtime = useLongbridgeRealtime(sources, true, { immediateInitialQuotes: !performance && !overview });
  const common = { currentDay, profitColorScheme };
  const { liveSources } = realtime;
  const { ledgers, state } = performance ?? {};
  const readIndexes = useMemo(
    () => ledgers && state && prepareBookIndexes({ ledgers, state }, { currentDay, sources, manualRecords }),
    [ledgers, state, currentDay, sources, manualRecords],
  );

  function view() {
    if (performance && readIndexes) {
      const { snapshots: _calendar, ...analysis } = performance;
      return <InvestmentBooksWorkspace {...common} {...analysis} sources={sources} liveSources={liveSources}
        manualRecords={manualRecords} allIndexes={readIndexes(liveSources)} />;
    }
    if (overview) return <DailyOverviewWorkspace {...common} {...overview} sources={liveSources} />;
    return <Assets {...common} sources={sources} liveSources={liveSources} manualRecords={manualRecords} members={members} bookHistory={bookHistory} />;
  }

  return (
    <WorkbenchPage currentDay={currentDay} refreshEnabled refreshRegistration={data.registration} className={overview ? "page-dashboard" : undefined}>
      <PortfolioRealtimeContext value={realtime}>
        <PortfolioDetails value={{ balances: performance?.snapshots }}>{view()}</PortfolioDetails>
      </PortfolioRealtimeContext>
    </WorkbenchPage>
  );
}
