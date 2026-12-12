import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import type { InvestmentBookSource } from "./shared";
import type { BookViewState } from "@/domain/investment-books";
import { useTablePagination } from "@/ui/vibe/vibe-table-pagination";
import { buildBookTimeline, type BookLedger } from "./model";

type RecordFilter = "all" | "funds" | "valuations";

function changeFilter(value: RecordFilter, keepRecordId: boolean) {
  const url = new URL(window.location.href);
  url.searchParams.set("recordFilter", value);
  if (!keepRecordId) url.searchParams.delete("recordId");
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
}

export function useBookRecords(
  ledger: BookLedger | null, { records, unassignedLegacyIds }: BookViewState, showSensitiveInfo: boolean,
  manualRecords: ManualAssetRecord[], sources: InvestmentBookSource[],
) {
  const params = useSearchParams();
  const filter = params.get("recordFilter");
  const recordFilter: RecordFilter = filter === "all" || filter === "valuations" ? filter : "funds";
  const recordId = ledger ? params.get("recordId") : null;
  const bookId = ledger?.book.id;
  const scope = JSON.stringify([bookId, showSensitiveInfo]);
  const [search, setSearch] = useState({ scope, recordId, text: "" });
  if (search.scope !== scope || search.recordId !== recordId) {
    const keepText = search.scope === scope && recordId === null;
    setSearch({ scope, recordId, text: keepText ? search.text : "" });
  }
  const query = search.text.trim().toLowerCase();
  const unresolved = unassignedLegacyIds.length > 0;
  const timeline = useMemo(
    () => ledger && buildBookTimeline(ledger, manualRecords, sources, unresolved),
    [ledger, manualRecords, sources, unresolved],
  );
  const matches = useMemo(() => {
    if (!timeline || (!query && recordFilter === "all")) return timeline;
    const terms = query ? query.split(/\s+/) : [];
    return timeline.filter(row => {
      const valuation = row.kind === "valuation";
      if (recordFilter !== "all" && (recordFilter === "valuations") !== valuation) return false;
      if (!terms.length) return true;
      const note = showSensitiveInfo ? row.note : "";
      const type = valuation ? `${row.label} 资产估值` : row.label;
      const text = `${row.day} ${type} ${row.basis} ${note}`.toLowerCase();
      return terms.every(term => text.includes(term));
    });
  }, [timeline, recordFilter, query, showSensitiveInfo]);

  const checkId = query ? null : recordId;
  const index = checkId === null || !matches ? -1 : matches.findIndex(row => row.record?.id === checkId);
  const recordPagination = useTablePagination(
    matches,
    JSON.stringify([bookId, recordFilter, checkId, index, query]),
    index,
  );
  let check: { message: string; reveal?: () => void } | undefined;
  if (checkId !== null && index < 0) {
    const hidden = timeline?.find(row => row.record?.id === checkId);
    if (hidden) {
      check = {
        message: "这笔记录已保存，当前筛选未包含它。",
        reveal: () => changeFilter(hidden.kind === "valuation" ? "valuations" : "funds", true),
      };
    } else {
      const stored = records.find(row => row.bookId === bookId && row.id === checkId);
      check = {
        message: stored?.voidedAt
          ? "这笔记录已保存，后续已更正或作废。"
          : stored ? "这笔记录已保存，当前列表未显示。"
            : "本次读取未找到这笔记录，请刷新页面后再核对。",
      };
    }
  }
  return {
    recordFilter,
    setRecordFilter: (value: RecordFilter) => changeFilter(value, false),
    text: search.text,
    setText: (text: string) => setSearch({ scope, recordId, text }),
    recordPagination,
    checkedRowKey: matches?.[index]?.key,
    check,
  };
}
