import type { AgentSessionListPageInfo } from "@repo/api/src/types/agent-session-list-contract";
import { shouldRenderListPagination } from "../../../shared/lib/list-pagination-visibility";
import { resolveListSurfacePagination } from "../../../shared/lib/list-surface-pagination";
import {
  isSessionsListReadTotalKnown,
  isValidSessionsListTotal,
  SessionsListReadState,
  type SessionsListReadState as SessionsListReadStateValue,
} from "../../lib/sessions-list-read-state";
import { resolveSessionsServedPage } from "../../lib/sessions-served-page";
import { resolveSessionsFooterPagination } from "./sessions-list-surface-controls";

export function resolveSessionsListSurfaceReadState({
  controlledReadState,
  isError,
  isPending,
  isPlaceholderPage,
  isSyncing,
  isServerDriven,
  serverTotalRows,
}: {
  controlledReadState?: SessionsListReadStateValue;
  isError: boolean;
  isPending: boolean;
  isPlaceholderPage: boolean;
  isServerDriven: boolean;
  isSyncing: boolean;
  serverTotalRows?: number;
}): SessionsListReadStateValue {
  if (controlledReadState !== undefined) {
    return controlledReadState;
  }
  if (isPending) {
    return SessionsListReadState.Loading;
  }
  if (isSyncing) {
    return SessionsListReadState.Syncing;
  }
  if (isError) {
    return SessionsListReadState.Error;
  }
  if (isPlaceholderPage) {
    return SessionsListReadState.Placeholder;
  }
  if (isServerDriven && !isValidSessionsListTotal(serverTotalRows)) {
    return SessionsListReadState.Partial;
  }
  return SessionsListReadState.Settled;
}

export function resolveSessionsListSurfacePaging<TRow>({
  changePageSize,
  isGrouped,
  isPending,
  isPlaceholderPage,
  isServerDriven,
  maxOffset,
  onPageSizeChange,
  page,
  pageInfo,
  readState,
  resolvedPageSize,
  rows,
  serverTotalRows,
}: {
  changePageSize: (pageSize: number) => void;
  isGrouped: boolean;
  isPending: boolean;
  isPlaceholderPage: boolean;
  isServerDriven: boolean;
  maxOffset?: number;
  onPageSizeChange: ((pageSize: number) => void) | undefined;
  page: number;
  pageInfo?: AgentSessionListPageInfo;
  readState: SessionsListReadStateValue;
  resolvedPageSize: number;
  rows: readonly TRow[];
  serverTotalRows?: number;
}): {
  footerOnPageSizeChange: ((pageSize: number) => void) | undefined;
  footerTotalRows: number;
  isAwaitingClampedPage: boolean;
  isRangeUnsettled: boolean;
  pagedRows: readonly TRow[];
  rowsPage: number;
  safePage: number;
  showPagination: boolean;
  totalPages: number;
} {
  const rowsPage =
    resolveSessionsServedPage({
      expectedLimit: resolvedPageSize,
      isPlaceholderPage,
      isServerDriven,
      pageInfo,
    }) ?? page;
  const readTotalRows = isServerDriven ? serverTotalRows : rows.length;
  const validReadTotalRows = isValidSessionsListTotal(readTotalRows)
    ? readTotalRows
    : undefined;
  const hasKnownTotal = isSessionsListReadTotalKnown({
    state: readState,
    totalRows: validReadTotalRows,
  });
  const { pagedRows, safePage, totalPages } = hasKnownTotal
    ? resolveListSurfacePagination({
        isGrouped,
        isServerDriven,
        maxOffset,
        page: rowsPage,
        pageSize: resolvedPageSize,
        rows,
        serverTotalRows: validReadTotalRows,
      })
    : resolveListSurfaceUnknownTotalPagination({
        isGrouped,
        isServerDriven,
        page: rowsPage,
        pageSize: resolvedPageSize,
        rows,
      });
  const isAwaitingClampedPage =
    hasKnownTotal && isServerDriven && safePage !== rowsPage;
  const footerPagination = resolveSessionsFooterPagination({
    changePageSize,
    isAwaitingClampedPage,
    isPending,
    isServerDriven,
    onPageSizeChange,
  });
  return {
    footerOnPageSizeChange: footerPagination.onPageSizeChange,
    footerTotalRows: hasKnownTotal
      ? (validReadTotalRows ?? rows.length)
      : rows.length,
    isAwaitingClampedPage,
    isRangeUnsettled: footerPagination.isRangeUnsettled || !hasKnownTotal,
    pagedRows,
    rowsPage,
    safePage,
    showPagination: shouldRenderListPagination({
      hasPageableRows: rows.length > 0,
      isGroupedClientSide: isGrouped && !isServerDriven,
      isPagingPlaceholder: isPlaceholderPage,
    }),
    totalPages,
  };
}

function resolveListSurfaceUnknownTotalPagination<TRow>({
  isGrouped,
  isServerDriven,
  page,
  pageSize,
  rows,
}: {
  isGrouped: boolean;
  isServerDriven: boolean;
  page: number;
  pageSize: number;
  rows: readonly TRow[];
}): {
  pagedRows: readonly TRow[];
  safePage: number;
  totalPages: number;
} {
  if (isGrouped || isServerDriven) {
    return {
      pagedRows: rows,
      safePage: page,
      totalPages: Math.max(page + 1, 1),
    };
  }
  return resolveListSurfacePagination({
    isGrouped,
    isServerDriven,
    page,
    pageSize,
    rows,
  });
}
