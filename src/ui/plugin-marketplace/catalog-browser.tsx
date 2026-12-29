import type { TzzbEntry } from "@/shared/tzzb-preview";
import type {
  PluginCatalogStatus,
  PluginManagementStatus,
} from "@/domain/plugin-management";
import { useNarrowViewport } from "@/ui/vibe/use-narrow-viewport";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeSearchField, VibeSelect } from "@/ui/vibe/vibe-field";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { useEffect, useRef, useState } from "react";

import { catalogEntries, filterEntries, type PluginFilter } from "./catalog-entries";
import { PluginChoice, PluginDetail } from "./plugin-detail";
import type { Confirmation } from "./requests";

export function PluginCatalogBrowser({
  status,
  catalog,
  catalogError,
  checking,
  pending,
  blocked,
  demoMode,
  tzzbEntry,
  retry,
  setConfirmation,
  perform,
}: {
  status: PluginManagementStatus;
  catalog: PluginCatalogStatus | null;
  catalogError: string;
  checking: boolean;
  pending: boolean;
  blocked: boolean;
  demoMode: boolean;
  tzzbEntry?: TzzbEntry;
  retry(): void;
  setConfirmation(confirmation: Confirmation): void;
  perform(confirmation: Confirmation): Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PluginFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const narrow = useNarrowViewport();
  const searchInput = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const entries = catalogEntries(status, catalog);
  const visible = filterEntries(entries, filter, query);
  const selected = visible.find(({ plugin }) => plugin.id === selectedId);
  const detail = selected ?? visible[0];
  const showDetail = narrow && detailOpen && !!selected;
  const updates = visible.filter((entry) => entry.update).length;
  const hasFilters = Boolean(query.trim()) || filter !== "all";
  const loading = !demoMode && (checking || (!catalog && !catalogError));

  useEffect(() => {
    if (showDetail) {
      back.current?.focus();
      back.current?.scrollIntoView({ block: "nearest" });
    } else if (detailOpen) {
      setDetailOpen(false);
      if (narrow) searchInput.current?.focus();
    }
  }, [showDetail, detailOpen, narrow]);

  function clearFilters() {
    setQuery("");
    setFilter("all");
    searchInput.current?.focus();
  }

  function returnToList() {
    setDetailOpen(false);
    requestAnimationFrame(() => {
      (document.getElementById(`plugin-choice-${selectedId}`) ?? searchInput.current)?.focus();
    });
  }

  function emptyMessage() {
    if (loading) return "正在获取插件目录…";
    if (!entries.length) return catalogError ? null : "目录中暂无插件。";
    if (filter === "installed") {
      return status.installed.length ? "已安装插件中没有匹配项。" : "尚未安装插件。";
    }
    return "没有符合条件的插件。";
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
      <div className="plugin-marketplace__grid" data-detail-open={showDetail || undefined}>
        <aside className="plugin-marketplace__directory" aria-label="插件目录">
          <div className="plugin-marketplace__tools">
            <VibeSearchField
              ref={searchInput}
              fieldId="plugin-marketplace-search"
              label="搜索插件"
              hideLabel
              value={query}
              onValueChange={setQuery}
              placeholder="搜索插件或用途"
            />
            <VibeSelect<PluginFilter>
              fieldId="plugin-marketplace-filter"
              label="筛选插件"
              hideLabel
              variant="compact"
              value={filter}
              onValueChange={setFilter}
              options={[
                { value: "all", label: "全部插件" },
                { value: "enabled", label: "已启用" },
                { value: "update", label: "可更新" },
                { value: "disabled", label: "已停用" },
                { value: "unhealthy", label: "不可用" },
                { value: "available", label: "未安装" },
                { value: "installed", label: `已安装 ${status.installed.length}` },
                { value: "bundled", label: "官方集成" },
                { value: "community", label: "社区收录" },
                { value: "external", label: "外部插件" },
              ]}
            />
          </div>
          <div className="plugin-marketplace__count">
            <span role="status">
              {checking ? "正在刷新目录" : `${hasFilters ? "找到" : "共"} ${visible.length} 个插件`}
              {!checking && updates ? ` · ${updates} 个可更新` : null}
            </span>
            {hasFilters ? (
              <VibeButton variant="text" size="compact" onClick={clearFilters}>重置筛选</VibeButton>
            ) : null}
          </div>
          {visible.length ? (
            <ul className="plugin-marketplace__list" aria-busy={pending || checking}>
              {visible.map((entry) => (
                <li key={entry.plugin.id}>
                  <PluginChoice
                    entry={entry}
                    current={detail === entry}
                    onChoose={() => {
                      setSelectedId(entry.plugin.id);
                      setDetailOpen(narrow);
                    }}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="plugin-marketplace__empty" role="status">{emptyMessage()}</p>
          )}
        </aside>
        {detail ? (
          <div className="plugin-marketplace__detail">
            <VibeButton ref={back} className="plugin-marketplace__back" variant="text" onClick={returnToList}>
              <VibeIcon name="arrow-left" />返回插件目录
            </VibeButton>
            <PluginDetail
              key={detail.plugin.id}
              entry={detail}
              tzzbEntry={tzzbEntry}
              demoMode={demoMode}
              blocked={blocked}
              setConfirmation={setConfirmation}
              perform={perform}
            />
          </div>
        ) : null}
      </div>
    </>
  );
}
