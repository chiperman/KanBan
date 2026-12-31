import { daysForTrendRange } from "@/domain/daily-trend-observations";

export function SourceCoverage({ currentDay, recorded }: { currentDay: string; recorded: string[] | null }) {
  if (!recorded) return <span>待核实</span>;
  const days = daysForTrendRange("30d", currentDay);
  return <div className="source-coverage">
    <div className="source-coverage__days" aria-hidden="true">
      {days.map(day => <i key={day} data-recorded={recorded.includes(day)} />)}
    </div>
    <small>{recorded.length} / {days.length} 天</small>
  </div>;
}
