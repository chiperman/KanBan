export type ChartMetric = "assets" | "profit" | "return";
export type ChartLine = {
  label: string;
  values: (string | null)[];
};
export type AssistantChart = {
  startDay: string;
  endDay: string;
  metric: ChartMetric;
  currency: string;
  days: string[];
  lines: ChartLine[];
  carried: number;
  basis: string;
  issue?: string;
};
