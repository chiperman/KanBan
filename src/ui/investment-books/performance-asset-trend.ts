import { decimalAdd } from "@/domain/decimal";
import type { InvestmentIndex, InvestmentPeriod } from "@/domain/investment-periods";
import { createBookCarryLimit } from "@/domain/source-investment-book";
import type { AssetTrendChartPoint } from "../asset-trend/shared";
import { buildBookValuePoints, type buildBookChartFunding } from "./model";
import type { bookReporting } from "./reporting";

type Funding = ReturnType<typeof buildBookChartFunding>;

function bookAssetPoints({ ledger }: InvestmentIndex, days: string[], funding: Funding) {
  const carryLimit = createBookCarryLimit(ledger.members, ledger.scopeChanges);
  const flows = ledger.records.filter(row => row.kind === "deposit" || row.kind === "withdrawal")
    .map(row => row.day).sort();
  let flow = 0;
  return buildBookValuePoints(ledger, days, funding).map(point => {
    const { day, amount, manualRecordDay, referenceFromDay, status } = point;
    if (amount === null) return { ...point, reference: false };
    if (status === "complete" && !manualRecordDay) return { ...point, reference: false };
    while (flows[flow + 1] <= day) flow++;
    const until = referenceFromDay && carryLimit(referenceFromDay);
    // 分项沿用按最早的来源记录日检查，不能借用更晚的整账估值日期。
    const usable = !!referenceFromDay && referenceFromDay <= day && (!until || day < until) &&
      !(flows[flow] > referenceFromDay && flows[flow] <= day);
    return { ...point, amount: usable ? amount : null, reference: usable };
  });
}

export function buildPerformanceAssetTrend(
  series: InvestmentPeriod[], indexes: InvestmentIndex[], funding: Funding,
  reporting: ReturnType<typeof bookReporting>,
) {
  const days = series.map(row => row.period.end);
  const native = indexes.map(index => bookAssetPoints(index, days, funding));

  function combined() {
    const unavailable = new Set<string>();
    const points = series.map((period, dayIndex) => {
      const day = period.period.end;
      const included = period.rows.flatMap((row, i) => row.active ? [{
        row, point: native[i][dayIndex],
      }] : []);
      const complete = period.total !== null && period.currency === reporting.currency;
      const reference = !complete && included.some(({ point }) => point.reference);
      let amount = complete ? period.total : null;
      let missingFX = false;
      if (!complete && included.length && included.every(({ point }) => point.amount !== null)) {
        if (reference) {
          // 全部账本的参考合计也要用同一天的汇率，不能混用手工记录日的旧报价。
          const amounts = included.map(({ row, point }) => reporting.convert(point.amount!, row.book.currency, day));
          if (amounts.every(value => value !== null)) amount = decimalAdd(...amounts);
          else missingFX = true;
        } else {
          missingFX = period.missingFX;
        }
      }
      if (missingFX) unavailable.add(day);
      return {
        day, amount, reference: reference && amount !== null, events: funding.byDay.get(day),
        unavailableLabel: missingFX ? "缺少当日汇率" : undefined,
        observed: complete, status: complete ? "complete" as const : "incomplete" as const,
      };
    });
    return {
      points, currency: reporting.currency,
      note: unavailable.size ? "缺少当日汇率的日期不显示账本合计" : null,
    };
  }

  const [single] = indexes;
  const plotted = indexes.length === 1
    ? reporting.series(native[0], single.ledger.book.currency, true)
    : combined();

  const points: AssetTrendChartPoint[] = plotted.points.map(point => {
    if (point.amount === null || !point.reference) return point;
    const day = "manualRecordDay" in point ? point.manualRecordDay : undefined;
    return {
      ...point,
      amount: null,
      status: "expired",
      observed: false,
      historyLabel: "参考估值",
      tooltipReference: { amount: point.amount, status: "expired", day },
    };
  });
  const hasReference = points.some(point => point.tooltipReference);
  return {
    ...plotted,
    points,
    // 从相邻完整观测引出参考线，若两者之间有缺失日则保留空白。
    historicalSeries: hasReference ? {
      label: "参考估值",
      points: points.map((point, i) => ({
        ...point, amount: point.tooltipReference?.amount ?? (points[i + 1]?.tooltipReference ? point.amount : null),
      })),
    } : null,
  };
}
