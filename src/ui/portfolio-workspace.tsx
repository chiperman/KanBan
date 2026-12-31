"use client";

import { usePathname } from "next/navigation";
import { type ComponentType, useMemo } from "react";
import { hasPortfolioSnapshot } from "@/domain/asset-sources";
import type { PortfolioData } from "@/server/portfolio";
import { prepareBookBalances } from "@/domain/investment-book-balances";
import { useTzzbConnection } from "./tzzb-connection";
import { LocalFundingReview } from "./investment-books/local-funding-review";
import { withLocalBooks } from "./investment-books/local-books";
import { prepareBookIndexes } from "./investment-books/portfolio-indexes";
import type { TrendWorkspaceProps } from "./portfolio-trends";
import { PortfolioDetails } from "./portfolio-details";
import { PortfolioNavigation } from "./portfolio-navigation-context";
import { InitialPortfolioNavigation } from "./initial-portfolio-navigation";
import { Assets, Trends as LazyTrends } from "./portfolio-views";
import { PortfolioRealtimeContext } from "./longbridge-realtime-notice";
import { SessionGuard } from "./session-guard";
import { LiveUpdateBatch } from "./live-update-motion";
import { useLongbridgeRealtime } from "./use-longbridge-realtime";
import { usePortfolioData } from "./use-portfolio-data";
import { VibeButton } from "./vibe/vibe-button";
import { WorkbenchFrame } from "./workbench-page";

function pending(label: string, retry?: () => void) {
  return retry ? (
    <div role="alert" className="slim-empty">
      未能读取{label}数据，其他页面仍可使用。
      <VibeButton variant="outline" type="button" onClick={retry}>重试</VibeButton>
    </div>
  ) : <p role="status" className="slim-empty">正在读取{label}…</p>;
}

type EntryProps = { data: PortfolioData; Trends?: ComponentType<TrendWorkspaceProps> };

export function PortfolioWorkspace(props: EntryProps) {
  return <SessionGuard><PortfolioSession {...props} /></SessionGuard>;
}

function PortfolioSession({ data: initial, Trends }: EntryProps) {
  const pathname = usePathname();
  const { data, error, reload } = usePortfolioData(initial);
  const { currentDay, overview, performance } = data;
  const hasView = pathname === "/assets" || (pathname === "/" ? !!overview : !!performance);
  return (
    <PortfolioNavigation.Provider value>
      <InitialPortfolioNavigation />
      <WorkbenchFrame
        className={pathname === "/" ? "page-dashboard" : undefined}
        currentDay={currentDay}
        refreshEnabled
        refreshRegistration={data.registration}
      >
        {error === "refresh" && hasView && <div role="alert" className="slim-row">
          未能读取最新数据，页面可能仍显示上次的记录。
          <VibeButton variant="outline" type="button" onClick={reload}>重试</VibeButton>
        </div>}
        <PortfolioContent data={data} initial={initial} pathname={pathname} Trends={Trends}
          retry={error ? reload : undefined} />
      </WorkbenchFrame>
    </PortfolioNavigation.Provider>
  );
}

// 只向顶栏传递连接状态，逐笔报价留在内容区。
function PortfolioContent({ initial, data, pathname, retry, Trends = LazyTrends }: EntryProps & {
  initial: PortfolioData;
  pathname: string;
  retry?: () => void;
}) {
  const { sources, currentDay, profitColorScheme, manualRecords, members, bookHistory, overview } = data;
  const local = useTzzbConnection(undefined, pathname === "/performance");
  const status = local.state.phase === "connected" ? local.state.status : null;
  const performance = useMemo(() => withLocalBooks(data, status), [data, status]);
  const currentSources = useMemo(() => sources.filter(hasPortfolioSnapshot), [sources]);
  const realtime = useLongbridgeRealtime(currentSources);
  const common = { currentDay, profitColorScheme };
  const { liveSources } = realtime;
  const { ledgers, state } = performance ?? {};
  const readIndexes = useMemo(
    () => ledgers && state && prepareBookIndexes({ ledgers, state }, { currentDay, sources, manualRecords }),
    [ledgers, state, currentDay, sources, manualRecords],
  );

  const history = overview?.snapshots;
  const snapshots = performance?.snapshots;
  const balances = useMemo(() => snapshots && prepareBookBalances(snapshots, sources, manualRecords),
    [snapshots, sources, manualRecords]);
  const details = useMemo(() => ({
    history, balances,
    historyStatus: history?.since && pending("更早的快照", retry),
    balanceStatus: !balances && pending("余额构成", retry),
  }), [history, balances, retry]);

  function view() {
    if (pathname === "/assets") {
      return <Assets {...common} sources={sources} liveSources={liveSources} manualRecords={manualRecords} members={members} bookHistory={bookHistory} />;
    }
    if (pathname === "/performance" && performance && readIndexes) {
      const { snapshots: _calendar, ...analysis } = performance;
      return <>
        {status && <LocalFundingReview status={status} state={performance.state} reload={() => void local.perform("status")} />}
        <Trends view="performance" {...common} {...analysis} sources={sources} currentSources={currentSources}
        manualRecords={manualRecords} {...readIndexes(realtime.liveSources)} />
      </>;
    }
    if (pathname === "/" && overview) {
      // 同一版本继续使用首屏窗口。完整历史由选择了早期日期的视图单独订阅。
      const recent = data.revision === initial.revision ? initial.overview?.snapshots : undefined;
      return <Trends view="overview" {...common} {...overview} snapshots={recent ?? overview.snapshots} sources={liveSources} />;
    }
    return pending(pathname === "/" ? "总览" : "收益", retry);
  }

  return (
    <PortfolioRealtimeContext value={realtime}>
      <LiveUpdateBatch value={realtime.quotes.size ? realtime.quotes : null}>
        <PortfolioDetails value={details}>{view()}</PortfolioDetails>
      </LiveUpdateBatch>
    </PortfolioRealtimeContext>
  );
}
