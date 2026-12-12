"use client";

import { sourceSyncStatus, sourceSummaryStatus } from "@/ui/asset-source-status";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import type { AssetSourceView } from "./types";

export function AssetSourceHeader({ source }: { source: AssetSourceView }) {
  if (source.kind === "manual") return null;
  const sourceState = sourceSummaryStatus(source);
  return (
    <header className="asset-source-head">
      <div className="asset-source-head-actions">
        <VibeStatusTag
          className={`source-live-state ${source.sync.status}`}
          tone={sourceState.tone}
          title={source.kind === "longbridge" ? sourceSyncStatus(source)?.label : undefined}
        >
          {sourceState.label}
        </VibeStatusTag>
      </div>
    </header>
  );
}
