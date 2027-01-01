import { useEffect, useState } from "react";
import { localScopeLabel } from "@/domain/current-portfolio";
import { decimalCompare, decimalDivide, decimalMultiply, decimalSubtract, decimalToFixed } from "@/domain/decimal";
import type { StockHistory, StockPoint } from "@/shared/tzzb-assets";
import { AssetFinancialValue } from "../asset-financial-value";
import { currencySymbols, formatAssetAmount } from "../asset-price-display";
import { AssetTrendChart } from "../asset-trend-chart";
import type { AssetTrendChartPoint } from "../asset-trend/shared";
import { useStockRead } from "./use-stock-read";
import type { ProfitColorScheme } from "../profit-color-scheme";
import { formatShanghaiDateTime } from "../shanghai-date-time";
import { SourceSymbol } from "../source-symbol";
import type { useTzzbConnection } from "../tzzb-connection";
import { Details, TzzbSyncButton, tzzbName } from "../tzzb-overview";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeSegmentedControl } from "../vibe/vibe-segmented-control";
import { sumKnown } from "./model";
import { PositionAmount } from "./table";
import type { LocalAccount } from "./tzzb";
import { StockHoldings, Trades } from "./tzzb-tables";
import { ProfitCalendar } from "./tzzb-calendar";

const collapseKey = "kanban.tzzb.trend.collapsed";
const ranges = [{ value: "1", label: "近1月" }, { value: "3", label: "近3月" }, { value: "all", label: "全部" }];

function rangeStart(end: string, range: string) {
  if (range === "all") return "";
  const date = new Date(end);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() - Number(range), 1);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  date.setUTCDate(Math.min(day, last.getUTCDate()));
  return date.toISOString().slice(0, 10);
}

function indexChange(value: string | null, base: string | null) {
  if (!base || !value || decimalCompare(base, "0") <= 0 || decimalCompare(value, "0") <= 0) return null;
  return decimalMultiply(decimalSubtract(decimalDivide(value, base), "1"), "100");
}

function HistoryTrend({ curve, unit, today, scheme }: {
  curve: StockPoint[]; unit: string; today: string; scheme: ProfitColorScheme;
}) {
  const [range, setRange] = useState("all");
  const [returns, setReturns] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try { setCollapsed(localStorage.getItem(collapseKey) === "1"); } catch { /* private browsing */ }
  }, []);
  const last = curve[curve.length - 1];
  const start = rangeStart(last.day, range);
  const rows = curve.filter(row => row.day >= start);
  const first = rows[0];
  const series = (field: "total" | "netValue" | "hs300"): AssetTrendChartPoint[] => rows.map(row => {
    const amount = field === "total" ? row.total : indexChange(row[field], first[field]);
    return { day: row.day, amount, observed: true, status: amount === null ? "incomplete" : "complete" };
  });
  const change = rows.length < 2 ? null : returns ? indexChange(last.netValue, first.netValue) :
    first.total && last.total ? decimalSubtract(last.total, first.total) : null;
  const index = returns && change !== null ? indexChange(last.hs300, first.hs300) : null;
  const benchmark = index === null ? null : series("hs300");
  const points = series(returns ? "netValue" : "total").map((point, i) => {
    const value = benchmark?.[i].amount;
    return value == null ? point : { ...point, historyLabel: point.amount == null ?
      "账户净值缺失" : "沪深 300 " + formatAssetAmount(value) + "%" };
  });
  return <section className="tzzb-trend">
    <div className="slim-row">
      <div className="slim-actions">
        {["余额走势", "收益率"].map((label, i) => <VibeButton key={label} size="compact" variant="text"
          aria-pressed={returns === !!i} onClick={() => setReturns(!!i)}>{label}</VibeButton>)}
        <small className={returns ? undefined : "tzzb-secondary"}>{returns ? "账户" : "区间变动 · " + unit} <PositionAmount value={change} visible scheme={scheme} />{returns && change !== null && "%"}</small>
        {returns && <small className="tzzb-index">沪深 300 {index === null ? "暂不可比" :
          <><PositionAmount value={index} visible scheme={scheme} />%</>}</small>}
      </div>
      <div className="slim-actions">
        <VibeSegmentedControl label="走势范围" options={ranges} value={range} onValueChange={setRange} />
        <VibeButton variant="text" size="compact" shape="square" aria-expanded={!collapsed}
          aria-label={collapsed ? "展开走势" : "收起走势"} onClick={() => {
            setCollapsed(!collapsed);
            try { localStorage.setItem(collapseKey, collapsed ? "0" : "1"); } catch { /* preference is optional */ }
          }}><VibeIcon name="chevron" /></VibeButton>
      </div>
    </div>
    {!collapsed && (rows.length < 2 || (returns && change === null) ?
      <p className="slim-empty">区间内缺少可比较的{returns ? "净值" : "余额"}，请切换范围。</p> :
      <AssetTrendChart points={points} ariaLabel={returns ? "账户收益率" : "账户余额走势"} variant="source"
        currency={returns ? "%" : unit} currentDay={today} lineType="linear" chartHeight={220} breakOnMissing showDotFill={false} showLineGlow={false}
        valueAxisSide="right" formatAmount={formatAssetAmount}
        historicalSeries={benchmark && { label: "沪深 300", points: benchmark }} />)}
  </section>;
}

function historyNotice(history: StockHistory | null | undefined, trades: boolean) {
  if (!history) return "本机尚无历史快照，请同步资产。";
  const issue = trades ? history.tradeIssue : history.curveIssue;
  const rows = trades ? history.trades : history.curve;
  if (!issue) return rows?.length ? null : "来源在查询范围内没有返回记录。";
  const message = issue === "unavailable" ? "未确认来源支持这项只读查询" :
    issue === "incomplete" ? "本次返回的记录不完整" : "本次读取失败或格式无法识别";
  return message + (rows?.length ? "，仍显示上次记录。" : "，请检查连接后重新同步。");
}

export default function StockDetail({ row, scheme, connection, onVisit }: {
  row: LocalAccount; scheme: ProfitColorScheme; connection: ReturnType<typeof useTzzbConnection>;
  onVisit(key: string, holding?: string): void;
}) {
  const { account, title, messages, today } = row;
  const data = account.balance;
  const unit = data?.currency ?? "币种未知";
  const status = connection.state.phase === "connected" ? connection.state.status : null;
  const request = { accountKey: account.key, revision: status?.revision ?? "" };
  const { body, feedback } = useStockRead(request);
  const history = body?.history;
  const reference = history?.curve?.[0]?.reference ? history.curve[0].day : null;
  const curve = history?.curve?.filter(row => !row.reference);
  const [tab, setTab] = useState("账户持仓");
  const curveUnit = history?.curveCurrency ?? "币种未知";
  const tabUnit = tab === "账户持仓" ? unit : tab === "每日盈亏" ? curveUnit : history?.tradeCurrency ?? "币种未知";
  const holdings = data?.holdings;
  const profit = data?.currency && !data.partial && holdings?.every(h => h.currency === data.currency)
    ? sumKnown(holdings.map(h => h.profit ?? null)) : null;
  const ratio = data?.currency && data.market && data.total && decimalCompare(data.total, "0") > 0 ?
    decimalToFixed(decimalMultiply(decimalDivide(data.market, data.total), "100"), 2) + "%" : "—";
  const symbol = Object.hasOwn(currencySymbols, unit) ? currencySymbols[unit as keyof typeof currencySymbols] : null;
  const readAt = data && formatShanghaiDateTime(new Date(data.readAt));
  const notice = historyNotice(history, false);
  const tradeNotice = historyNotice(history, true);
  return <div className="slim-section slim-account tzzb-stock">
    <div className="slim-row">
      <div className="slim-actions">
        <h1><SourceSymbol source={{ kind: "plugin:tzzb" }} />{title}</h1>
        <Details title={title} messages={[...messages,
          tzzbName + " · " + account.kind + " · 仓位 " + ratio + " · " + localScopeLabel(account, today),
          "估值 " + (data?.date ?? "未提供") + " · 来源同步 " + (data?.uploaded ?? "未提供") + " · KanBan 读取 " + (readAt ?? "未提供"),
          "仓位按持仓市值占账户总额计算。持仓盈亏率按持仓盈亏除以成本价与数量的乘积计算。",
          "区间变动包括资金进出。收益率按来源净值指数相对区间首日的变化计算，沪深 300 使用相同起止日。历史仅供参考。"]} />
        <small className="tzzb-secondary">{tzzbName} · {account.kind}</small>
      </div>
      <TzzbSyncButton connection={connection} compact />
    </div>
    <div className="holding-metrics account-metrics">
      {([["账户总额", data?.total], ["持仓市值", data?.market], ["可用资金", data?.available], ["持仓盈亏", profit]] as const)
        .map(([label, value]) => <article key={label}><small>{label}</small><div>
          {symbol && value != null && label !== "持仓盈亏" ?
            <AssetFinancialValue>{formatAssetAmount(value).replace(/^([+-]?)/, "$1" + symbol)}</AssetFinancialValue> :
            <PositionAmount visible value={value ?? null} scheme={label === "持仓盈亏" ? scheme : undefined} unit={symbol ? undefined : unit} />}
        </div></article>)}
      <article className="tzzb-secondary"><small>仓位</small><div><AssetFinancialValue>{ratio}</AssetFinancialValue></div></article>
    </div>
    <div className="slim-actions">
      {data && <>
        <small>估值 {data.date ?? "未提供"}</small>
        <small>同花顺同步 {data.uploaded ?? "未提供"}</small>
        <small className="tzzb-secondary">KanBan 读取 {readAt}</small>
        {(data.defaulted || holdings?.some(h => h.defaulted)) && <small>看板默认人民币</small>}
        {data.cash !== null && <small>现金余额 {formatAssetAmount(data.cash)}</small>}
        {data.liability !== null && decimalCompare(data.liability, "0") !== 0 && <small>负债 {formatAssetAmount(data.liability)}</small>}
      </>}
      <small className="tzzb-secondary">{localScopeLabel(account, today)}</small>
    </div>
    {(row.snapshot.notice || account.issue) && <small role="status">{row.snapshot.notice || messages[0]}</small>}
    {feedback || ((tab !== "交易流水" || !!curve?.length) && notice && <small role="status">余额走势 · {notice}</small>)}
    {!!curve?.length && <HistoryTrend curve={curve} scheme={scheme} today={today} unit={curveUnit} />}
    <section>
      <div className="slim-row tzzb-tabs">
        <div className="slim-actions">
          {["账户持仓", "每日盈亏", "交易流水"].map(label => <VibeButton key={label} variant="tab"
            aria-label={label} aria-pressed={label === tab} onClick={() => setTab(label)}>{label}
            {label === "账户持仓" && holdings && <small>{holdings.length}</small>}</VibeButton>)}
        </div>
        <small className={symbol ? "tzzb-secondary" : undefined}>金额 · {tabUnit}</small>
      </div>
      {tab === "账户持仓" ? <StockHoldings account={account} scheme={scheme} onVisit={onVisit} /> :
        tab === "每日盈亏" ? !!curve?.length && <ProfitCalendar key={request.revision} request={request} curve={curve} scheme={scheme} /> :
        !feedback && <>
          {tradeNotice && <p role="status"><small>{tradeNotice}</small></p>}
          {!!history?.trades?.length && <Trades key={request.revision} trades={history.trades} />}
        </>}
    </section>
    {!!curve?.length && tab !== "交易流水" && <small>历史覆盖 {curve[0].day} 至 {curve.at(-1)?.day} · {curve.length} 个记录日{reference && " · " + reference + " 首日零值仅作参考"}</small>}
  </div>;
}
