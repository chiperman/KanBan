import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from "@ui-sdk/react/slider";
import { decimalAdd, decimalCompare, decimalDivide, decimalMultiply, decimalToFixed } from "@/domain/decimal";
import type { Reading } from "@/shared/assistant";
import { periodAmount } from "../investment-books/period-values";
import { VibeButton } from "../vibe/vibe-button";
import { VibeDisclosure } from "../vibe/vibe-disclosure";
import { VibeSegmentedControl } from "../vibe/vibe-segmented-control";
import { describe, type Accounts, type Query } from "./selection";

const reasons = {
  "missing-price": "部分持仓暂无可靠报价，未按零估值",
  empty: "此范围暂无数据", "missing-rate": "缺少折算汇率", stale: "快照尚未更新至今天",
  incomplete: "缺少完整快照或估值", unassigned: "有未归属的记录", "funding-rate": "资金进出缺少汇率",
  opening: "尚未设置期初", "before-opening": "区间早于期初", scope: "计入范围待核对",
  "join-funding": "纳入日资金待核对", erased: "估值已移除", valuation: "缺少估值",
};

export function asQuery(reading: Reading): Query {
  return { selection: reading.selection, kind: reading.result.kind };
}

function rows({ selection, result: r }: Reading) {
  const amount = (value: string | null) => value === null ? "—" : periodAmount(value, selection.currency);
  const values: [string, string][] = [[r.kind === "scenario" ? "试算前" : "总资产", amount(r.total)]];
  if (r.kind === "scenario") {
    values.push(["试算后", amount(r.after)], ["资产变化", amount(r.impact)],
      ["组合变化", r.impactPercent === null ? "—" : r.impactPercent + "%"],
      ["持仓市值", amount(r.position)], ["数量", r.quantity ?? "—"], ["折算单价", r.price ?? "—"]);
  } else if (r.kind === "performance") {
    values.push(["区间收益", amount(r.profit)], ["收益率", r.returnRatio === null ? "—" : periodAmount(r.returnRatio)],
      ["净入金", amount(r.net)], ["范围调整", amount(r.scopeAdjustment)]);
  } else if (r.kind === "trend") values.push(["起始资产", amount(r.opening)]);
  return values;
}

export function Summary({ reading }: { reading: Reading }) {
  return <dl className="aa-data">{rows(reading).map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function Evidence({ reading, accounts }: { reading: Reading; accounts: Accounts }) {
  const r = reading.result;
  return <>
    {r.kind !== "scenario" && r.issue && <p role="status">{reasons[r.issue]}，请核对数据后重新查询。</p>}
    <VibeDisclosure className="ap-evidence" summary="数据依据">
      <p>{describe(asQuery(reading), accounts)}（上海）</p>
      <Summary reading={reading} />
      <p>{r.kind === "trend" ? "历史快照，缺失数据不补零。" :
        r.kind === "performance" ? "账本收益扣除资金进出及范围调整。" :
          "工作台账户快照，按来源总额折算。"}</p>
    </VibeDisclosure>
  </>;
}

type Scenario = Extract<Reading["result"], { kind: "scenario" }>;

// 滑动只使用本轮市值快照。追问重新交给服务端查询，不把本机结果当作下一轮输入。
function projection(r: Scenario, percent: number) {
  const raw = decimalMultiply(r.position, decimalDivide(percent.toFixed(4), "100"));
  return {
    total: decimalToFixed(decimalAdd(r.total, raw), 2),
    impact: decimalToFixed(raw, 2),
    ratio: decimalCompare(r.total, "0") === 0 ? "—" :
      decimalToFixed(decimalMultiply(decimalDivide(raw, r.total), "100"), 2) + "%",
  };
}

export type Chart = "chart" | "table";
export type View = { chart: Chart; percent?: number };
type Props = {
  reading: Reading;
  view: View;
  change(next: View): void;
  follow(query: Query): void;
};

function Bars({ values, reading }: { values: [string, string | null][]; reading: Reading }) {
  const max = values.reduce((m, [, v]) => Math.max(m, Math.abs(Number(v))), 0);
  return <div className="aa-bars">{values.map(([label, value], i) =>
    <div key={i} className="ap-row">
      <span>{label}</span>
      <span className="ap-bar" aria-hidden="true"><i style={{ width: (max > 0 ? Math.abs(Number(value)) / max * 100 : 0) + "%" }} /></span>
      <span>{value === null ? "—" : periodAmount(value, reading.selection.currency)}</span>
    </div>)}</div>;
}

export function Analysis({ reading, view, change, follow }: Props) {
  const { selection, result: r } = reading;
  const trial = selection.trial;
  const table = view.chart === "table";
  if (r.kind === "scenario" && trial) {
    const percent = view.percent ?? r.changePercent;
    const p = projection(r, percent);
    const query = { ...asQuery(reading), selection: { ...selection, trial: { ...trial, changePercent: percent } } };
    return <section className="aa-stack">
      <div className="ap-figures" aria-live="polite">
        <div>试算后总资产<strong>{periodAmount(p.total, selection.currency)}</strong></div>
        <div>资产变化<strong>{periodAmount(p.impact, selection.currency, true)}</strong></div>
        <div>组合变化<strong>{p.ratio}</strong></div>
      </div>
      <div className="ap-row">
        <b>{trial.symbol} 涨跌幅　{percent}%</b>
        <VibeButton variant="text" size="compact" onClick={() => change({ ...view, percent: r.changePercent })}>还原</VibeButton>
      </div>
      <Slider className="ap-slider" min={-100} max={Math.max(100, r.changePercent)} step={1}
        value={percent} format={n => n + "%"} onValueChange={percent => change({ ...view, percent })}>
        <SliderControl><SliderTrack><SliderIndicator /><SliderThumb aria-label="试算涨跌幅" /></SliderTrack></SliderControl>
      </Slider>
      <ChartSwitch view={view} change={change} />
      {table ? <p>{r.total} ＋ {r.position} × {percent}% ≈ {p.total} {selection.currency}</p> :
        <Bars reading={reading} values={[["试算前", r.total], ["当前试算", p.total]]} />}
      <small>仅改变标的价格，数量和其他资产不变。不会写入账本。</small>
      <VibeButton onClick={() => follow(query)}>按当前条件追问</VibeButton>
    </section>;
  }
  const values: [string, string | null][] = r.kind === "trend" ? r.points.map(v => [v.day, v.amount ?? null]) :
    r.kind === "holdings" ? r.positions.map(v => [v.symbol ?? "未标明代码", v.value]) : [];
  if (!values.length) return <Summary reading={reading} />;
  return <>
    <ChartSwitch view={view} change={change} />
    {!table ? <Bars values={values} reading={reading} /> :
      <table><thead><tr><th>{r.kind === "trend" ? "日期" : "持仓"}</th>
        {r.kind === "holdings" && <><th>数量</th><th>折算单价</th></>}<th>金额</th></tr></thead>
        <tbody>{values.map(([k, v], i) => <tr key={i}><td>{k}</td>
          {r.kind === "holdings" && <><td>{r.positions[i].quantity ?? "—"}</td><td>{r.positions[i].price ?? "—"}</td></>}
          <td>{v === null ? "—" : periodAmount(v, selection.currency)}</td></tr>)}</tbody></table>}
  </>;
}

function ChartSwitch({ view, change }: Pick<Props, "view" | "change">) {
  return <VibeSegmentedControl label="图表显示" value={view.chart} onValueChange={chart => change({ ...view, chart })}
    options={[{ value: "chart", label: "图表" }, { value: "table", label: "明细" }]} />;
}
