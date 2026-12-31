import type { WorkbenchSource } from "@/domain/asset-sources";
import type { BuiltinAssetSourceKind } from "@/domain/asset-source-kinds";
import { sourceInvestmentBookId, type InvestmentBookId } from "@/domain/source-investment-book";
import { VibeIcon, type VibeIconName } from "./vibe/vibe-icon";

type Source = Pick<WorkbenchSource, "kind" | "manualAssetClass" | "investmentBookId">;
type SymbolStyle = { tone: string } & ({ icon: VibeIconName } | { logo: string });

const platforms = {
  longbridge: { logo: "longbridge", tone: "broker" },
  binance: { logo: "binance", tone: "binance" },
  okx: { logo: "okx", tone: "okx" },
  bitget: { logo: "bitget", tone: "bitget" },
  bit: { logo: "bit", tone: "bit" },
  "evm-watch-ethereum": { logo: "ethereum", tone: "ethereum" },
  "evm-watch-bsc": { logo: "bnbchain", tone: "bsc" },
} satisfies Record<Exclude<BuiltinAssetSourceKind, "manual">, SymbolStyle>;

export const bookTones: Record<InvestmentBookId, string> = {
  "us-stocks": platforms.longbridge.tone,
  "a-shares": "securities",
  crypto: platforms.binance.tone,
};

export function sourceSymbol({ kind, manualAssetClass, investmentBookId }: Source): SymbolStyle {
  if (kind === "plugin:tzzb") return { logo: "tonghuashun", tone: "plugin" };
  if (kind === "manual") {
    const bookId = sourceInvestmentBookId({ kind, manualAssetClass, investmentBookId });
    if (bookId === "us-stocks" || bookId === "a-shares") return { icon: "performance", tone: bookTones[bookId] };
    if (bookId === "crypto") return { icon: "holdings", tone: "wallet" };
    return { icon: manualAssetClass === "cash" ? "card" : "holdings", tone: "manual" };
  }
  return Object.hasOwn(platforms, kind)
    ? platforms[kind as keyof typeof platforms]
    : { icon: "plugin", tone: "plugin" };
}

export function SourceSymbol({ source }: { source: Source }) {
  const symbol = sourceSymbol(source);
  return <span className="portfolio-symbol" aria-hidden="true">
    {"logo" in symbol
      ? <span className="source-brand" data-brand={symbol.logo} />
      : <VibeIcon name={symbol.icon} still />}
  </span>;
}
