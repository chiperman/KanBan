import { ReferenceLine, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { useState } from "react";
import { useNarrowViewport } from "../vibe/use-narrow-viewport";
import { useTrendEntrance } from "../trend-entrance";
import { money, original, simulate, snapshot } from "./sample";

const values = [
  98000, 98400, 98170, 98730, 98810, 98530, 98700, 98390, 98990, 98890,
  99210, 99740, 99600, 99730, 99110, 98940, 99330, 99280, 99770, 99400,
  99590, 99870, 99630, 100360, 100290, 100710, 100610, 100100, 99680, 100000,
].map((amount, index) => ({ amount, date: index < 2 ? "11/" + (29 + index) : "12/" + (index - 1) }));

const sample = simulate(original);

export function Overview() {
  // 用固定刻度和 SVG 文本避免 Recharts 为自动排版把最后一次测量的值留在 body。
  const dates = useNarrowViewport() ? [0, 14, 29] : [0, 7, 14, 21, 29];
  const [measured, setMeasured] = useState(false);
  const entrance = useTrendEntrance("assistant-demo", measured);
  return <main className="ap-overview">
    <div className="ap-figures">
      <div>总资产 · USD<strong>{money(sample.base)}</strong></div>
      <div>今日变化<strong>+$320</strong></div>
      <div>区间变化<strong>+$2,000</strong></div>
    </div>
    <div className="ap-row"><h2>资产走势</h2><small>近 30 天　·　模拟数据</small></div>
    <div className="trend-entrance ap-trend" {...entrance}>
      <ResponsiveContainer width="100%" height="100%" onResize={(width, height) => {
        if (width > 0 && height > 0) setMeasured(true);
      }}>
        <LineChart data={values} margin={{ top: 24, right: 24, bottom: 8 }}>
          {[98000, 99000, 100000, 101000].map(y =>
            <ReferenceLine key={y} y={y} stroke="var(--line)" strokeDasharray="3 4" />)}
          <YAxis axisLine={false} tickLine={false} domain={[98000, 101000]} tickCount={4} interval={0} width={72}
            tick={({ x, y, payload }) => <text x={x} y={y} textAnchor="end" dominantBaseline="middle"
              fill="var(--secondary)">{payload.value.toLocaleString("en-US")}</text>} />
          <XAxis dataKey="date" axisLine={false} tickLine={false} interval={0} ticks={dates.map(index => values[index].date)}
            tick={({ x, y, payload }) => <text x={x} y={y} textAnchor="middle" dominantBaseline="hanging"
              fill="var(--secondary)">{payload.value}</text>} />
          <Line type="linear" dataKey="amount" stroke="var(--primary)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
    <h2>资产分布</h2>
    <dl className="ap-assets">
      {Object.entries({ NVDA: sample.holding, 其他股票: snapshot.otherStocks, 现金: snapshot.cash }).map(([name, value]) =>
        <div key={name} className="ap-row"><dt>{name}</dt><dd>{money(value)}</dd><dd>{value / sample.base * 100}%</dd></div>)}
    </dl>
  </main>;
}
