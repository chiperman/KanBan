import type {
  PluginCatalogStatus,
  PluginManagementStatus,
} from "@/domain/plugin-management";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeRadio, VibeRadioGroup } from "@/ui/vibe/vibe-radio";
import { VibeField } from "@/ui/vibe/vibe-field";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { useRef, useState, type ReactNode } from "react";

import { PluginCard } from "./plugin-card";
import type { Confirmation } from "./requests";

type PluginFilter = "all" | "bundled" | "community" | "external" | "installed";

export function PluginCatalogBrowser({
  status,
  toolbarActions,
  catalog,
  catalogError,
  checking,
  pending,
  blocked,
  demoMode,
  retry,
  setConfirmation,
  perform,
}: {
  status: PluginManagementStatus;
  toolbarActions: ReactNode;
  catalog: PluginCatalogStatus | null;
  catalogError: string;
  checking: boolean;
  pending: boolean;
  blocked: boolean;
  demoMode: boolean;
  retry(): void;
  setConfirmation(confirmation: Confirmation): void;
  perform(confirmation: Confirmation): Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PluginFilter>("all");
  const searchInput = useRef<HTMLInputElement>(null);
  const search = query.trim().toLowerCase();
  const hasFilters = Boolean(search) || filter !== "all";
  const installedById = new Map(status.installed.map((p) => [p.id, p]));
  const publishedById = new Map((catalog?.plugins ?? []).map((p) => [p.id, p]));
  const entries = new Map(publishedById);
  for (const p of status.installed) entries.set(p.id, p);
  const visible = [...entries.values()].filter(
    (p) =>
      (filter === "all" || (filter === "installed" && installedById.has(p.id)) ||
        (filter === "bundled" && p.channel === "bundled") ||
        (filter === "community" && p.channel === "community") ||
        (filter === "external" && p.channel !== "bundled" && p.channel !== "community")) &&
      `${p.label} ${p.id} ${p.summary} ${p.publisher}`.toLowerCase().includes(search),
  );
  const loading = checking || (!catalog && !catalogError);
  const resultCount = hasFilters ? `找到 ${visible.length} 个插件` : `共 ${visible.length} 个插件`;
  let emptyMessage: string | null;
  if (entries.size === 0) {
    emptyMessage = loading
      ? "正在获取插件目录…"
      : catalogError
        ? null
        : "目录中暂无插件。";
  } else if (filter === "installed") {
    emptyMessage = status.installed.length === 0
      ? "尚未安装插件。"
      : "已安装插件中没有匹配项。";
  } else {
    emptyMessage = "没有符合条件的插件。";
  }

  function clearFilters() {
    setQuery("");
    setFilter("all");
    searchInput.current?.focus();
  }

  return (
    <>
      {catalogError ? (
        <VibeNotice tone="info" role="status">
          {catalogError}{" "}
          {catalog
            ? "已保留上次目录，已安装插件仍可管理。"
            : "已安装插件仍可管理，也可以从 GitHub 安装或导入本地插件包。"}
          <VibeButton disabled={checking || demoMode} variant="text" onClick={retry}>
            {checking ? "正在重试…" : "重新读取"}
          </VibeButton>
        </VibeNotice>
      ) : null}
      {catalog?.notice ? <VibeNotice tone="info" role="status">{catalog.notice}</VibeNotice> : null}
      <div className="plugin-marketplace__toolbar">
        <div className="plugin-marketplace__toolbar-row">
          <VibeField
            ref={searchInput}
            fieldId="plugin-marketplace-search"
            label="搜索插件"
            aria-label="搜索插件"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="搜索插件名称、用途或开发者"
          />
          {toolbarActions}
        </div>
        <div className="plugin-marketplace__toolbar-row">
          <VibeRadioGroup<PluginFilter> label="筛选插件" className="plugin-marketplace__actions plugin-marketplace__filters" value={filter} onValueChange={setFilter}>
            {([
              ["all", "全部插件"],
              ["bundled", "官方集成"],
              ["community", "社区收录"],
              ["external", "外部插件"],
              ["installed", `已安装 ${status.installed.length}`],
            ] as const).map(([value, label]) => (
              <VibeRadio key={value} value={value} variant="text" checkedVariant="outline" size="compact">{label}</VibeRadio>
            ))}
          </VibeRadioGroup>
          {visible.length > 0 ? (
            <p className="plugin-marketplace__result-count" role="status">
              {checking ? "正在刷新目录" : resultCount}
            </p>
          ) : null}
        </div>
      </div>
      {visible.length > 0 ? (
        <>
          <div className="plugin-marketplace__grid" aria-busy={pending || checking}>
            {visible.map((p) => (
              <PluginCard
                key={p.id}
                p={p}
                installed={installedById.get(p.id)}
                published={publishedById.get(p.id)}
                demoMode={demoMode}
                blocked={blocked}
                setConfirmation={setConfirmation}
                perform={perform}
              />
            ))}
          </div>
        </>
      ) : emptyMessage ? (
        <div className="empty-state">
          <p role="status">{emptyMessage}</p>
          {hasFilters && entries.size > 0 ? (
            <VibeButton onClick={clearFilters}>清除筛选</VibeButton>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
