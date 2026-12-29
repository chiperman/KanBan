"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AssistantChart } from "@/domain/assistant-chart";

const scale = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });

export function TrendPlot({ chart, read, colors, unit }: {
  chart: AssistantChart;
  read: (amount: string | null | undefined) => string;
  colors: string[];
  unit: string;
}) {
  const { lines, days, metric } = chart;
  const data = days.map((day, index) => ({
    day,
    at: Date.parse(day),
    ...Object.fromEntries(
      lines.map((line, i) => ["line" + i, line.values[index] === null ? null : Number(line.values[index])]),
    ),
  }));
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <LineChart data={data} margin={{ top: 12, right: 14, bottom: 2, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4" />
        <XAxis
          dataKey="at"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          minTickGap={22}
          tickFormatter={(value) => new Date(Number(value)).toISOString().slice(5, 10)}
          axisLine={false}
          tickLine={false}
          stroke="var(--secondary)"
        />
        <YAxis
          width={58}
          domain={["auto", "auto"]}
          tickCount={4}
          tickFormatter={(value) => scale.format(value) + (metric === "return" ? "%" : "")}
          axisLine={false}
          tickLine={false}
          stroke="var(--secondary)"
        />
        <Tooltip
          content={({ active, label }) => {
            const item = data.findIndex((row) => row.at === Number(label));
            if (!active || item < 0) return null;
            return (
              <div className="assistant-chart-tip">
                {days[item]}
                {unit}
                {lines.map((line) => (
                  <div className="assistant-row" key={line.label}>
                    <span>{line.label}</span>
                    <strong>{read(line.values[item])}</strong>
                  </div>
                ))}
              </div>
            );
          }}
        />
        {lines.map((line, i) => (
          <Line
            key={line.label}
            dataKey={"line" + i}
            name={line.label}
            type="linear"
            connectNulls={false}
            stroke={colors[i]}
            strokeDasharray={i === 2 ? "4 3" : undefined}
            strokeWidth={2}
            dot={days.length < 15 || line.values.some((value) => value === null) ? { r: 2, strokeWidth: 1 } : false}
            activeDot={{ r: 3 }}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
