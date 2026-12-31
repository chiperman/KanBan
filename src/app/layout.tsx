import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense, type ReactNode } from "react";

import "@ui-sdk/core/web.css";
import "./globals.css";
import "./design-tokens.css";
import "./command-menu.css";
import "./product-layout.css";
import "./vibe-components.css";
import { HoldingsHistoryProvider } from "@/ui/holdings/navigation";
import { ThemeProvider } from "@/ui/theme-switcher";
import { THEME_BOOTSTRAP_SCRIPT } from "@/ui/theme-bootstrap";
import { LongbridgeRealtimeProvider } from "@/ui/longbridge-realtime-provider";
import { TrendEntranceProvider } from "@/ui/trend-entrance";
import { AssetRefreshProvider } from "@/ui/asset-refresh-provider";
import { DisplayFontPreload } from "@/ui/display-font-preload";
import {
  WorkbenchDisplayPreferencesProvider,
} from "@/ui/workbench-display-preferences";

export const metadata: Metadata = {
  title: "个人资产看板",
  description: "只读连接投资账户，在本机记录余额与资金进出，查看持仓、资产变化和投资收益。",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const preferences = await cookies();
  const currencyCookie = `pad-reporting-currency-${process.env.PORT || "3000"}`;
  const storedCurrency = preferences.get(currencyCookie)?.value;
  const storedSensitiveInfoPreference = preferences.get("pad-sensitive-info")?.value;
  const initialSensitiveInfoPreference =
    storedSensitiveInfoPreference === "shown" ||
    storedSensitiveInfoPreference === "hidden"
      ? storedSensitiveInfoPreference
      : null;

  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }}
          id="theme-bootstrap"
        />
      </head>
      {/* 在文档层等待入口脚本，避免 React 在模块下载期间反复尝试接管。
          边界包含 body，首屏和普通链接在脚本执行前仍可见。 */}
      <Suspense fallback={null}>
        <body>
          <DisplayFontPreload />
          <WorkbenchDisplayPreferencesProvider
            currencyCookie={currencyCookie}
            initialCurrency={storedCurrency === "CNY" || storedCurrency === "HKD" || storedCurrency === "USD" ? storedCurrency : null}
            initialSensitiveInfoPreference={initialSensitiveInfoPreference}
          >
            <AssetRefreshProvider>
              <ThemeProvider>
                <LongbridgeRealtimeProvider>
                  <TrendEntranceProvider>
                    <HoldingsHistoryProvider>{children}</HoldingsHistoryProvider>
                  </TrendEntranceProvider>
                </LongbridgeRealtimeProvider>
              </ThemeProvider>
            </AssetRefreshProvider>
          </WorkbenchDisplayPreferencesProvider>
        </body>
      </Suspense>
    </html>
  );
}
