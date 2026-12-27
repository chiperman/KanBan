import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { SourceSymbol } from "@/ui/source-symbol";
import { VibeIcon } from "@/ui/vibe/vibe-icon";

import type { ProviderSelectionId } from "./shared";

export function SourceChooseStep({
  providerOptions,
  chooseProvider,
  leaveFlow,
}: {
  providerOptions: { id: ProviderSelectionId; label: string }[];
  chooseProvider(id: ProviderSelectionId): void;
  leaveFlow(): void;
}) {
  return (
    <section aria-labelledby="source-flow-choose-title" className="asset-source-flow__panel">
      <h2 id="source-flow-choose-title" tabIndex={-1}>选择来源类型</h2>
      <div aria-label="来源类型" className="source-provider-list" role="group">
        {providerOptions.map((description) => (
          <VibeButton
            className="source-provider-button"
            key={description.id}
            onClick={() => chooseProvider(description.id)}
            type="button"
            variant="outline"
          >
            <span className="portfolio-source-name">
              {description.id === "evm" ? <VibeIcon name="holdings" still /> :
                <SourceSymbol source={{ kind: description.id === "ethereum" || description.id === "bsc"
                  ? `evm-watch-${description.id}` : description.id }} />}
              {description.label}
            </span>
            <VibeIcon name="arrow-right" />
          </VibeButton>
        ))}
      </div>
      <VibeLink href="/settings?view=plugins" variant="text">
        浏览官方集成
      </VibeLink>
      <VibeButton onClick={leaveFlow} type="button" variant="text">
        取消
      </VibeButton>
    </section>
  );
}
