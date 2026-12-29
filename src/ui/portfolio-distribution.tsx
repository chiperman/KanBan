import { VibeIcon } from "./vibe/vibe-icon";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { ChangeExplanation } from "./daily-overview/snapshots";
import { amount } from "./daily-overview/presentation";
import { signedAmount } from "./signed-amount";
import { useRouter } from "next/navigation";
import { Input } from "@ui-sdk/react/input";
import { usePortfolioNavigation } from "./portfolio-navigation-context";
import { accountHref } from "./portfolio-navigation";
import { profitDirection, type ProfitColorScheme } from "./profit-color-scheme";
import { useMemo, useRef, useState } from "react";
import { decimalAdd, decimalCompare, decimalDivide, decimalMultiply, decimalToFixed } from "@/domain/decimal";
import type { TotalValuation } from "@/domain/valuation";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { SourceSymbol, sourceSymbol } from "./source-symbol";
import { AssetFinancialValue } from "./asset-financial-value";
import { VibeChart } from "./vibe/vibe-chart";
import { VibeDialog } from "./vibe/vibe-dialog";
import { VibeButton } from "./vibe/vibe-button";

export function sharesOf(valuation: TotalValuation, sources: WorkbenchSource[]) {
  const { groups, incomplete } = valuation;
  const total = decimalAdd("0", ...groups.map(row => row.amount));
  if (incomplete || valuation.missingConversion || decimalCompare(total, "0") <= 0 || groups.some(row => decimalCompare(row.amount, "0") < 0)) return [];
  const tones = new Map(sources.map(source => [source.id, sourceSymbol(source).tone]));
  return groups.map(row => {
    const percent = decimalMultiply(decimalDivide(row.amount, total), "100");
    return { ...row, tone: tones.get(row.key), percent: Number(percent), labelPercent: decimalCompare(percent, "0") > 0 && decimalCompare(percent, "0.05") < 0 ? "<0.1%" : decimalToFixed(percent, 1) + "%" };
  });
}

type Shares = ReturnType<typeof sharesOf>;

export function useShareHighlight(shares: Shares) {
  const [key, setKey] = useState<string | null>(null);
  return {
    onHighlight: setKey,
    active: shares.find(row => row.key === key),
    handlers(id: string) {
      const highlight = () => setKey(id);
      const clear = () => setKey(current => current === id ? null : current);
      return { onPointerEnter: highlight, onPointerLeave: clear, onFocus: highlight, onBlur: clear };
    },
  };
}

export function PortfolioBar({ shares, highlight }: {
  shares: Shares;
  highlight: ReturnType<typeof useShareHighlight>;
}) {
  const { active, handlers } = highlight;
  return (
    <div className="portfolio-bar" aria-hidden="true">
      {shares.map(row => (
        <i key={row.key} data-source-tone={row.tone} style={{ flexGrow: row.percent }}
          data-dimmed={active && row !== active ? true : undefined}
          {...handlers(row.key)} />
      ))}
      {active && <span>{active.label} · {active.labelPercent}</span>}
    </div>
  );
}

const OTHERS = "other-sources";

function distributionSummary(shares: Shares) {
  if (shares.length <= 5) return shares;
  const tail = shares.slice(4);
  const percent = tail.reduce((n, row) => n + row.percent, 0);
  return [...shares.slice(0, 4), {
    key: OTHERS, label: "其他账户", amount: decimalAdd(...tail.map(item => item.amount)),
    percent, labelPercent: percent > 0 && percent < .05 ? "<0.1%" : percent.toFixed(1) + "%", tone: "manual",
  }];
}

export function PortfolioDistribution({
  valuation, sources, visible, demo, explanation, changeLabel, currency, endDay, historicalDay,
  from, initialOthers, profitColorScheme,
}: {
  currency: string; endDay: string; historicalDay?: string;
  from: string; initialOthers: boolean; profitColorScheme: ProfitColorScheme;
  explanation: ChangeExplanation; changeLabel: string;
  sources: WorkbenchSource[]; valuation: TotalValuation; visible: boolean; demo: boolean;
}) {
  const router = useRouter();
  const navigate = usePortfolioNavigation();
  const shares = useMemo(() => visible
    ? sharesOf(valuation, sources).sort((a, b) => decimalCompare(b.amount, a.amount))
    : [], [visible, valuation, sources]);
  const summary = useMemo(() => distributionSummary(shares), [shares]);
  const [others, setOthers] = useState(initialOthers);
  const [query, setQuery] = useState("");
  const [sample, setSample] = useState<string>();
  const rows = useRef<HTMLDivElement>(null);
  const otherMode = others && shares.length > 5;
  const group = otherMode ? shares.slice(4) : summary;
  const { active, handlers, onHighlight } = useShareHighlight(group);
  const accounts = new Map(sources.map(source => [source.id, source]));
  const changes = new Map(explanation?.rows.map(row => [row.key, row.delta]));
  if (explanation && shares.length > 5) {
    const tail = shares.slice(4).map(row => changes.get(row.key));
    if (tail.every(value => value != null)) changes.set(OTHERS, decimalAdd(...tail));
  }
  const label = (row: Pick<Shares[number], "key" | "label">) => {
    const source = accounts.get(row.key);
    return source && !historicalDay ? assetSourceDisplayName(source) : row.label;
  };
  // 遮罩下不保留按金额排序或分组的结果，历史页也不加入当天不存在的账户。
  const masked = !visible ? (historicalDay
    ? valuation.groups.map(({ key, label }) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label, "zh-CN"))
    : sources.map(source => ({ key: source.id, label: assetSourceDisplayName(source) }))) : null;
  const items = masked?.map(row => ({...row, value: null})) ?? (otherMode && query ? group.filter(row =>
    label(row).toLowerCase().includes(query.trim().toLowerCase())) : group).map(row => ({ ...row, value: row }));
  const sampleRow = shares.find(row => row.key === sample);
  function toggleGroup(open: boolean) {
    setOthers(open);
    setQuery("");
    onHighlight(null);
    requestAnimationFrame(() => {
      const list = rows.current;
      if (!list) return;
      list.scrollTop = 0;
      list.querySelector<HTMLElement>(open ? "button" : "[data-others]")?.focus({ preventScroll: true });
    });
  }
  function choose(id: string) {
    if (id === OTHERS) return toggleGroup(true);
    if (demo) return setSample(id);
    const href = accountHref(id, from + (otherMode ? "&others=1" : "") + "#distribution", historicalDay);
    if (!navigate?.(href)) router.push(href);
  }
  return <section className="portfolio-distribution" id="distribution">
    <header>
      <h2>{otherMode ? "其他账户" : "资产分布"}</h2>
      {historicalDay && historicalDay !== endDay && <small className="trend-readout">参考快照 · {historicalDay}</small>}
      {otherMode && <>
        {group.length > 5 && <Input type="search" className="vibe-field__input" aria-label="搜索其他账户"
          placeholder="搜索其他账户" value={query} onChange={event => setQuery(event.target.value)} />}
        <VibeButton type="button" variant="text" size="compact" onClick={() => toggleGroup(false)}>
          <VibeIcon name="arrow-left" />返回全部账户
        </VibeButton>
      </>}
    </header>
    {visible && !shares.length ? <p>{valuation.incomplete || valuation.missingConversion ? "估值不完整，暂不计算占比" : "暂无可展示的资产占比"}</p> : <>
      {!visible ? <div className="vibe-chart distribution-hidden"><span>金额已隐藏</span></div> :
      <VibeChart slices={summary} activeKey={otherMode ? OTHERS : active?.key}
        onHighlight={key => !otherMode && onHighlight(key)}
        onSelect={id => otherMode && id === OTHERS ? toggleGroup(false) : choose(id)}>
        <strong>{active?.labelPercent ?? (otherMode ? group.length : shares.length)}</strong>
        <small>{active ? label(active) : otherMode ? "其他账户" : "账户"}</small>
      </VibeChart>}
      <div className="distribution-list">
        <div className="distribution-line distribution-labels">
          <span>账户</span><span>余额</span><span>占比</span><span>{changeLabel}</span>
        </div>
        <div ref={rows} className="distribution-scroll" onKeyDown={event => {
          if (event.key === "Escape" && otherMode) {
            event.stopPropagation();
            toggleGroup(false);
          }
        }}>
          {items.map(row => {
            const source = accounts.get(row.key);
            const { value } = row;
            const delta = visible ? changes.get(row.key) : undefined;
            return <VibeButton key={row.key} type="button" variant="text"
              className="distribution-line" hint={label(row)} data-others={row.key === OTHERS || undefined}
              data-highlighted={active?.key === row.key || undefined} disabled={demo && !visible} onClick={() => choose(row.key)} {...handlers(row.key)}>
              <span className="distribution-name">
                {value && <i data-source-tone={value.tone} />}{source && <SourceSymbol source={source} />}
                <span data-hint-overflow>{label(row)}</span>
                {row.key === OTHERS && <>
                  <span className="source-stack">{shares.slice(4, 7).map(item => {
                    const itemSource = accounts.get(item.key);
                    return itemSource && <SourceSymbol source={itemSource} key={item.key} />;
                  })}</span>
                  <small>{shares.length - 4} 个</small>
                </>}
              </span>
              <AssetFinancialValue>{value ? amount(value.amount) : "••••••"}</AssetFinancialValue>
              <AssetFinancialValue>{value?.labelPercent ?? "••••••"}</AssetFinancialValue>
              <span className="asset-financial-number profit-color-value" data-profit-color-scheme={profitColorScheme}
                data-profit-direction={delta == null ? undefined : profitDirection(delta)}>
                {!visible ? "••••••" : delta == null ? "—" : signedAmount(delta, amount)}
              </span>
              <VibeIcon name="arrow-right" still />
            </VibeButton>;
          })}
          {!items.length && <p>没有匹配的账户</p>}
        </div>
      </div>
      {demo && sampleRow && <VibeDialog title={sampleRow.label} titleId="distribution-detail"
        onClose={() => setSample(undefined)}
        actions={<VibeButton type="button" onClick={() => setSample(undefined)}>关闭</VibeButton>}>
        <p>{historicalDay ?? endDay}　<AssetFinancialValue unit={currency}>{amount(sampleRow.amount)}</AssetFinancialValue></p>
        <p>资产占比　<AssetFinancialValue>{sampleRow.labelPercent}</AssetFinancialValue></p>
      </VibeDialog>}
    </>}
  </section>;
}
