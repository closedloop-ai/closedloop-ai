"use client";

import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { LayoutListIcon } from "lucide-react";
import type { ReactNode } from "react";
import { DocumentsEmptyState } from "../../documents/components/table/documents-empty-state";
import type { DocumentRowData } from "../../documents/lib/artifact-row-adapter";
import { resolveMyTasksCardReadout } from "../lib/my-tasks-range-readout";
import { MyTasksLoadFailedState } from "./my-tasks-load-failed-state";
import { MyTasksPaginationFooter } from "./my-tasks-pagination-footer";

type MyTasksCardViewProps = {
  artifacts: DocumentRowData[];
  assigneeId: string | null;
  board: ReactNode;
  emptyState: ReactNode;
  total: number;
  pageCount: number;
  offset: number;
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  isNarrowed: boolean;
  isPageUnsettled?: boolean;
  onClearFilters: () => void;
  isLoading: boolean;
  isUserLoading: boolean;
  isError: boolean;
  onRetry: () => void;
};

export function MyTasksCardView({
  artifacts,
  assigneeId,
  board,
  emptyState,
  total,
  pageCount,
  page,
  totalPages,
  onPageChange,
  isNarrowed,
  isPageUnsettled = false,
  offset,
  onClearFilters,
  isLoading,
  isUserLoading,
  isError,
  onRetry,
}: Readonly<MyTasksCardViewProps>) {
  const readout = resolveMyTasksCardReadout({
    isNarrowed,
    offset,
    pageCount,
    shownCount: artifacts.length,
    total,
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <MyTasksCardBody
        artifacts={artifacts}
        assigneeId={assigneeId}
        board={board}
        emptyState={emptyState}
        isError={isError}
        isLoading={isLoading}
        isNarrowed={isNarrowed}
        isUserLoading={isUserLoading}
        onClearFilters={onClearFilters}
        onRetry={onRetry}
        pageCount={pageCount}
        total={total}
      />
      {!(isError || isLoading || isUserLoading) && total > 0 && (
        <MyTasksPaginationFooter
          disabled={isPageUnsettled}
          onPageChange={onPageChange}
          page={page}
          readout={readout.readout}
          totalPages={totalPages}
          truncationNote={readout.note}
        />
      )}
    </div>
  );
}

type MyTasksCardBodyProps = Pick<
  MyTasksCardViewProps,
  | "artifacts"
  | "assigneeId"
  | "board"
  | "emptyState"
  | "isError"
  | "isLoading"
  | "isNarrowed"
  | "isUserLoading"
  | "onClearFilters"
  | "onRetry"
  | "pageCount"
  | "total"
>;

function MyTasksCardBody({
  artifacts,
  assigneeId,
  board,
  emptyState,
  isError,
  isLoading,
  isNarrowed,
  isUserLoading,
  onClearFilters,
  onRetry,
  pageCount,
  total,
}: Readonly<MyTasksCardBodyProps>) {
  if (isError) {
    return <MyTasksLoadFailedState onRetry={onRetry} />;
  }

  if (isUserLoading || !assigneeId || isLoading) {
    return board;
  }

  if (total === 0) {
    return <div className="flex min-h-0 flex-1 flex-col p-4">{emptyState}</div>;
  }

  if (artifacts.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col p-4">
        <MyTasksCardEmptyBranch
          isNarrowed={isNarrowed}
          onClearFilters={onClearFilters}
          pageCount={pageCount}
        />
      </div>
    );
  }

  return board;
}

export const MY_TASKS_UNDRAWABLE_PAGE_TITLE = "Nothing to show on this page";
export const MY_TASKS_UNDRAWABLE_PAGE_DESCRIPTION =
  "The artifacts on this page can't be shown as cards. Switch to the list view to see them, or try another page.";

function MyTasksCardEmptyBranch({
  isNarrowed,
  onClearFilters,
  pageCount,
}: Readonly<{
  isNarrowed: boolean;
  onClearFilters: () => void;
  pageCount: number;
}>) {
  if (!isNarrowed && pageCount > 0) {
    return (
      <EmptyState
        description={MY_TASKS_UNDRAWABLE_PAGE_DESCRIPTION}
        icon={LayoutListIcon}
        title={MY_TASKS_UNDRAWABLE_PAGE_TITLE}
      />
    );
  }
  return (
    <DocumentsEmptyState
      hasAnyItems
      isFilterActive={isNarrowed}
      onClearFilters={onClearFilters}
    />
  );
}
