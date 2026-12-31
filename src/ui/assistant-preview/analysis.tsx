import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from "@ui-sdk/react/slider";
import { VibeButton } from "../vibe/vibe-button";
import { VibeSelect } from "../vibe/vibe-field";
import { VibeSegmentedControl } from "../vibe/vibe-segmented-control";
import { DEFAULT_PROFIT_COLOR_SCHEME } from "../profit-color-scheme";
import { drops, money, original, scopes, simulate, snapshot, type Scenario, type Trial } from "./sample";

export type Chart = "composition" | "sensitivity";
type Controls = {
  trial: Trial;
  change(next: Partial<Scenario>): void;
};

export function Scope({ trial, change, location }: Controls & { location: string }) {
  return <VibeSelect fieldId={location} label="试算范围" hideLabel variant="compact"
    options={scopes} value={trial.scope} onValueChange={scope => change({ scope })} />;
}

export function Loss({ trial, amount = false }: { trial: Trial; amount?: boolean }) {
  return <strong className="profit-color-value" data-profit-color-scheme={DEFAULT_PROFIT_COLOR_SCHEME}
    data-profit-direction={trial.loss ? "negative" : "neutral"}>
    {amount ? (trial.loss ? "−" : "") + money(trial.loss) : trial.rate}
  </strong>;
}

function Composition({ trial }: { trial: Trial }) {
  const rows = [
    { label: "试算前", stock: trial.holding, loss: 0 },
    { label: "当前试算", stock: trial.remaining, loss: trial.loss },
  ];
  return <>
    <div className="ap-legend">
      <span>NVDA</span><span>其余资产</span><span>减少</span>
    </div>
    {rows.map(({ label, stock, loss }) =>
      <div key={label}>
        <div className="ap-row"><span>{label}</span><b>{money(trial.base - loss)}</b></div>
        <div className="ap-strip" role="img"
          aria-label={`${label}，NVDA ${money(stock)}，其余资产 ${money(trial.other)}，减少 ${money(loss)}`}>
          <i style={{ width: stock / trial.base * 100 + "%" }} />
          <i style={{ width: trial.other / trial.base * 100 + "%" }} />
          <i style={{ width: loss / trial.base * 100 + "%" }} />
        </div>
      </div>)}
  </>;
}

function Sensitivity({ trial, change }: Controls) {
  return <div className="ap-comparison" aria-label="各档跌幅下的总资产">
    {drops.map(drop => {
      const result = simulate({ scope: trial.scope, drop });
      return <VibeButton size="compact" variant="text" key={drop} aria-pressed={drop === trial.drop}
        onClick={() => change({ drop })}>
        <span>{drop}%</span>
        <span className="ap-bar"><i style={{ width: result.total / trial.base * 100 + "%" }} /></span>
        <span>{money(result.total)}</span>
      </VibeButton>;
    })}
  </div>;
}

export function Analysis({ trial, change, chart, setChart }: Controls & {
  chart: Chart;
  setChart(value: Chart): void;
}) {
  return <section className="ap-analysis" aria-label="持仓试算">
    <header className="ap-row ap-section">
      <h2>持仓试算</h2><small>12/28 16:00 · USD</small>
      <Scope location="analysis-scope" trial={trial} change={change} />
    </header>
    <div className="ap-figures" aria-live="polite" aria-atomic="true">
      <div>试算后总资产<strong>{money(trial.total)}</strong></div>
      <div>资产变化<Loss trial={trial} amount /></div>
      <div>组合变化<Loss trial={trial} /></div>
    </div>
    <div className="ap-row">
      <b>NVDA 跌幅　{trial.drop}%</b>
      <span>{money(snapshot.price)} → {money(trial.nextPrice)}</span>
      <VibeButton variant="text" size="compact" onClick={() => change({ drop: original.drop })}>还原跌幅</VibeButton>
    </div>
    <Slider className="ap-slider" min={0} max={40} step={10} value={trial.drop}
      format={value => value + "%"} onValueChange={drop => change({ drop })}>
      <SliderControl><SliderTrack><SliderIndicator /><SliderThumb aria-label="NVDA 跌幅" /></SliderTrack></SliderControl>
    </Slider>
    <div className="ap-row ap-ticks" aria-hidden="true">{drops.map(drop => <span key={drop}>{drop}%</span>)}</div>
    <div className="ap-row ap-chart-head">
      <VibeSegmentedControl label="图表" value={chart} onValueChange={setChart}
        options={[{ value: "composition", label: "资产构成" }, { value: "sensitivity", label: "跌幅对比" }]} />
      <VibeButton size="compact" onClick={() => change(original)}>还原原回答</VibeButton>
    </div>
    {chart === "composition" ? <Composition trial={trial} /> : <Sensitivity trial={trial} change={change} />}
    <p className="ap-formula">{trial.formula}</p>
    <div className="ap-row ap-basis"><h2>计算依据</h2><small>{snapshot.time}</small></div>
    <dl className="ap-details">
      <div><dt>持仓快照</dt><dd>NVDA　{snapshot.shares} 股</dd></div>
      <div><dt>模拟报价</dt><dd>{money(snapshot.price)} / 股</dd></div>
      <div><dt>当前范围</dt><dd>{trial.label}　{money(trial.base)}</dd></div>
      <div><dt>其余资产</dt><dd>{money(trial.other)}</dd></div>
    </dl>
    <small>只调整 NVDA 价格，其他资产保持不变。组合变化以{trial.label}的试算前总资产为基数，不计入正式收益。</small>
  </section>;
}
