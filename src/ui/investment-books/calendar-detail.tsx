import { useSearchParams } from "next/navigation";
import { use, useState } from "react";
import { PortfolioDetails } from "../portfolio-details";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { DailyAssetSourceSnapshot } from "@/domain/asset-history";
import { decimalAdd, decimalCompare } from "@/domain/decimal";
import { type BookRecord } from "@/domain/investment-books";
import { signedFundingAmount } from "@/domain/investment-cashflows";
import { type InvestmentPeriod, type InvestmentIndex, inPeriod, periodLabelStart } from "@/domain/investment-periods";
import { isBookMemberOnDay } from "@/domain/source-investment-book";
import { accountHref } from "../portfolio-navigation";
import type { ProfitColorScheme } from "../profit-color-scheme";
import { SourceSymbol } from "../source-symbol";
import { VibeButton, VibeLink } from "../vibe/vibe-button";
import { VibeSearchField, VibeSelect } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { useBookReporting } from "./reporting";
import { labels, type InvestmentBookSource } from "./shared";
import { PeriodValue, withdrawalMagnitude } from "./period-values";
import { PeriodNotice, type PeriodActions } from "./period-notice";
import { clearIntervalFilter, setEarningsParams } from "./navigation";

type Snapshot = Pick<DailyAssetSourceSnapshot,"sourceId"|"total"|"label"|"status"|"complete">;
export type BalanceSnapshots = Record<string,Snapshot[]>;

function balanceParts(indexes: InvestmentIndex[], sources: InvestmentBookSource[], snapshots: Snapshot[], day: string) {
  return indexes.flatMap(({ ledger, points }) => {
    const { book, members } = ledger;
    const total = points.get(day)?.total;
    if (total == null) return [];
    const active = members.filter(row => row.confirmed && isBookMemberOnDay(row, day));
    const covered = snapshots.filter(row => row.complete && row.status !== "expired" && row.total[book.currency] != null &&
      active.some(member => member.sourceId === row.sourceId));
    const sum = decimalAdd(...covered.map(row => row.total[book.currency]!));
    // 导入、更正和自动汇总可能属于同一天。校验不平时只显示生效账本金额，绝不拆分。
    if (!covered.length || covered.length !== active.length || decimalCompare(sum,total) !== 0) {
      return [{id:book.id, label:book.name + " · 账本估值", amount:total, currency:book.currency, source:undefined}];
    }
    return covered.map(row => {
      const source = sources.find(source => source.id === row.sourceId);
      return {id:row.sourceId, label:row.label || (source ? assetSourceDisplayName(source) : book.name),
        amount:row.total[book.currency]!, currency:book.currency, source};
    });
  });
}

export type CalendarContext = {
  indexes: InvestmentIndex[];
  sources: InvestmentBookSource[];
  scheme: ProfitColorScheme;
  visible: boolean;
  currentDay: string;
  onEdit(record: BookRecord): void;
  actions: PeriodActions;
};

export function CalendarDetail({ indexes, result, sources, currentDay, scheme, visible, onEdit, actions,
  yearly, interval, date, selectMonth, flows, showFunds }: CalendarContext & {
    result: InvestmentPeriod;
    yearly: boolean;
    showFunds: boolean;
    interval: boolean;
    date: string;
    flows: BookRecord[];
    selectMonth(): void;
  }) {
  const params = useSearchParams();
  const reporting = useBookReporting();
  const [query, setQuery] = useState(params.get("sourceQuery") ?? "");
  const balances = !showFunds && params.get("pane") === "balance";
  const kind = params.get("flowKind");
  const filter = kind === "deposit" || kind === "withdrawal" ? kind : "all";
  const {period,currency} = result;
  const heading = interval ? "区间" : yearly ? "本月" : "当日";
  const rows = flows.filter(row => inPeriod(row.day,period));
  const filtered = rows.filter(row => filter === "all" || row.kind === filter);
  const kindShown = balances ? "all" : filter;
  const flowTotal = kindShown === "all" ? result.net : kindShown === "deposit" ? result.incoming : result.outgoing;
  // 月历、流水和期末总额都来自账本。只有余额构成和它的条数需要补充快照。
  const details = showFunds ? null : use(PortfolioDetails);
  const snapshots = details?.balances;
  const holdings = !snapshots ? [] : balanceParts(indexes,sources,snapshots[period.end] ?? [],period.end)
    .map(row => ({...row, shown: reporting.money(row.amount,row.currency,period.end)}));
  if (visible) holdings.sort((a,b) => a.shown.currency === b.shown.currency ?
    decimalCompare(b.shown.amount,a.shown.amount) : a.shown.currency.localeCompare(b.shown.currency));
  const matches = holdings.filter(row => row.label.toLowerCase().includes(query.trim().toLowerCase()));
  const back = new URLSearchParams(params.toString());
  if (query) back.set("sourceQuery",query);
  else back.delete("sourceQuery");
  const title = interval ? `${periodLabelStart(period)} – ${period.end}` : yearly ? date.slice(0,7) : date;
  function pane(balance: boolean) {
    setEarningsParams({pane:balance ? "balance" : undefined});
  }
  return <aside className="calendar-detail" aria-label={heading + "明细"}>
    <div className="slim-row"><h2>{title}</h2>
      {interval ? <VibeButton type="button" variant="text" size="compact" onClick={() => setEarningsParams(clearIntervalFilter)}>清除区间</VibeButton> :
        yearly && <VibeButton type="button" variant="text" size="compact" onClick={selectMonth}>查看月历 <VibeIcon name="arrow-right" /></VibeButton>}
    </div>
    <div className="daily-results" key={title + showFunds}>
      {showFunds ? <article><small>{heading}净流入</small>
        <PeriodValue currency={currency} value={result.net} visible={visible} signed /></article> : <>
        <article><small>{heading}收益</small><PeriodValue currency={currency} value={result.profit} visible={visible} scheme={scheme}
          empty={period.end === currentDay ? "待更新" : "—"} /></article>
        <article><small>收益率</small><PeriodValue value={result.returnRatio} visible={visible} scheme={scheme} /></article>
      </>}
    </div>
    {visible && !showFunds && result.profit === null && <PeriodNotice result={result} actions={actions} />}
    <dl>
      {showFunds ? <>
        <div><dt>入金</dt><dd><PeriodValue value={result.incoming} currency={currency} visible={visible} /></dd></div>
        <div><dt>出金</dt><dd><PeriodValue value={withdrawalMagnitude(result.outgoing)} currency={currency} visible={visible} /></dd></div>
      </> : <>
        {visible && result.scope !== null && decimalCompare(result.scope, "0") !== 0 &&
          <div><dt>范围变更</dt><dd><PeriodValue value={result.scope} currency={currency} visible={visible} signed /></dd></div>}
        <div><dt>期初余额</dt><dd><PeriodValue value={result.openingBalance} currency={currency} visible={visible} /></dd></div>
        <div><dt>{kindShown === "all" ? "净流入" : labels[kindShown]}</dt><dd><PeriodValue value={flowTotal} currency={currency} visible={visible} signed /></dd></div>
        <div><dt>期末余额</dt><dd><PeriodValue value={result.total} currency={currency} visible={visible} /></dd></div>
      </>}
    </dl>
    <div className="calendar-panes">
      {showFunds ? <strong>{heading}流水 {filtered.length || ""}</strong> : <>
        <VibeButton variant="tab" type="button" aria-pressed={!balances} onClick={() => pane(false)}>
          {heading}流水 {filtered.length || ""}</VibeButton>
        <VibeButton variant="tab" type="button" aria-pressed={balances} onClick={() => pane(true)}>
          余额构成 {holdings.length || ""}</VibeButton>
      </>}
      {!balances && (rows.length > 1 || filter !== "all") &&
        <VibeSelect fieldId="daily-flow-filter" hideLabel label="筛选流水" variant="compact" value={filter}
          options={[{value:"all",label:"全部"},{value:"deposit",label:"入金"},{value:"withdrawal",label:"出金"}]}
          onValueChange={next => setEarningsParams({flowKind:next})} />}
    </div>
    {balances && <VibeSearchField fieldId="daily-source-query" hideLabel label="搜索来源" placeholder="搜索来源"
      value={query} onValueChange={setQuery} />}
    <div className="calendar-detail-list" key={title + balances + filter} tabIndex={0}>
      {balances ? details?.balanceStatus || <>
        {matches.map(row => {
          const content = <>{row.source && <SourceSymbol source={row.source} />}<span>{row.label}</span>
            <PeriodValue currency={row.shown.currency} value={row.shown.amount} visible={visible} /></>;
          return row.source ? <VibeLink key={row.id} variant="text"
            href={accountHref(row.id, "/performance?" + back, period.end)}>{content}</VibeLink> :
            <div key={row.id}>{content}</div>;
        })}
        {!matches.length && <p className="slim-empty">{query.trim() ? "没有匹配的来源" : "暂无期末估值"}</p>}
      </> : <>
        {filtered.map(row => {
          const book = indexes.find(item => item.ledger.book.id === row.bookId)!.ledger.book;
          const shown = reporting.money(signedFundingAmount(row), row.currency, period.end);
          return <VibeButton type="button" key={row.id} variant="text"
            disabled={row.currency !== book.currency}
            aria-label={`${row.day} ${book.name} ${labels[row.kind]}${row.currency === book.currency ? "，更正" : ""}`}
            onClick={() => onEdit(row)}>
            <i data-kind={row.kind} />{(yearly || interval) && <time>{row.day.slice(5)}</time>}
            <span>{book.name} <small>{labels[row.kind]}</small></span>
            <PeriodValue currency={shown.currency} signed value={shown.amount} visible={visible} />
          </VibeButton>;
        })}
        {!filtered.length && <p className="slim-empty">{heading}没有{filter === "all" ? "出入金" : labels[filter]}</p>}
      </>}
    </div>
    <VibeButton type="button" variant="text" size="compact" onClick={actions.manage}>管理记录 <VibeIcon name="arrow-right" /></VibeButton>
  </aside>;
}
