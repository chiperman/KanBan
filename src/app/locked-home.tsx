import "./product-layout/locked-home.css"
import Image from "next/image"
import { getServices } from "@/server/composition"
import { AssetRefreshReset } from "@/ui/asset-refresh-provider"
import { OwnerLogin } from "@/ui/owner-login"
import { LocalClock } from "@/ui/local-clock"
import { ThemeSwitcher } from "@/ui/theme-switcher"

// Login reloads the same URL, including a deep link into a local preview.
export async function LockedHome() {
  const services = getServices()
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
