import type { Metadata } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";

import "@ui-sdk/core/web.css";
import "./globals.css";
import "./design-tokens.css";
import "./command-menu.css";
import "./product-layout.css";
import "./vibe-components.css";
import { HoldingsHistoryProvider } from "@/ui/holdings/navigation";
import { ThemeInitializer } from "@/ui/theme-switcher";
import { THEME_BOOTSTRAP_SCRIPT } from "@/ui/theme-bootstrap";
import { AssetRefreshProvider } from "@/ui/asset-refresh-provider";
import { DisplayFontPreload } from "@/ui/display-font-preload";
import {
  WorkbenchDisplayPreferencesProvider,
} from "@/ui/workbench-display-preferences";

export const metadata: Metadata = {
  title: "个人资产看板",
  description: "单所有者只读个人资产看板",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const storedSensitiveInfoPreference =
    (await cookies()).get("pad-sensitive-info")?.value;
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
      <body>
        <DisplayFontPreload />
        <WorkbenchDisplayPreferencesProvider
          initialSensitiveInfoPreference={initialSensitiveInfoPreference}
        >
          <AssetRefreshProvider>
            <ThemeInitializer />
            <HoldingsHistoryProvider>{children}</HoldingsHistoryProvider>
          </AssetRefreshProvider>
        </WorkbenchDisplayPreferencesProvider>
      </body>
    </html>
  );
}
