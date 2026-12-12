"use client";

import { Pagination, PaginationNext, PaginationPrevious } from "@ui-sdk/react/pagination";
import { useEffect, useId, useState } from "react";
import { VibeButton, VibeButtonSurface } from "./vibe-button";
import { VibeField } from "./vibe-field";
import { VibeIcon } from "./vibe-icon";

const PAGE_SIZE = 20;

interface TablePaginationControls {
  currentPage: number;
  pageCount: number;
  total: number;
  pageInput: string | null;
  changePage(page: number): void;
  setPageInput(value: string): void;
}

export function useTablePagination<T>(items: readonly T[] | null, scope = "", initialItemIndex = -1) {
  const active = items !== null;
  const total = items?.length ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const initialPage = initialItemIndex >= 0 && initialItemIndex < total
    ? Math.floor(initialItemIndex / PAGE_SIZE) + 1
    : 1;
  const [state, setState] = useState({ scope, page: initialPage, input: null as string | null });
  const currentPage = state.scope === scope ? Math.min(state.page, pageCount) : initialPage;
  const pageInput = state.scope === scope && state.page === currentPage ? state.input : null;

  useEffect(() => {
    if (!active || (state.scope === scope && state.page === currentPage)) return;
    setState({ scope, page: currentPage, input: null });
  }, [active, currentPage, scope, state.page, state.scope]);

  const controls: TablePaginationControls = {
    currentPage,
    pageCount,
    total,
    pageInput,
    changePage(page) {
      if (Number.isInteger(page) && page >= 1 && page <= pageCount) {
        setState({ scope, page, input: null });
      }
    },
    setPageInput(input) {
      setState({ scope, page: currentPage, input });
    },
  };
  return {
    visibleItems: items?.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE) ?? [],
    controls,
  };
}

export function VibeTablePagination({
  label,
  pagination: { currentPage, pageCount, total, pageInput, changePage, setPageInput },
}: {
  label: string;
  pagination: TablePaginationControls;
}) {
  const fieldId = useId();
  if (total === 0) return null;
  return (
    <Pagination
      aria-label={label}
      className="vibe-table-pagination"
      page={currentPage}
      pageCount={pageCount}
      onPageChange={changePage}
    >
      <span className="vibe-table-pagination__summary" role="status">
        第 {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, total)} 条，共 {total} 条
      </span>
      <div className="vibe-table-pagination__actions">
        <PaginationPrevious
          aria-label="上一页"
          render={<VibeButtonSurface variant="outline" shape="square"><VibeIcon name="arrow-left" /></VibeButtonSurface>}
        />
        <form className="vibe-table-pagination__jump" onSubmit={event => {
          event.preventDefault();
          changePage(Number(pageInput ?? currentPage));
        }}>
          <VibeField fieldId={fieldId} label="跳转页码" density="compact" aria-label="跳转页码" type="number" inputMode="numeric" min={1} max={pageCount} step={1} required value={pageInput ?? String(currentPage)} onFocus={event => event.target.select()} onChange={event => setPageInput(event.target.value)} />
          <span>/ {pageCount} 页</span>
          <VibeButton type="submit" variant="text">跳转</VibeButton>
        </form>
        <PaginationNext
          aria-label="下一页"
          render={<VibeButtonSurface variant="outline" shape="square"><VibeIcon name="arrow-right" /></VibeButtonSurface>}
        />
      </div>
    </Pagination>
  );
}
