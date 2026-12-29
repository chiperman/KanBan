"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import type { AssistantChart } from "@/domain/assistant-chart";
import { isIsoInstant, isRecord, type RecordValue } from "@/shared/guards";
import { formatAssetAmount, formatAssetQuantity, formatRecordedAmount } from "../asset-price-display";
import { formatShanghaiDateTime } from "../shanghai-date-time";
import { VibeButton, VibeLink } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";

type Actions = { ask?: (text: string) => void; disabled: boolean };
const TrendPlot = dynamic(() => import("./chart").then((m) => m.TrendPlot), {
  ssr: false,
  loading: () => <p role="status">正在绘制图表…</p>,
});

export function decimal(value: unknown) {
  return typeof value === "string" && /^[+-]?\d+(?:\.\d+)?$/.test(value) ? value : null;
}
export function label(value: unknown) {
  return typeof value === "string" && value ? value : "—";
}
export function rows(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}
const recorded = (value: unknown) => {
  const amount = decimal(value);
  return amount === null ? "—" : formatRecordedAmount(amount);
};
const amount = (value: unknown) => {
  const parsed = decimal(value);
  return parsed === null ? "—" : formatAssetAmount(parsed);
};
const time = (value: unknown) => (isIsoInstant(value) ? formatShanghaiDateTime(value) : "时间未提供");

function NextPage({ prompt, ask, disabled }: { prompt: unknown } & Actions) {
  return (
    typeof prompt === "string" &&
    ask && (
      <VibeButton type="button" variant="text" size="compact" disabled={disabled} onClick={() => ask(prompt)}>
        下一页
        <VibeIcon name="arrow-right" still />
      </VibeButton>
    )
  );
}

function Ledger({ value, ask, disabled }: { value: RecordValue } & Actions) {
  const [open, setOpen] = useState<string>();
  const entries = rows(value.records);
  return (
    <section className="assistant-data" aria-label="逐笔记录">
      <div className="assistant-row">
        <strong>{label(value.scope)}</strong>
        <span>
          {Number(value.size)} 笔 · 第 {Number(value.page)} 页
        </span>
      </div>
      {!!value.startDay && (
        <span>
          {label(value.book)} · {label(value.startDay)} 至 {label(value.endDay)}
        </span>
      )}
      {entries.map((item) => {
        const ref = label(item.reference);
        const active = open === ref;
        const caption = label(item.book) + " · " + label(item.label);
        const contents = (
          <>
            <span>
              {caption}
              <small>
                {label(item.day)}
                {!item.editable && " · 只读"}
              </small>
            </span>
            <strong>
              {recorded(item.amount)} {label(item.currency)}
            </strong>
          </>
        );
        return (
          <div className="assistant-entry" key={ref}>
            <VibeButton
              variant="text"
              type="button"
              aria-expanded={active}
              onClick={() => setOpen(active ? undefined : ref)}
            >
              {contents}
              <VibeIcon name="chevron" still />
            </VibeButton>
            {active && (
              <div className="assistant-entry-detail">
                {item.editable && ask ? (
                  <div className="assistant-actions">
                    <VibeButton
                      type="button"
                      size="compact"
                      variant="outline"
                      disabled={disabled}
                      onClick={() => ask("更正记录 #" + ref)}
                    >
                      更正
                    </VibeButton>
                    <VibeButton
                      type="button"
                      size="compact"
                      variant="text"
                      tone="danger"
                      disabled={disabled}
                      onClick={() => ask("作废记录 #" + ref)}
                    >
                      {item.origin === "balance" ? "删除" : "作废"}
                    </VibeButton>
                  </div>
                ) : (
                  <span>{item.editable ? "请在最新查询中选择记录。" : "原始同步或待折算记录，不能在这里更改。"}</span>
                )}
              </div>
            )}
          </div>
        );
      })}
      <NextPage prompt={value.next} ask={ask} disabled={disabled} />
    </section>
  );
}

function PastHoldings({ value, ask, disabled }: { value: RecordValue } & Actions) {
  const positions = rows(value.positions);
  const scope = typeof value.scope === "string" && value.scope ? value.scope + " " : "";
  const next = label(value.day) + " " + scope + (value.symbol ?? "") + " 历史持仓明细 第" + (Number(value.page) + 1) + "页";
  return (
    <div className="assistant-data">
      <div className="assistant-table-wrap">
        <table aria-label="历史持仓明细">
          <caption>
            {label(value.day)} {scope}持仓 · {Number(value.matched)} 项
          </caption>
          <thead>
            <tr>
              <th>标的</th>
              <th>数量</th>
              <th>市值</th>
            </tr>
          </thead>
          <tbody>
            {positions.map((item, i) => (
              <tr key={i}>
                <th scope="row">
                  {label(item.symbol)}
                  <br />
                  <span>
                    {label(item.source)} · {label(item.basis)}
                  </span>
                </th>
                <td>{decimal(item.quantity) ? formatAssetQuantity(String(item.quantity)) : "—"}</td>
                <td>
                  {amount(item.value)} {label(item.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <span>仅含当天有持仓明细的来源，不含现金。</span>
      {!!value.hasMore && <NextPage prompt={next} ask={ask} disabled={disabled} />}
    </div>
  );
}

function Market({ value }: { value: RecordValue }) {
  const quote = isRecord(value.quote) ? value.quote : null;
  const news = rows(value.news),
    financials = rows(value.financials);
  return (
    <section className="assistant-data" aria-label="市场信息">
      <div className="assistant-row">
        <strong>{label(value.symbol)}</strong>
        <span>
          {label(value.provider)} · 查询于 {time(value.retrievedAt)}
        </span>
      </div>
      {quote && (
        <>
          <div className="assistant-row">
            <strong>
              {recorded(quote.last)} {label(value.currency)}
            </strong>
            <span>{decimal(quote.changePercent) && amount(quote.changePercent) + "%"}</span>
          </div>
          <span>{quote.at ? "报价时间 " + time(quote.at) : "常规时段报价未提供成交时间，可能延迟。"}</span>
          {isRecord(quote.extended) && (
            <span>
              {label(quote.extended.label)} {recorded(quote.extended.price)} · {time(quote.extended.at)}
            </span>
          )}
        </>
      )}
      {!!financials.length && (
        <div className="assistant-table-wrap">
          <table aria-label="财报指标">
            <thead>
              <tr>
                <th>财报</th>
                <th>数值</th>
                <th>同比</th>
              </tr>
            </thead>
            <tbody>
              {financials.map((item, i) => (
                <tr key={i}>
                  <th scope="row">
                    {label(item.name)}
                    <br />
                    <span>{label(item.period)}</span>
                  </th>
                  <td>
                    {amount(item.value)} {label(item.unit)}
                  </td>
                  <td>{decimal(item.yoyPercent) ? amount(item.yoyPercent) + "%" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {news.map(
        (item) =>
          typeof item.url === "string" &&
          /^https:\/\/longbridge\.cn\/news\/\d+$/.test(item.url) && (
            <div key={item.url} className="assistant-news">
              <time>{time(item.at)}</time>
              <VibeLink href={item.url} target="_blank" rel="noopener noreferrer" wrap variant="text" size="compact">
                {label(item.title)}
                <VibeIcon name="arrow-up-right" still />
              </VibeLink>
            </div>
          ),
      )}
      {Array.isArray(value.missing) && !!value.missing.length && <span>暂无{value.missing.join("、")}，请稍后重试。</span>}
    </section>
  );
}

const colors = ["var(--display)", "var(--benchmark-spx)", "var(--warning)"];
const title = { assets: "资产走势", profit: "累计盈亏", return: "累计收益率" };

// 同步排好卡片与数据表，仅按需载入绘图区。曲线就绪时不会把下方内容推走。
function TrendChart({ chart, tableOnly }: { chart: AssistantChart; tableOnly?: boolean }) {
  const { lines, days, metric, currency, basis } = chart;
  const read = (amount: string | null | undefined) =>
    amount == null ? "—" : formatAssetAmount(amount) + (currency === "%" ? "%" : "");
  const unit = currency === "%" ? "" : " · " + currency;
  return (
    <section className="assistant-data assistant-chart" aria-label={title[metric]}>
      <div className="assistant-row">
        <strong>
          {title[metric]}
          {unit}
        </strong>
        <span>
          {days[0]} 至 {days.at(-1)}
        </span>
      </div>
      {!tableOnly && <div className="assistant-chart-canvas">
        <TrendPlot chart={chart} read={read} colors={colors} unit={unit} />
      </div>}
      {!tableOnly && <div className="assistant-chart-legend">
        {lines.map((line, i) => (
          <div key={line.label}>
            <span>
              <i style={{ backgroundColor: colors[i] }} />
              {line.label}
            </span>
            <strong>{read(line.values.at(-1))}</strong>
          </div>
        ))}
      </div>}
      <details open={tableOnly}>
        <summary>查看数据与口径</summary>
        <p>{basis}</p>
        <div className="assistant-table-wrap">
          <table aria-label={title[metric] + "按日数据"}>
            <thead>
              <tr>
                <th scope="col">日期</th>
                {lines.map((line) => (
                  <th key={line.label}>{line.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((day, i) => (
                <tr key={day}>
                  <th scope="row">{day}</th>
                  {lines.map((line) => (
                    <td key={line.label}>{read(line.values[i])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

export function ExtraEvidence({ name, value, ask, disabled, tableOnly }: {
  name: string; value: RecordValue; tableOnly?: boolean;
} & Actions) {
  if (name === "trend" && Array.isArray(value.lines))
    return <TrendChart chart={value as unknown as AssistantChart} tableOnly={tableOnly} />;
  if (name === "historicalHoldings") return <PastHoldings value={value} ask={ask} disabled={disabled} />;
  if (name === "market") return <Market value={value} />;
  if (Array.isArray(value.records)) return <Ledger value={value} ask={ask} disabled={disabled} />;
  return null;
}
