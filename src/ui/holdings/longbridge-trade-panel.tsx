"use client";

import { useEffect, useId, useState } from "react";
import type { WorkbenchSource } from "@/domain/asset-sources";
import {
  type LongbridgeTrade,
  type LongbridgeTradeSide,
  type LongbridgeTradeSync,
} from "@/domain/longbridge-trades";
import { supportsLongbridgeCandlesticks } from "@/domain/longbridge-symbols";
import { AssetFinancialValue } from "../asset-financial-value";
import { formatAssetQuantity } from "../asset-price-display";
import { formatShanghaiShortDateTime } from "../shanghai-date-time";
import { requestLongbridgeTrades } from "../longbridge-trade-requests";
import { VibeButton } from "../vibe/vibe-button";
import { VibeDialog } from "../vibe/vibe-dialog";
import { VibeSearchField } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeNotice } from "../vibe/vibe-notice";
import { VibeSegmentedControl } from "../vibe/vibe-segmented-control";

type SideFilter = "all" | LongbridgeTradeSide;

const PAGE_SIZE = 40;
const SIDE_OPTIONS: ReadonlyArray<{ value: SideFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "buy", label: "买入" },
  { value: "sell", label: "卖出" },
];
const sideLabel: Record<LongbridgeTradeSide, string> = {
  buy: "买入",
  sell: "卖出",
  unknown: "方向未知",
};

const detailTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function formatSync(sync?: LongbridgeTradeSync) {
  if (!sync?.lastSuccessfulAt) return null;
  return formatShanghaiShortDateTime(sync.lastSuccessfulAt);
}

function masked(visible: boolean, value: string) {
  return visible ? value : "••••••";
}

export function LongbridgeTradePanel({
  source,
  visible,
  focusDay,
  onFocusDay,
  onSymbol,
}: {
  source: WorkbenchSource;
  visible: boolean;
  focusDay?: string;
  onFocusDay(day?: string): void;
  onSymbol?(symbol: string): void;
}) {
  const dateFieldId = useId();
  const [day, setDay] = useState(focusDay);
  const [side, setSide] = useState<SideFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<LongbridgeTrade | null>(null);
  const [state, setState] = useState<{
    key: string;
    trades: LongbridgeTrade[];
    total: number;
    sync?: LongbridgeTradeSync;
    loading: boolean;
    error?: string;
  }>();

  useEffect(() => {
    setDay(focusDay);
    setOffset(0);
  }, [focusDay]);

  useEffect(() => {
    const next = searchInput.trim().toLowerCase();
    if (next === search) return;
    const timer = window.setTimeout(() => {
      setSearch(next);
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, searchInput]);

  const key = JSON.stringify([day ?? null, side, search, offset]);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    setState(current => current?.key === key
      ? { ...current, loading: true, error: undefined }
      : { key, trades: [], total: 0, loading: true });
    void requestLongbridgeTrades(source.id, {
      scope: "account",
      fromDay: day,
      toDay: day,
      side: side === "all" ? undefined : side,
      search: search || undefined,
      limit: PAGE_SIZE,
      offset,
      refresh: reload > 0,
    }, signal).then((data) => {
      if (!controller.signal.aborted) {
        setState({ key, trades: data.trades, total: data.total, sync: data.sync, loading: false });
      }
    }, (error: unknown) => {
      if (controller.signal.aborted) return;
      const message = error instanceof Error && error.name === "TimeoutError"
        ? "历史成交读取超时，请重试。"
        : error instanceof Error ? error.message : "未能读取历史成交记录。";
      setState(current => current?.key === key
        ? {
          ...current,
          loading: false,
          error: current.trades.length > 0 ? `更新失败，继续显示上次结果：${message}` : message,
        }
        : {
          key,
          trades: [],
          total: 0,
          loading: false,
          error: message,
        });
    });
    return () => controller.abort();
  }, [day, key, offset, reload, search, side, source.id]);

  const current = state?.key === key ? state : undefined;
  const rows = current?.trades ?? [];
  const total = current?.total ?? 0;
  const loading = !current || current.loading;
  const page = Math.floor(offset / PAGE_SIZE) + 1;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = day !== undefined || side !== "all" || search !== "";
  const held = selected && source.snapshot.holdings.find((holding) =>
    holding.symbol === selected.symbol && holding.assetClass === "securities");
  const canOpenSymbol = !!(visible && held && onSymbol && supportsLongbridgeCandlesticks(selected!.symbol));

  function changeDay(next?: string) {
    setDay(next);
    setOffset(0);
    onFocusDay(next);
  }

  function changeSide(next: SideFilter) {
    setSide(next);
    setOffset(0);
  }

  return <section className="trade-records" aria-label="历史成交">
    <header className="trade-records__toolbar">
      <div className="trade-records__heading">
        <h2>交易记录</h2>
        <small>逐笔成交</small>
      </div>
      <div className="trade-records__filters">
        <VibeSearchField fieldId="longbridge-trade-search" label="搜索成交" hideLabel
          placeholder="搜索代码、订单或成交编号" value={searchInput} onValueChange={setSearchInput} />
        <label className="trade-records__date" htmlFor={dateFieldId}>
          <input id={dateFieldId} aria-label="按成交日期筛选" className="vibe-field__input" type="date"
            value={day ?? ""} onChange={event => changeDay(event.target.value || undefined)} />
        </label>
        {day && <VibeButton type="button" variant="text" size="compact" onClick={() => changeDay(undefined)}>
          <VibeIcon name="close" />全部日期
        </VibeButton>}
        <VibeSegmentedControl<SideFilter> label="成交方向" value={side}
          options={SIDE_OPTIONS} onValueChange={changeSide} />
      </div>
    </header>

    {current?.error ? <VibeNotice tone="error" role="alert">
      {current.error}
      <VibeButton type="button" variant="text" size="compact" onClick={() => setReload(value => value + 1)}>重试</VibeButton>
    </VibeNotice> : null}
    {current && !current.error && current.sync?.refreshFailed ? <VibeNotice tone="warning" role="status">
      更新失败，显示上次成功结果（{formatSync(current.sync) ?? "时间未知"}）。
      <VibeButton type="button" variant="text" size="compact" onClick={() => setReload(value => value + 1)}>重试</VibeButton>
    </VibeNotice> : null}

    {!current || (loading && rows.length === 0) ? <p className="trend-note" role="status">正在读取历史成交…</p> :
      current.error && rows.length === 0 ? null : rows.length === 0 ? <div className="trade-records__empty">
        <p>{filtered ? "没有符合筛选条件的成交记录。" : "长桥未返回历史成交记录。"}</p>
        {current.sync?.lastSuccessfulAt && <small>读取于 {formatSync(current.sync)}</small>}
      </div> : <>
        <div className="portfolio-returns trade-records__table" aria-busy={loading || undefined}>
          <table>
            <thead><tr>
              <th>时间</th><th>方向</th><th>标的</th><th>数量</th><th>成交价</th><th>成交额</th>
            </tr></thead>
            <tbody>{rows.map((trade) => <tr key={trade.tradeId} tabIndex={0}
              aria-label={`查看 ${visible ? trade.symbol : "成交"} 详情`}
              onClick={() => setSelected(trade)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setSelected(trade);
                }
              }}>
              <td data-label="时间">{formatShanghaiShortDateTime(trade.tradeDoneAt)}</td>
              <td data-label="方向"><span className="trade-side" data-side={visible ? trade.side : "unknown"}>
                {masked(visible, sideLabel[trade.side])}</span></td>
              <td className="trade-symbol" data-label="标的">{masked(visible, trade.symbol)}</td>
              <td data-label="数量">{masked(visible, formatAssetQuantity(trade.quantity))}</td>
              <td data-label="成交价"><AssetFinancialValue>{masked(visible, formatAssetQuantity(trade.price))}</AssetFinancialValue></td>
              <td data-label="成交额"><AssetFinancialValue unit={trade.currency}>{masked(visible, formatAssetQuantity(trade.amount))}</AssetFinancialValue></td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="trade-records__footer">
          <small>{loading ? "正在更新…" : `第 ${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} 笔，共 ${total} 笔`}</small>
          {pageCount > 1 && <div className="trade-records__pager">
            <VibeButton type="button" variant="outline" size="compact" disabled={offset === 0 || loading}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
              <VibeIcon name="arrow-left" />上一页
            </VibeButton>
            <span>{page} / {pageCount}</span>
            <VibeButton type="button" variant="outline" size="compact" disabled={page >= pageCount || loading}
              onClick={() => setOffset(offset + PAGE_SIZE)}>
              下一页<VibeIcon name="arrow-right" />
            </VibeButton>
          </div>}
        </div>
      </>}

    {selected && <VibeDialog title="成交详情" titleId="longbridge-trade-detail-title"
      onClose={() => setSelected(null)}
      actions={<>
        {held && onSymbol && <VibeButton type="button" variant="outline" disabled={!canOpenSymbol}
          title={!canOpenSymbol ? (!visible ? "显示敏感信息后可查看" : "该标的不支持查看 K 线") : undefined}
          onClick={() => { onSymbol(selected.symbol); setSelected(null); }}>查看本资产</VibeButton>}
        <VibeButton type="button" onClick={() => setSelected(null)}>关闭</VibeButton>
      </>}>
      <dl className="trade-detail">
        <div><dt>成交时间</dt><dd>{masked(visible, detailTime.format(new Date(selected.tradeDoneAt)).replace(/\//g, "-"))}</dd></div>
        <div><dt>方向</dt><dd>{masked(visible, sideLabel[selected.side])}</dd></div>
        <div><dt>标的</dt><dd>{masked(visible, selected.symbol)}</dd></div>
        <div><dt>数量</dt><dd>{masked(visible, formatAssetQuantity(selected.quantity))}</dd></div>
        <div><dt>成交价</dt><dd><AssetFinancialValue unit={selected.currency}>{masked(visible, formatAssetQuantity(selected.price))}</AssetFinancialValue></dd></div>
        <div><dt>成交额</dt><dd><AssetFinancialValue unit={selected.currency}>{masked(visible, formatAssetQuantity(selected.amount))}</AssetFinancialValue></dd></div>
        <div><dt>市场交易日</dt><dd>{masked(visible, selected.marketDay)}</dd></div>
        <div className="trade-detail__identifier"><dt>订单编号</dt><dd>{masked(visible, selected.orderId ?? "—")}</dd></div>
        <div className="trade-detail__identifier"><dt>成交编号</dt><dd>{masked(visible, selected.tradeId)}</dd></div>
      </dl>
    </VibeDialog>}
  </section>;
}
