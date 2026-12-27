import "./product-layout/locked-home.css"
import Image from "next/image"
import { projectTotalAssetTrendObservations, scopeAssetObservations } from "@/domain/total-asset-trend"
import { snapshotHistory } from "@/ui/daily-overview/snapshots"
import { prepareOverviewTrend } from "@/ui/daily-overview/model"

import { createDemoDashboardData } from "@/domain/demo-dashboard"
import {
  redirectLoopbackIpToLocalhost,
  type PageSearchParams,
} from "@/server/auth/canonical-origin"
import { getServices } from "@/server/composition"
import { readPortfolio } from "@/server/portfolio"
import { AssetRefreshReset } from "@/ui/asset-refresh-provider"
import { DailyOverviewWorkspace } from "@/ui/daily-overview-workspace"
import { OwnerLogin } from "@/ui/owner-login"
import { PortfolioWorkspace } from "@/ui/portfolio-workspace"
import { LocalClock } from "@/ui/local-clock"
import { DEFAULT_PROFIT_COLOR_SCHEME } from "@/ui/profit-color-scheme"
import { ThemeSwitcher } from "@/ui/theme-switcher"
import {
  WorkbenchDisplayPreferencesProvider,
} from "@/ui/workbench-display-preferences"
import { VibeLink } from "@/ui/vibe/vibe-button"

export const dynamic = "force-dynamic"

export default async function AssetDashboardPage({
  searchParams,
}: {
  searchParams: PageSearchParams
}) {
  await redirectLoopbackIpToLocalhost("/", searchParams)
  const demoMode = (await searchParams).mode === "demo"

  if (demoMode) {
    const now = new Date()
    const demo = createDemoDashboardData(now)
    const scoped = scopeAssetObservations({
      observations: demo.dailyAssetTrendObservations, sources: demo.assetSources, manualRecords: demo.manualRecords,
    })

    const observations = projectTotalAssetTrendObservations(scoped)
    return (
      <div className="page page-dashboard page-demo" data-testid="demo-mode-dashboard">
        <AssetRefreshReset />
        <a className="skip-link" href="#main-content">
          跳到主要内容
        </a>
        <header className="page-header">
          <div className="header-title">
            <p className="header-label">
              <span className="header-wordmark" lang="en">
                资产看板
              </span>
            </p>
            <span data-testid="view-mode" hidden>
              演示模式，虚构数据，无需登录
            </span>
          </div>
          <div className="header-side">
            <div className="page-header__context">
              <span className="header-system demo-mode-indicator">
                演示数据
              </span>
              <LocalClock initialTime={now.toISOString()} />
            </div>
            <div className="page-header__actions" aria-label="页面操作">
              <VibeLink href="/settings?view=plugins&mode=demo" variant="outline">
                插件市场
              </VibeLink>
              <VibeLink
                aria-label="退出演示模式"
                className="header-demo-link"
                href="/"
                variant="outline"
              >
                退出演示
              </VibeLink>
              <ThemeSwitcher persist={false} showLabel />
            </div>
          </div>
        </header>
        <main id="main-content">
          <WorkbenchDisplayPreferencesProvider persist={false}>
            <DailyOverviewWorkspace
              currentDay={demo.currentDay}
              currentObservedAt={now.toISOString()}
              demoMode
              snapshots={snapshotHistory(observations)}
              profitColorScheme={DEFAULT_PROFIT_COLOR_SCHEME}
              sources={demo.assetSources}
              history={prepareOverviewTrend(observations, demo.currentDay)}
            />
          </WorkbenchDisplayPreferencesProvider>
        </main>
      </div>
    )
  }

  const services = getServices()
  if (await services.auth.currentSession() === null) {
    const [owner, recovery] = await Promise.all([
      services.ownerCredentials.get(),
      services.ownerRecoveryCredentials.get(),
    ])
    return (
      <div className="page page-locked">
        <AssetRefreshReset />
        <a className="skip-link" href="#main-content">
          跳到主要内容
        </a>
        <header className="page-header locked-header">
          <Image alt="KanBan" className="locked-logo" height={40} preload src="/icon.svg" width={40} />
          <ThemeSwitcher />
        </header>
        <main id="main-content" className="login-main">
          <OwnerLogin ownerProvisioned={owner !== null} recoveryConfigured={recovery !== null} />
        </main>
        <footer className="locked-footer">
          <LocalClock initialTime={new Date().toISOString()} />
        </footer>
      </div>
    )
  }

  return <PortfolioWorkspace data={await readPortfolio(services, "overview", await searchParams)} />
}
