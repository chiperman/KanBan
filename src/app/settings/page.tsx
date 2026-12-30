import { portfolioReturn } from "@/ui/portfolio-navigation";
import { createDemoOfficialIntegrationsData } from "@/domain/demo-official-integrations";
import { AssetRefreshReset } from "@/ui/asset-refresh-provider";
import { ThemeSwitcher } from "@/ui/theme-switcher";
import { PluginMarketplace } from "@/ui/plugin-marketplace";
import { localTzzbEntry } from "../asset-sources/tzzb/access";
import "../product-layout/plugin-marketplace.css";
import "./settings.css";
import { BackgroundCollectionSettings, CollectionSources } from "@/ui/background-collection-settings";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { AutomaticDailySettlementSettings } from "@/ui/automatic-daily-settlement-settings";
import { redirect } from "next/navigation";

import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin";
import { getServices } from "@/server/composition";
import { readSettingsAssets } from "@/server/settings-data";
import { assetRefreshRegistration, readSavedProfitColorScheme } from "@/server/workbench-pages";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { projectTotalAssetTrendObservations, scopeAssetObservations } from "@/domain/total-asset-trend";
import { DataChecksSettings } from "@/ui/data-checks-settings";
import { BusinessDataBackupSettings } from "@/ui/business-data-backup-settings";
import { OwnerPasskeySettings } from "@/ui/owner-passkey-settings";
import { DisplayPreferences } from "@/ui/display-preferences";
import { ExternalServiceSettings } from "@/ui/external-service-settings";
import { SettingsNavigation } from "@/ui/settings-navigation";
import { SettingsDisclosure } from "@/ui/settings-disclosure";
import { settingsView } from "@/ui/workbench-navigation";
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
  const view = settingsView(query?.view);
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
              <ThemeSwitcher persist={false} />
            </>}
          />
          <PluginMarketplace initialStatus={demo.status} demoMode />
        </main>
      </div>
    );
  }
  const from = portfolioReturn(query.from, "/");
  const services = getServices();
  if ((await services.auth.currentSession()) === null) redirect("/");
  const plugins = view === "plugins" ? services.pluginManagement?.status() : undefined;
  const tzzbEntry = plugins && query.mode === undefined ? await localTzzbEntry(plugins) : undefined;
  const [ownerCredential, recoveryCredential, initialProfitColorScheme] = await Promise.all([
    view === "security" ? services.ownerCredentials.get() : null,
    view === "security" ? services.ownerRecoveryCredentials.get() : null,
    view === "preferences" ? readSavedProfitColorScheme() : null,
  ]);
  const ownerPasskeyConfigured = ownerCredential !== null;
  const ownerPasskeyBoundAt = ownerCredential?.createdAt ?? null;
  const recoveryConfigured = recoveryCredential !== null;
  const now = services.clock.now();
  const [execution, scheduler, assets, externalServiceStatus] = await Promise.all([
    view === "data" ? services.formalSettlementExecutions.latest() : null,
    view === "data" ? services.formalSettlementScheduler.read() : null,
    view === "data" ? readSettingsAssets(services, now) : null,
    view === "plugins" ? services.externalServices.status().catch(() => null) : null,
  ]);

  const { storedSources = [], observations = [], fullRefreshState, collection = null } = assets ?? {};
  const [books, manualRecords, imported] = await Promise.all([
    observations.length ? services.investmentBooks.readStoredInvestmentBooks() : undefined,
    observations.length && storedSources.some(source => source.kind === "manual") ? services.manualAssetRecords.list() : [],
    observations.length
      ? services.dailyAssetSnapshots.listImportedSourceHistoryObservations() : [],
  ]);
  const currentDay = shanghaiDay(now);
  return (
    <WorkbenchPage
      currentDay={view === "data" ? currentDay : undefined}
      className="page-settings"
      mainClassName={`settings-main settings-main--${view}`}
      refreshEnabled={view === "data"}
      refreshRegistration={assetRefreshRegistration(fullRefreshState, storedSources)}
    >
      <header className="settings-heading">
        <h1>设置</h1>
        <VibeLink variant="text" shape="square" aria-label="关闭设置" href={from}><VibeIcon name="close" /></VibeLink>
      </header>
      <SettingsNavigation view={view} from={from} />
      {view === "preferences" && <DisplayPreferences initialScheme={initialProfitColorScheme} />}
      {view === "security" && (
        <section
          className="settings-section security-settings"
          aria-labelledby="owner-security-title"
        >
          <h2 id="owner-security-title">登录保护</h2>
          <OwnerPasskeySettings
            boundAt={ownerPasskeyBoundAt}
            configured={ownerPasskeyConfigured}
            recoveryConfigured={recoveryConfigured}
          />
        </section>
      )}
      {view === "plugins" && <>
        {!externalServiceStatus && (
          <p id="external-services" role="alert">无法读取行情与链上服务配置，请刷新页面重试。</p>
        )}
        {plugins ? (
          <PluginMarketplace
            initialStatus={plugins}
            tzzbEntry={tzzbEntry}
            externalServiceStatus={externalServiceStatus}
          />
        ) : <>
          <p>当前运行环境不支持插件管理。</p>
          {externalServiceStatus && <ExternalServiceSettings initialStatus={externalServiceStatus} />}
        </>}
      </>}
      {view === "data" && <div className="data-maintenance-panel">
        <section className="data-maintenance-section" aria-labelledby="collection-settlement-title">
          <h2 id="collection-settlement-title">自动采集与日结</h2>
          <div className="data-maintenance-section__content">
            <BackgroundCollectionSettings status={collection} />
            {scheduler ? <AutomaticDailySettlementSettings execution={execution} scheduler={scheduler} backgroundActive={collection?.health === "running"} /> : null}
          </div>
        </section>
        <section className="data-maintenance-section" aria-labelledby="data-checks-title">
          <h2 id="data-checks-title">数据检查</h2>
          <DataChecksSettings
            currentDay={currentDay}
            members={books?.members ?? []}
            history={projectTotalAssetTrendObservations(scopeAssetObservations({
              observations, sources: storedSources, currentDay, members: books?.members, manualRecords,
            }), imported)}
            sources={storedSources.map(({ credentialReference: _credential, ...source }) => source)}
          >
            {collection && <CollectionSources status={collection} />}
          </DataChecksSettings>
        </section>
        <section className="data-maintenance-section" aria-labelledby="data-maintenance-title">
          <h2 id="data-maintenance-title">数据维护</h2>
          <div className="data-maintenance-section__content">
            {services.cryptoHistory && (
              <SettingsDisclosure id="crypto-history-title" title="历史导入与核对">
                <VibeLink href="/settings/crypto-history" variant="outline" prefetch={false}>导入与核对虚拟货币历史</VibeLink>
              </SettingsDisclosure>
            )}
            <SettingsDisclosure id="business-data-backup-title" title="备份与恢复">
              <BusinessDataBackupSettings />
            </SettingsDisclosure>
          </div>
        </section>
      </div>}
    </WorkbenchPage>
  );
}
