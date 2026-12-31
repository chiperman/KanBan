import { CURRENCY_OPTIONS } from "@/ui/reporting-currency-options";
import { VibeLink } from "@/ui/vibe/vibe-button";
import { VibeSelect } from "@/ui/vibe/vibe-field";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";

export function ReportingCurrencySelect({ investment = false }: { investment?: boolean }) {
  const { currency, setCurrency } = useWorkbenchDisplayPreferences();
  return (
    <VibeSelect
      fieldId="portfolio-reporting-currency"
      description={investment ? "按估值日汇率展示，收益率按原币计算" : undefined}
      label="计价货币" hideLabel
      onValueChange={setCurrency}
      options={CURRENCY_OPTIONS}
      value={currency}
      variant="compact"
    />
  );
}

export function AddSourceLink({ fromDirectory = false }: { fromDirectory?: boolean }) {
  return <VibeLink href={fromDirectory ? "/asset-sources/new?from=sources" : "/asset-sources/new"} variant="primary">
    <VibeIcon name="plus" still />添加账户
  </VibeLink>;
}

export function AssetsHeader() {
  return (
    <header className="source-directory__heading">
      <VibeLink href="/assets" variant="text" size="compact" aria-label="返回资产">
        <VibeIcon name="arrow-left" />资产
      </VibeLink>
      <span aria-hidden="true">/</span>
      <h1 id="assets-holdings-title">来源管理</h1>
      <AddSourceLink fromDirectory />
    </header>
  );
}
