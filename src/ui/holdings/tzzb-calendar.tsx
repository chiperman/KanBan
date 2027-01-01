import { useId, useState } from "react";
import { offsetDay } from "@/domain/calendar-day";
import { decimalAdd } from "@/domain/decimal";
import type { StockPoint } from "@/shared/tzzb-assets";
import { formatAssetAmount } from "../asset-price-display";
import { profitDirection, type ProfitColorScheme } from "../profit-color-scheme";
import { signedAmount } from "../signed-amount";
import { VibeButton } from "../vibe/vibe-button";
import { VibeSelect } from "../vibe/vibe-field";
import { PositionAmount } from "./table";
import { useStockRead, type RequestKey } from "./use-stock-read";

function Contributions({ request, day, scheme }: { request: RequestKey; day: string; scheme: ProfitColorScheme }) {
  const { body, feedback } = useStockRead(request, day);
  if (feedback) return feedback;
  const rows = body?.detail;
  if (!rows?.length) return <small>来源未返回当日贡献记录。</small>;
  const max = rows.reduce((peak, row) => Math.max(peak, Math.abs(Number(row.profit))), 0);
  return rows.map(({ name, code, profit }, i) => <div key={i} className="tzzb-contribution">
    <span>{name || code}{name && <small>{code}</small>}</span>
    <span aria-hidden className="profit-color-value" data-profit-color-scheme={scheme} data-profit-direction={profitDirection(profit)}>
      <i style={{ width: (max ? Math.abs(Number(profit)) / max * 50 : 0) + "%" }} />
    </span>
    <PositionAmount value={profit} scheme={scheme} visible />
  </div>);
}

const weekday = (day: string) => (new Date(day).getUTCDay() + 6) % 7;

export function ProfitCalendar({ request, curve, scheme }: {
  request: RequestKey; curve: StockPoint[]; scheme: ProfitColorScheme;
}) {
  const id = useId();
  const [selection, select] = useState<string>();
  const months = [...new Set(curve.map(row => row.day.slice(0, 7)))].reverse();
  const month = selection && months.includes(selection.slice(0, 7)) ? selection.slice(0, 7) : months[0];
  const rows = curve.filter(row => row.day.startsWith(month));
  const valid = rows.filter((row): row is StockPoint & { profit: string } => row.profit !== null);
  const current = valid.find(row => row.day === selection);
  const columns = rows.some(row => weekday(row.day) >= 5) ? 7 : 5;
  const first = month + "-01";
  const count = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const days = Array.from({ length: count }, (_, i) => offsetDay(first, i)).filter(day => weekday(day) < columns);
  return <section className="slim-section tzzb-calendar">
    <div className="slim-actions">
      <VibeSelect fieldId={id} variant="compact" label="月份" hideLabel value={month} onValueChange={select}
        options={months.map(value => ({ value, label: value.slice(0, 4) + " 年 " + value.slice(5) + " 月" }))} />
      <small>{valid.length ? valid.length + " 日盈亏合计" : "当月未提供每日盈亏"} {valid.length > 0 &&
        <PositionAmount visible value={decimalAdd(...valid.map(row => row.profit))} scheme={scheme} />}</small>
    </div>
    <div className="calendar-body">
      <div className="calendar-main" data-weekdays={columns}>
        <div className="calendar-weeks">{[..."一二三四五六日"].slice(0, columns).map(d => <small key={d}>周{d}</small>)}</div>
        <div className="calendar-grid">
          {days.map((day, i) => {
            const value = rows.find(row => row.day === day)?.profit;
            const label = value == null ? "未提供" : signedAmount(value, formatAssetAmount);
            return <VibeButton key={day} variant="text" className="calendar-cell" disabled={value == null}
              aria-label={day + " " + label} aria-pressed={day === current?.day} onClick={() => select(day)}
              style={i === 0 ? { gridColumnStart: weekday(day) + 1 } : undefined}>
              <span>{Number(day.slice(-2))}</span>
              {value != null && <span className="profit-color-value" data-profit-color-scheme={scheme}
                data-profit-direction={profitDirection(value)} title={label}>
                <span className="calendar-precise">{label}</span>
                <span className="calendar-compact">{label.replaceAll(",", "")}</span>
              </span>}
            </VibeButton>;
          })}
        </div>
      </div>
      <section className="calendar-detail">
        {current ? <>
          <h2>{current.day} <PositionAmount value={current.profit} visible scheme={scheme} /></h2>
          <Contributions request={request} day={current.day} scheme={scheme} />
        </> : <small>选择有盈亏记录的日期，向来源查询当日贡献。</small>}
      </section>
    </div>
  </section>;
}
