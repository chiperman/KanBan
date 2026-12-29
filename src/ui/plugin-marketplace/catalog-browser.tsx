import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { PluginCatalogStatus, PluginManagementStatus } from "@/domain/plugin-management";
import { serviceForPlugin } from "@/domain/plugin-services";
import { useNarrowViewport } from "@/ui/vibe/use-narrow-viewport";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeSearchField, VibeSelect } from "@/ui/vibe/vibe-field";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeNotice } from "@/ui/vibe/vibe-notice";

import { catalogEntries, PluginSignal, PluginSymbol, type CatalogEntry } from "./catalog-entry";
import { PluginDetail } from "./plugin-detail";
import type { Confirmation } from "./requests";
import { useServiceStatus } from "./service-settings";

const filters = [
  { value: "all", label: "全部插件" },
  { value: "bundled", label: "官方集成" },
  { value: "community", label: "社区收录" },
  { value: "external", label: "外部插件" },
  { value: "installed", label: "已安装" },
] as const;
type PluginFilter = typeof filters[number]["value"];

function matches(entry: CatalogEntry, filter: PluginFilter) {
  if (filter === "all") return true;
  if (filter === "installed") return !!entry.current;
  if (filter === "external") return !entry.bundled && entry.plugin.channel !== "community";
  return entry.plugin.channel === filter;
}

function PluginName({ entry }: { entry: CatalogEntry }) {
  return <>
    <PluginSymbol entry={entry} />
    <span className="plugin-marketplace__name">{entry.name}</span>
    <PluginSignal entry={entry} />
  </>;
}

export function PluginCatalogBrowser({
  status, accountCounts, toolbarActions, catalog, catalogError, checking, pending, blocked, demoMode,
  retry, setConfirmation, perform,
}: {
  status: PluginManagementStatus;
  accountCounts: Record<string, number>;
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
  const [selection, setSelection] = useState<string | null>(null);
  const narrow = useNarrowViewport();
  const services = useServiceStatus(!demoMode);
  const searchInput = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const previous = useRef<string | null>(null);
  const search = query.trim().toLowerCase();
  const entries = catalogEntries(status.installed, catalog?.plugins ?? []);
  const visible = entries.filter(entry => matches(entry, filter) && entry.searchable.includes(search));
  const selected = visible.find(entry => entry.plugin.id === selection);
  const active = selected ?? visible[0];
  const mobileDetail = narrow && !!selected;

  useEffect(() => {
    function followLink() {
      const hash = window.location.hash;
      if (hash.startsWith("#plugin-") && !demoMode) {
        const id = hash.slice("#plugin-".length);
        if (!serviceForPlugin(id)) return;
        setQuery("");
        setFilter("all");
        setSelection(id);
      } else {
        setSelection(hash.startsWith("#detail-") ? hash.slice("#detail-".length) : null);
      }
    }
    followLink();
    window.addEventListener("hashchange", followLink);
    return () => window.removeEventListener("hashchange", followLink);
  }, [demoMode]);

  useEffect(() => {
    if (!narrow) return;
    if (mobileDetail) {
      if (window.location.hash.startsWith("#detail-")) back.current?.focus();
      previous.current = selection;
    } else if (previous.current) {
      (document.getElementById(`plugin-choice-${previous.current}`) ?? searchInput.current)?.focus();
      previous.current = null;
    }
  }, [mobileDetail, selection, narrow]);

  function openDetail(id: string) {
    window.history.pushState({ pluginDetail: id }, "", `#detail-${id}`);
    setSelection(id);
  }

  function returnToList() {
    if (window.history.state?.pluginDetail === selection) {
      window.history.back();
      return;
    }
    if (window.location.hash) {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
    setSelection(null);
  }

  function clearFilters() {
    setQuery("");
    setFilter("all");
    searchInput.current?.focus();
  }

  return <>
    {!mobileDetail && <div className="plugin-marketplace__toolbar">
      <VibeSelect<PluginFilter>
        fieldId="plugin-marketplace-filter" label="筛选插件" hideLabel variant="compact"
        value={filter} options={filters} onValueChange={setFilter}
      />
      <VibeSearchField
        ref={searchInput} fieldId="plugin-marketplace-search" label="搜索插件"
        hideLabel value={query} onValueChange={setQuery} placeholder="搜索插件"
      />
      {toolbarActions}
    </div>}
    {catalogError && <VibeNotice tone="info" role="status">
      {catalogError} {catalog ? "已保留上次目录。" : "仍可管理已安装插件或手动安装。"}
      <VibeButton disabled={checking} variant="text" onClick={retry}>
        {checking ? "正在重试…" : "重新读取"}
      </VibeButton>
    </VibeNotice>}
    {catalog?.notice && <VibeNotice tone="info" role="status">{catalog.notice}</VibeNotice>}
    {active ? (
      <div className="plugin-marketplace__browser" aria-busy={pending || checking}>
        {narrow ? !mobileDetail && <div className="plugin-marketplace__list">
          {visible.map(entry => <VibeButton key={entry.plugin.id} id={`plugin-choice-${entry.plugin.id}`}
            className="plugin-marketplace__choice" variant="text" wrap onClick={() => openDetail(entry.plugin.id)}>
            <PluginName entry={entry} />
            <VibeIcon name="chevron" still />
          </VibeButton>)}
        </div> : <Listbox aria-label="插件列表" className="plugin-marketplace__list"
          value={active.plugin.id} onValueChange={id => { if (id) setSelection(id); }}>
          {visible.map(entry => <ListboxItem key={entry.plugin.id} value={entry.plugin.id}
            className="plugin-marketplace__choice">
            <PluginName entry={entry} />
          </ListboxItem>)}
        </Listbox>}
        {mobileDetail && <VibeButton ref={back} variant="text" className="plugin-marketplace__back"
          onClick={returnToList}><VibeIcon name="chevron" still />返回</VibeButton>}
        {(!narrow || mobileDetail) && <PluginDetail key={active.plugin.id}
          accountCount={accountCounts[active.plugin.id] ?? 0}
          entry={active} onOpenSettings={() => setSelection(active.plugin.id)} services={services} blocked={blocked || demoMode} demoMode={demoMode}
          setConfirmation={setConfirmation} perform={perform} />}
      </div>
    ) : checking ? <p role="status">正在读取插件目录…</p>
      : (!catalogError || !!entries.length) && <div className="empty-state">
        <p role="status">{search ? "没有找到匹配的插件。" : filter === "community" ? "暂无社区收录的插件。"
          : filter === "external" ? "还没有外部插件。" : filter === "installed" ? "尚未安装插件。" : "暂无插件。"}</p>
        {(search || filter !== "all") && <VibeButton onClick={clearFilters}>查看全部插件</VibeButton>}
      </div>}
  </>;
}
