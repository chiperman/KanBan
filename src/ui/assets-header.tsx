import { useContext } from "react";
import { createPortal } from "react-dom";
import { LongbridgeRealtimeStatus, PortfolioRealtimeContext } from "@/ui/longbridge-realtime-notice";
import type { LongbridgeRealtimeState } from "@/ui/use-longbridge-realtime";
import { CURRENCY_OPTIONS } from "@/ui/reporting-currency-options";
import { VibeLink } from "@/ui/vibe/vibe-button";
import { VibeSelect } from "@/ui/vibe/vibe-field";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";
import { WorkbenchActionSlot } from "@/ui/workbench-page-header";

export function PortfolioActions({ realtime, onCurrencyChange, investment }: {
  realtime?: LongbridgeRealtimeState;
  onCurrencyChange?: () => void;
  investment?: boolean;
}) {
  const { currency, setCurrency } = useWorkbenchDisplayPreferences();
  const feed = useContext(PortfolioRealtimeContext);
  const state = feed?.active ? feed.state : realtime;
  const slot = useContext(WorkbenchActionSlot);
  return <>
    <VibeSelect
      fieldId="portfolio-reporting-currency"
      status={slot && state ? <LongbridgeRealtimeStatus state={state} /> : undefined}
      description={investment ? "按估值日汇率展示，收益率按原币计算" : undefined}
      label="计价货币" hideLabel
      onValueChange={value => { onCurrencyChange?.(); setCurrency(value); }}
      options={CURRENCY_OPTIONS}
      value={currency}
      variant="compact"
    />
  </>;
}

export function AddSourceLink({ fromDirectory = false }: { fromDirectory?: boolean }) {
  return <VibeLink href={fromDirectory ? "/asset-sources/new?from=sources" : "/asset-sources/new"} variant="primary">
    <VibeIcon name="plus" still />添加账户
  </VibeLink>;
}

export function PortfolioToolbar(props: Parameters<typeof PortfolioActions>[0]) {
  const slot = useContext(WorkbenchActionSlot);
  const controls = <div className="workbench-page-header__actions" aria-label="页面操作"><PortfolioActions {...props} /></div>;
  return slot ? createPortal(controls, slot) : <div className="slim-toolbar">
    {props.realtime && <LongbridgeRealtimeStatus state={props.realtime} />}
    {controls}
  </div>;
}

export function AssetsHeader({ realtimeActive, realtimeState }: {
  realtimeActive: boolean;
  realtimeState: LongbridgeRealtimeState;
}) {
  const slot = useContext(WorkbenchActionSlot);
  const status = !slot && realtimeActive ? <LongbridgeRealtimeStatus state={realtimeState} /> : undefined;
  const controls = <PortfolioActions realtime={realtimeActive ? realtimeState : undefined} />;
  const utilities = <>
    {status}
    <div className="workbench-page-header__actions" aria-label="页面操作">{controls}</div>
  </>;
  return <>
    <header className="source-directory__heading">
      <VibeLink href="/assets" variant="text" size="compact" aria-label="返回资产">
        <VibeIcon name="arrow-left" />资产
      </VibeLink>
      <span aria-hidden="true">/</span>
      <h1 id="assets-holdings-title">来源管理</h1>
      <AddSourceLink fromDirectory />
    </header>
    {slot ? createPortal(utilities, slot) : <div className="source-directory__utilities">{utilities}</div>}
  </>;
}
