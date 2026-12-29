import { createDemoOfficialIntegrationsData } from "@/domain/demo-official-integrations";
import { AssetRefreshReset } from "@/ui/asset-refresh-provider";
import { ThemeSwitcher } from "@/ui/theme-switcher";
import { PluginMarketplace } from "@/ui/plugin-marketplace";
import "../product-layout/plugin-marketplace.css";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { redirect } from "next/navigation";

import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { readAssetRefreshState } from "@/server/refresh/asset-refresh-state";
import { assetRefreshRegistration, readSavedProfitColorScheme } from "@/server/workbench-pages";
import { connectedAccountCounts, hasSourceCredential } from "@/domain/asset-sources";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { projectTotalAssetTrendObservations, scopeAssetObservations } from "@/domain/total-asset-trend";
import { DataChecksSettings } from "@/ui/data-checks-settings";
import { BusinessDataBackupSettings } from "@/ui/business-data-backup-settings";
import { OwnerPasskeySettings } from "@/ui/owner-passkey-settings";
import { DisplayPreferences } from "@/ui/display-preferences";
import { SETTINGS_SECTIONS } from "@/ui/workbench-navigation";
import { WorkbenchPage } from "@/ui/workbench-page";
import { WorkbenchPageHeader } from "@/ui/workbench-page-header";
import { VibeLink } from "@/ui/vibe/vibe-button";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: PageSearchParams;
}) {
  await redirectLoopbackIpToLocalhost("/settings", searchParams);

  const query = await searchParams;
  const view = query?.view === "plugins" ? "plugins" : query?.view === "security" ? "security" : query?.view === "data" ? "data" : "preferences";
  if (view === "plugins" && query.mode === "demo") {
    const demo = createDemoOfficialIntegrationsData();
    return (
      <div className="page page-settings page-demo">
        <AssetRefreshReset />
        <a className="skip-link" href="#main-content">跳到主要内容</a>
        <main className="settings-main settings-main--plugins" id="main-content">
          <WorkbenchPageHeader
            title="插件市场"
            actions={<>
              <VibeLink href="/?mode=demo" variant="outline">返回总览</VibeLink>
              <VibeLink href="/" variant="outline">退出演示</VibeLink>
              <ThemeSwitcher />
            </>}
          />
          <PluginMarketplace initialStatus={demo.status} demoMode />
        </main>
      </div>
    );
  }
  const services = getServices();
  if ((await services.auth.currentSession()) === null) redirect("/");
  const [ownerCredential, recoveryCredential, initialProfitColorScheme] = await Promise.all([
    view === "security" ? services.ownerCredentials.get() : null,
    view === "security" ? services.ownerRecoveryCredentials.get() : null,
    view === "preferences" ? readSavedProfitColorScheme() : null,
  ]);
  const ownerPasskeyConfigured = ownerCredential !== null;
  const ownerPasskeyBoundAt = ownerCredential?.createdAt ?? null;
  const recoveryConfigured = recoveryCredential !== null;
  const [execution, scheduler, collection, storedSources, observations, fullRefreshState] = await Promise.all([
    view === "data" ? services.formalSettlementExecutions.latest() : null,
    view === "data" ? services.formalSettlementScheduler.read() : null,
    view === "data" ? services.backgroundCollection?.read() ?? null : null,
    view === "data" ? services.assetSources.list() : [],
    view === "data" ? services.dailyAssetSnapshots.listTrendObservations() : [],
    view === "data" ? readAssetRefreshState(services) : undefined,
  ]);

  const [books, manualRecords, imported] = await Promise.all([
    observations.length ? services.investmentBooks.readStoredInvestmentBooks() : undefined,
    observations.length && storedSources.some(source => source.kind === "manual") ? services.manualAssetRecords.list() : [],
    observations.length && storedSources.some(source => source.kind === "longbridge")
      ? services.dailyAssetSnapshots.listImportedSourceHistoryObservations() : [],
  ]);
  const currentDay = shanghaiDay(services.clock.now());
  return (
    <WorkbenchPage
      currentDay={view === "data" ? currentDay : undefined}
      className="page-settings"
      mainClassName={`settings-main settings-main--${view}`}
      refreshEnabled={view === "data"}
      refreshRegistration={assetRefreshRegistration(fullRefreshState, storedSources)}
    >
      <h1 className="settings-heading">设置</h1>
      <nav className="settings-sections" aria-label="设置分类">
        {[{ href: "/settings", label: "偏好" }, ...SETTINGS_SECTIONS].map(({ href, label }, index) => {
          const active = href === (view === "preferences" ? "/settings" : "/settings?view=" + view);
          return <VibeLink key={href} variant="tab" aria-current={active ? "page" : undefined}
            href={href}>
            <VibeIcon name={(["sliders", "security", "database", "plugin"] as const)[index]} />{label}
          </VibeLink>;
        })}
      </nav>
      {view === "preferences" ? (
        <DisplayPreferences initialScheme={initialProfitColorScheme} />
      ) : view === "security" ? (
        <OwnerPasskeySettings
          boundAt={ownerPasskeyBoundAt}
          configured={ownerPasskeyConfigured}
          recoveryConfigured={recoveryConfigured}
        />
      ) : view === "plugins" ? (
        services.pluginManagement
          ? <PluginMarketplace
              initialStatus={services.pluginManagement.status()}
              accountCounts={connectedAccountCounts(await services.assetSources.listConnections())}
            />
          : <p>当前运行环境不支持插件管理。</p>
      ) : <div className="data-maintenance-panel">
        <DataChecksSettings
          collection={collection}
          execution={execution}
          scheduler={scheduler}
          currentDay={currentDay}
          members={books?.members ?? []}
          history={projectTotalAssetTrendObservations(scopeAssetObservations({
            currentDay, observations, sources: storedSources, members: books?.members, manualRecords,
          }), imported)}
          sources={storedSources.map(({ credentialReference, ...source }) => ({
            ...source, credentialAvailable: hasSourceCredential({ credentialReference }),
          }))}
        />
        <BusinessDataBackupSettings />
      </div>}
    </WorkbenchPage>
  );
}
