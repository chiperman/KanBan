import { useMemo } from "react";

import type { BookRecord } from "@/domain/investment-books";
import { rangeDays } from "@/domain/investment-performance-trend";
import { AssetTrendPanel, useAssetTrendRange, type AssetTrendRangeSelection } from "../asset-trend-panel";
import { useTrendSelection } from "../asset-trend/selection";
import { buildBookChartFunding, buildBookValuePoints, type BookAnalysis } from "./model";
import { useBookReporting } from "./reporting";
import { bookMoney } from "./shared";

export function BookValuationChart({ analysis, history, visible, currentDay, initialRange }: {
  analysis: BookAnalysis;
  history: BookRecord[];
  visible: boolean;
  currentDay: string;
  initialRange: AssetTrendRangeSelection;
}) {
  const range = useAssetTrendRange(initialRange);
  const { preset, customRange } = range;
  const { book, firstTrendDay } = analysis;
  const firstDay = firstTrendDay ?? undefined;
  const reporting = useBookReporting();
  const chart = useMemo(() => {
    const days = rangeDays(preset, currentDay, firstDay, customRange);
    const funding = buildBookChartFunding(analysis.records, history);
    const points = buildBookValuePoints(analysis, days, funding);
    return reporting.series(points, book.currency, false);
  }, [analysis, history, currentDay, preset, firstDay, customRange, book.currency, reporting]);
  const observed = useMemo(() => chart.points
    .filter(point => point.observed && point.amount != null)
    .map(point => point.day), [chart.points]);
  const selection = useTrendSelection(observed, { ...range, currentDay, firstDay, scope: book.id });
  return <AssetTrendPanel
    title={`总资产 · ${chart.currency}`}
    ariaLabel={book.name + "历史估值"}
    variant="source" chartHeight={220}
    lineType={book.automatic ? "monotone" : "stepAfter"}
    showLineGlow={false} animateCurrencyChange
    formatAmount={bookMoney}
    points={chart.points} currency={chart.currency} isSensitiveHidden={!visible}
    emptyMessage="区间内没有估值记录" selectionSummary={<>
      {selection.dragLabel && <span className="trend-readout">
        {selection.dragLabel}{!selection.selectedDay && " · 无估值记录"}
      </span>}
      {selection.controls}
    </>}
    {...selection.chart}
  >
    {chart.note && <small>{chart.note}</small>}
  </AssetTrendPanel>;
}
