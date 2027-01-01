import { SettingsDisclosure } from "./settings-disclosure";
import { accountHref } from "./portfolio-navigation";
import { SourceSymbol } from "./source-symbol";
import type { DailyAssetTrendObservation } from "@/server/ports";
import type { BookMember } from "@/domain/source-investment-book";
import { assetRefreshSource } from "@/server/workbench-pages";
import { DataHealthDiagnostics } from "@/ui/data-health-diagnostics";
import { buildHistoryCoverage, diagnoseSources, type DataHealthSource } from "@/ui/data-checks-model";
import { VibeEntityLink } from "@/ui/vibe/vibe-entity-link";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { AssetSourceRecoveryAction } from "@/ui/asset-source-recovery";

export function DataChecksSettings({ currentDay, history, members, sources, children }: {
  children: React.ReactNode;
  currentDay: string;
  history: DailyAssetTrendObservation[];
  members: BookMember[];
  sources: DataHealthSource[];
}) {
  const attention = diagnoseSources(sources);
  const disconnected = sources.filter(source => source.kind !== "manual" && source.lifecycle === "disconnected").length;
  const paused = sources.filter(source => source.kind === "manual" && source.lifecycle === "disconnected").length;
  const active = sources.length - disconnected - paused;
  const summary = !sources.length ? "暂无来源" : [
    attention.length ? `${attention.length} 个来源需关注` : active && `${active} 个来源正常`,
    disconnected && `${disconnected} 个来源已断开`,
    paused && `${paused} 个手工账户已停用`,
  ].filter(Boolean).join("，");
  const reasons = attention.flatMap(({ reasons }) => reasons);
  const tone = reasons.some(reason => reason.tone === "error")
    ? "error"
    : reasons.some(reason => reason.tone === "warning")
      ? "warning"
      : "muted";

  return (
    <div className="data-maintenance-section__content data-checks">
      <SettingsDisclosure
        id="source-checks-title"
        title="同步与估值"
        summary={attention.length ? <VibeStatusTag tone={tone}>{summary}</VibeStatusTag> : summary}
      >
        <VibeEntityLink href="/assets?picker=open">全部账户</VibeEntityLink>
        {attention.length > 0 ? (
          <ul className="data-checks__issues" aria-label="数据异常">
            {attention.map(({ name, reasons, source }) => (
              <li className="data-checks__issue" key={source.id}>
                <div className="data-checks__source-action">
                  <SourceSymbol source={source} />
                  <VibeEntityLink href={accountHref(source.id,"/settings?view=data#source-checks-title")}>{name}</VibeEntityLink>
                  {reasons.some(reason => reason.recovery)
                    ? <AssetSourceRecoveryAction source={assetRefreshSource(source)} /> : null}
                </div>
                <ul className="data-checks__issue-reasons">
                  {reasons.map(reason => (
                    <li key={`${reason.tone}:${reason.label}`}>
                      <p data-vibe-tone={reason.tone}>{reason.label}</p>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        ) : null}
        {children}
      </SettingsDisclosure>
      <DataHealthDiagnostics
        currentDay={currentDay}
        coverage={buildHistoryCoverage(history, sources, members)}
        sources={sources.map(({ id, kind, label, displayName }) => ({ id, kind, label, displayName }))}
      />
    </div>
  );
}
