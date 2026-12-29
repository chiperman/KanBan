import { accountKind } from "@/domain/asset-source-kinds";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { SourceSymbol } from "@/ui/source-symbol";
import { VibeIcon } from "@/ui/vibe/vibe-icon";

import type { ProviderSelectionId } from "./shared";

export function SourceChooseStep({
  providerOptions,
  accountCounts,
  chooseProvider,
}: {
  providerOptions: { id: ProviderSelectionId; label: string }[];
  accountCounts: Record<string, number>;
  chooseProvider(id: ProviderSelectionId): void;
}) {
  return (
    <ul className="source-provider-list" aria-label="账户类型">
      {providerOptions.map(({ id, label }) => {
        const count = id === "evm"
          ? (accountCounts["evm-watch-ethereum"] ?? 0) + (accountCounts["evm-watch-bsc"] ?? 0)
          : accountCounts[id];
        return (
          <li key={id}>
            <VibeButton
              id={`account-choice-${id}`}
              className="source-provider-button"
              onClick={() => chooseProvider(id)}
              type="button"
              variant="text"
              wrap
              aria-describedby={count ? `connected-${id}` : undefined}
            >
              {id === "manual" || id === "evm"
                ? <VibeIcon name={id === "manual" ? "list" : "holdings"} still />
                : <SourceSymbol source={{ kind: accountKind(id) }} />}
              <span>{id === "longbridge" ? "长桥" : label}</span>
              {!!count && <small id={`connected-${id}`} aria-hidden="true">已连接 {count} 个</small>}
              <VibeIcon name="chevron" still />
            </VibeButton>
          </li>
        );
      })}
    </ul>
  );
}
