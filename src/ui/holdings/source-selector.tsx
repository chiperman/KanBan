import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useState } from "react";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { decimalAdd } from "@/domain/decimal";
import type { TotalValuation } from "@/domain/valuation";
import { AssetFinancialValue } from "../asset-financial-value";
import { formatAssetAmount } from "../asset-price-display";
import { SourceSymbol } from "../source-symbol";
import { VibeButton, VibeButtonSurface } from "../vibe/vibe-button";
import { VibeCheckbox } from "../vibe/vibe-choice-control";
import { VibeSearchField } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { categories, categoryOf, share, type SourceCategory } from "./model";

export function SourceSelector({ sources, local, selected, totals, visible, initialOpen, onChange, onVisit }: {
  sources: WorkbenchSource[];
  local: { id: string; name: string }[];
  selected: string[];
  totals: Map<string, string>;
  visible: boolean;
  initialOpen: boolean;
  onChange(ids: string[]): void;
  onVisit(id: string): void;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [query, setQuery] = useState("");
  const filtered = sources.filter(row => assetSourceDisplayName(row).toLowerCase().includes(query.trim().toLowerCase()));
  const readOnly = local.filter(row => row.name.toLowerCase().includes(query.trim().toLowerCase()));
  const singleLocal = selected.length === 1 && local.find(row => selected.includes(row.id));
  const single = selected.length === 1 && sources.find(row => selected.includes(row.id));
  function changeOpen(value: boolean) {
    setOpen(value);
    if (!value) setQuery("");
  }
  return <Popover open={open} onOpenChange={changeOpen}>
    <PopoverTrigger render={<VibeButtonSurface variant="text" className="source-selector-trigger">
      <VibeIcon name="holdings" still /><span>{singleLocal ? singleLocal.name : single ? assetSourceDisplayName(single) : selected.length ? `已选 ${selected.length} 个账户` : "全部账户"}</span>
      <VibeIcon name="chevron" still />
    </VibeButtonSurface>} />
    <PopoverContent className="source-selector" aria-label="选择账户" side="bottom" align="end" sideOffset={8} collisionPadding={12}>
      <VibeSearchField fieldId="source-selector-query" hideLabel label="搜索账户" placeholder="搜索账户" value={query} onValueChange={setQuery} />
      <div className="slim-row"><small>{selected.length ? `已选 ${selected.length} 个账户` : `全部账户 · ${sources.length + local.length}`}</small>
        <VibeButton type="button" variant="text" size="compact" disabled={!selected.length} onClick={() => onChange([])}>清空筛选</VibeButton></div>
      <div className="source-options">
        {filtered.map(source => {
          const name = assetSourceDisplayName(source);
          const total = totals.get(source.id);
          return <div className="source-option" key={source.id}>
            <VibeCheckbox checked={selected.includes(source.id)} aria-label={`筛选 ${name}`}
              onCheckedChange={next => onChange(next ? [...selected, source.id] : selected.filter(id => id !== source.id))} />
            <VibeButton type="button" variant="text" onClick={() => {changeOpen(false); onVisit(source.id);}}>
              <SourceSymbol source={source} /><span className="source-option__name">{name}</span>
              <AssetFinancialValue>{!visible ? "••••••" : total == null ? "—" : formatAssetAmount(total)}</AssetFinancialValue>
              <VibeIcon name="arrow-right" />
            </VibeButton>
          </div>;
        })}
        {readOnly.map(({ id, name }) => <div className="source-option" key={id}>
          <VibeCheckbox checked={selected.includes(id)} aria-label={`筛选 ${name}`}
            onCheckedChange={next => onChange(next ? [...selected, id] : selected.filter(key => key !== id))} />
          <VibeButton type="button" variant="text" onClick={() => { changeOpen(false); onVisit(id); }}>
            <SourceSymbol source={{ kind: "plugin:tzzb" }} /><span className="source-option__name">{name}</span><small>原币</small><VibeIcon name="arrow-right" />
          </VibeButton>
        </div>)}
        {!filtered.length && !readOnly.length && <p className="slim-empty">{query.trim() ? "没有匹配的账户" : "暂无账户"}</p>}
      </div>
    </PopoverContent>
  </Popover>;
}

export function CategoryStrip({ selected, onChange, sources, valuation, visible }: {
  selected: SourceCategory | null;
  onChange(category: SourceCategory | null): void;
  sources: Pick<WorkbenchSource, "id" | "kind" | "portfolio">[];
  valuation: TotalValuation;
  visible: boolean;
}) {
  const [active, setActive] = useState<SourceCategory | null>(null);
  const types = new Map(sources.map(source => [source.id, categoryOf(source)]));
  const rows = categories.flatMap((category, index) => {
    if (!sources.some(row => categoryOf(row) === category)) return [];
    const entries = valuation.groups.filter(row => types.get(row.key) === category);
    const amount = entries.length ? decimalAdd(...entries.map(row => row.amount)) : null;
    const weight = visible && !valuation.incomplete && !valuation.missingConversion ? share(amount, valuation.amount) : null;
    return [{ category, amount, weight, index }];
  });
  if (!rows.length) return null;
  const current = rows.find(row => row.category === active);
  const buttons = rows.map(({category, weight, index}) => ({
    key: category, "aria-pressed": selected === category, "data-tone": index,
    "data-dim": (active || selected) && (active ?? selected) !== category || undefined,
    onPointerEnter: () => setActive(category), onPointerLeave: () => setActive(null),
    onFocus: () => setActive(category), onBlur: () => setActive(null),
    onClick: () => onChange(selected === category ? null : category), weight,
  }));
  return <div className="category-strip" role="group" aria-label="按投资分类筛选">
    {current && visible && current.amount != null && <div role="tooltip">{current.category} <AssetFinancialValue unit={valuation.currency}>{formatAssetAmount(current.amount)}</AssetFinancialValue></div>}
    {rows.every(row => row.weight) && <div className="category-strip__bar" aria-hidden="true">
      {buttons.map(({key, weight, ...props}) => <VibeButton key={key} type="button" variant="text" tabIndex={-1}
        style={{ flexGrow: weight?.width }} {...props}><i /></VibeButton>)}
    </div>}
    <div className="category-strip__legend">
      {buttons.map(({key, weight, ...props}) => <VibeButton key={key} type="button" variant="text" size="compact"
        {...props}><i />{key}{weight && <span>{weight.label}</span>}</VibeButton>)}
    </div>
  </div>;
}
