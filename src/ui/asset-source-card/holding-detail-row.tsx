import type { AssetHolding } from "@/server/ports";
import { assetHoldingKey, assetHoldingDisplayName, AssetHoldingPositionStatus } from "@/ui/asset-product-coverage";
import { profitDirection, type ProfitColorScheme } from "@/ui/profit-color-scheme";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { signedAmount, signedDisplayAmount } from "@/ui/signed-amount";
import { amount, holdingProfit, holdingTodayProfit, holdingQuoteSessionText, holdingValuationDetail } from "./holding-detail-model";

function HoldingSensitiveValue({
  value,
  showSensitiveInfo,
  financial = true,
}: {
  value: string;
  showSensitiveInfo: boolean;
  financial?: boolean;
}) {
  // 只预留字符宽度，隐藏状态不把真实读数留在 DOM 中。
  const style = { minInlineSize: `${Math.max(6, value.length)}ch` };
  const text = showSensitiveInfo ? value : "••••••";
  return financial ? (
    <AssetFinancialValue className="holding-sensitive-value" style={style}>
      {text}
    </AssetFinancialValue>
  ) : (
    <span className="holding-sensitive-value" style={style}>{text}</span>
  );
}

type PriceProps = {
  holding: AssetHolding;
  showSensitiveInfo: boolean;
  formatDisplayPrice: (value: string, currency: string, assetClass: AssetHolding["assetClass"]) => string | null;
};

function HoldingCostPrice({ holding, showSensitiveInfo, formatDisplayPrice }: PriceProps) {
  if (holding.costPrice === null) return "—";
  const price = formatDisplayPrice(
    holding.costPrice,
    holding.currency,
    holding.assetClass,
  );
  if (price === null) return "无法折算";
  return (
    <>
      <HoldingSensitiveValue showSensitiveInfo={showSensitiveInfo} value={price} />
      {holding.costPriceSource ? (
        <span className="holding-price-source">，{holding.costPriceSource}</span>
      ) : null}
    </>
  );
}

function HoldingCurrentPrice({ holding, showSensitiveInfo, formatDisplayPrice }: PriceProps) {
  const quoteUnavailable = holding.valuation.status === "quote-unavailable";
  const formattedCurrentPrice = holding.currentPrice
    ? formatDisplayPrice(
      holding.currentPrice.amount,
      holding.currentPrice.currency,
      holding.assetClass,
    )
    : null;
  const currentPrice = holding.currentPrice
    ? "无法折算"
    : quoteUnavailable
      ? "现价不可用"
      : holding.valuation.status === "unvalued"
        ? "未估值"
        : "—";
  const session = holdingQuoteSessionText(holding, false);
  return (
    <div className="holding-current-quote">
      {session ? (
        <VibeStatusTag title={holdingQuoteSessionText(holding) ?? undefined}>
          {session}
        </VibeStatusTag>
      ) : null}
      <strong className={`holding-current-price${holding.currentPrice === null ? " holding-value-unavailable" : ""}`}>
        {formattedCurrentPrice !== null
          ? <HoldingSensitiveValue showSensitiveInfo={showSensitiveInfo} value={formattedCurrentPrice} />
          : currentPrice}
      </strong>
    </div>
  );
}

export function HoldingDetailRow({
  holding,
  onShowCandlesticks,
  profitColorScheme,
  showPlatformProfit,
  compactProfitColumns,
  showSensitiveInfo,
  formatDisplayMoney,
  formatDisplayPrice,
}: PriceProps & {
  onShowCandlesticks?: (holding: AssetHolding) => void;
  profitColorScheme: ProfitColorScheme;
  showPlatformProfit: boolean;
  compactProfitColumns: boolean;
  formatDisplayMoney: (value: string, currency: string) => string | null;
}) {
  const quoteUnavailable = holding.valuation.status === "quote-unavailable";
  const valuationDetail = holdingValuationDetail(holding);
  const prices = { holding, formatDisplayPrice, showSensitiveInfo };
  const currentPrice = <HoldingCurrentPrice {...prices} />;
  const costPrice = <HoldingCostPrice {...prices} />;
  const quantity = (
    <HoldingSensitiveValue financial={false} showSensitiveInfo={showSensitiveInfo} value={amount(holding.quantity)} />
  );

  function money(value: string, signed = false) {
    const displayed = formatDisplayMoney(value, holding.currency);
    if (displayed === null) return "无法折算";
    return (
      <HoldingSensitiveValue
        showSensitiveInfo={showSensitiveInfo}
        value={signed ? signedDisplayAmount(value, displayed) : displayed}
      />
    );
  }
  const marketValue = holding.marketValue !== null
    ? money(holding.marketValue)
    : quoteUnavailable ? "持仓行情未接入" : "未估值";

  function profitCells(kind: "today" | "position") {
    const profit = kind === "today" ? holdingTodayProfit(holding) : holdingProfit(holding);
    const direction = (key: "amount" | "percent") =>
      profit && showSensitiveInfo ? profitDirection(profit[key]) : "neutral";
    const value = profit ? money(profit.amount, true) : "—";
    const percent = profit ? (
      <HoldingSensitiveValue showSensitiveInfo={showSensitiveInfo} value={`${signedAmount(profit.percent, amount)}%`} />
    ) : "—";
    if (compactProfitColumns) {
      return (
        <td
          className={`holding-profit-summary holding-profit-summary--${kind} profit-color-value`}
          data-profit-color-scheme={profitColorScheme}
          data-profit-direction={direction("amount")}
        >
          <div className="holding-value-pair">
            <strong>{value}</strong>
            <span>{percent}</span>
          </div>
        </td>
      );
    }
    return (
      <>
        <td
          className="holding-profit profit-color-value"
          data-profit-color-scheme={profitColorScheme}
          data-profit-direction={direction("amount")}
        >
          {value}
        </td>
        <td
          className="holding-profit profit-color-value"
          data-profit-color-scheme={profitColorScheme}
          data-profit-direction={direction("percent")}
        >
          {percent}
        </td>
      </>
    );
  }

  return (
    <tr
      className={holding.valuation.status === "unvalued" ? "is-unvalued" : undefined}
      data-holding-key={assetHoldingKey(holding)}
    >
      <td>
        <strong className="holding-name">
          {assetHoldingDisplayName(holding)}
          {onShowCandlesticks ? (
            <VibeButton
              className="holding-candlestick-trigger"
              disabled={!showSensitiveInfo}
              onClick={() => onShowCandlesticks(holding)}
              type="button"
              variant="text"
            >
              K线
            </VibeButton>
          ) : null}
        </strong>
        <AssetHoldingPositionStatus holding={holding} />
        <span className="holding-symbol">{holding.symbol}</span>
        <span className="holding-price-source">{valuationDetail}</span>
      </td>
      {compactProfitColumns ? (
        <>
          <td className="holding-market-value-summary">
            <div className="holding-value-pair">
              <strong className={holding.marketValue === null ? "holding-value-unavailable" : undefined}>
                {marketValue}
              </strong>
              <span>{quantity}</span>
            </div>
          </td>
          <td className="holding-current-cost-price">
            <div className="holding-value-pair holding-price-pair">
              {currentPrice}
              <span className="holding-cost-price">{costPrice}</span>
            </div>
          </td>
          {profitCells("today")}
        </>
      ) : (
        <>
          <td>{quantity}</td>
          <td className="holding-current-price-cell">{currentPrice}</td>
          <td>{marketValue}</td>
          <td>{costPrice}</td>
          {showPlatformProfit ? (
            <td>{holding.platformProfit === null ? "—" : money(holding.platformProfit)}</td>
          ) : null}
        </>
      )}
      {profitCells("position")}
    </tr>
  );
}
