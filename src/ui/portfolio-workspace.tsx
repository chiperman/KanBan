"use client";

import type { PortfolioData } from "@/server/portfolio";
import { AssetsHoldingsWorkspace as Assets } from "./assets-holdings-workspace";
import { PortfolioRealtimeContext } from "./longbridge-realtime-notice";
import { useLongbridgeRealtime } from "./use-longbridge-realtime";
import { WorkbenchPage } from "./workbench-page";

export function PortfolioWorkspace({ data }: { data: PortfolioData }) {
  const { sources, currentDay, profitColorScheme, manualRecords, members, bookHistory } = data;
  const realtime = useLongbridgeRealtime(sources, true, { immediateInitialQuotes: true });
  const common = { currentDay, profitColorScheme };
  const { liveSources } = realtime;

  return (
    <WorkbenchPage currentDay={currentDay} refreshEnabled refreshRegistration={data.registration}>
      <PortfolioRealtimeContext value={realtime}>
        <Assets {...common} sources={sources} liveSources={liveSources} manualRecords={manualRecords} members={members} bookHistory={bookHistory} />
      </PortfolioRealtimeContext>
    </WorkbenchPage>
  );
}
