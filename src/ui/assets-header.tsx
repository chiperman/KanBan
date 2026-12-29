import { createContext, useContext } from "react";
import { LongbridgeRealtimeStatus } from "@/ui/longbridge-realtime-notice";
import { useRealtimeStatus, type LongbridgeRealtimeState } from "@/ui/use-longbridge-realtime";
import { CURRENCY_OPTIONS } from "@/ui/reporting-currency-options";
import { VibeLink } from "@/ui/vibe/vibe-button";
import { VibeSelect } from "@/ui/vibe/vibe-field";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";

export const HeaderCurrency = createContext(false);

export function PortfolioActions({ header, investment }: {
  header?: boolean;
  investment?: boolean;
}) {
  const realtime = useRealtimeStatus();
  const { currency, setCurrency } = useWorkbenchDisplayPreferences();
  return (
    <VibeSelect
      fieldId="portfolio-reporting-currency"
      status={header && realtime ? <LongbridgeRealtimeStatus state={realtime} /> : undefined}
      description={investment ? "按估值日汇率展示，收益率按原币计算" : undefined}
      label="计价货币" hideLabel
      onValueChange={setCurrency}
      options={CURRENCY_OPTIONS}
      value={currency}
      variant="compact"
    />
  );
}

export function AddSourceLink() {
  return <VibeLink href="/asset-sources/new" variant="primary">
    <VibeIcon name="plus" still />添加账户
  </VibeLink>;
}

export function PortfolioToolbar({ investment }: { investment?: boolean }) {
  const inHeader = useContext(HeaderCurrency);
  if (inHeader) return null;
  return <div className="slim-toolbar">
    <div className="workbench-page-header__actions" aria-label="页面操作"><PortfolioActions investment={investment} /></div>
  </div>;
}

export function AssetsHeader({ realtimeActive, realtimeState }: {
  realtimeActive: boolean;
  realtimeState: LongbridgeRealtimeState;
}) {
  const inHeader = useContext(HeaderCurrency);
  return <>
    <header className="source-directory__heading">
      <VibeLink href="/assets" variant="text" size="compact" aria-label="返回资产">
        <VibeIcon name="arrow-left" />资产
      </VibeLink>
      <span aria-hidden="true">/</span>
      <h1 id="assets-holdings-title">账户管理</h1>
      <AddSourceLink />
    </header>
    {!inHeader && <div className="source-directory__utilities">
      {realtimeActive && <LongbridgeRealtimeStatus state={realtimeState} />}
      <div className="workbench-page-header__actions" aria-label="页面操作"><PortfolioActions /></div>
    </div>}
  </>;
}
