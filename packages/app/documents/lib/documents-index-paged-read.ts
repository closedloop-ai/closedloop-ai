import {
  type AssignedTreeSort,
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import type { DocumentListPage } from "@repo/api/src/types/document";
import type { DocumentsIndexPagination } from "@repo/app/documents/components/documents-index-pagination";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import {
  type DocumentsIndexPaging,
  resolveDocumentsIndexPageBounds,
} from "@repo/app/documents/hooks/use-documents-index-paging";
import { keepSamePageSizePlaceholder } from "@repo/app/documents/hooks/use-my-tasks-card-page";
import type { SortDirection } from "@repo/app/shared/lib/table-utils";
import { buildTableRangeReadout } from "@repo/design-system/components/ui/table-page-size-select";
import { z } from "zod";

const DOCUMENTS_INDEX_READOUT_NOUN = "documents";

export function buildDocumentsIndexPlaceholder({
  pageSize,
  recencyDays,
}: {
  pageSize: number;
  recencyDays?: number;
}): (
  previous: DocumentListPage | undefined,
  previousQuery: { queryKey: readonly unknown[] } | undefined
) => DocumentListPage | undefined {
  const keepSameSize = keepSamePageSizePlaceholder(pageSize);
  return (previous, previousQuery) =>
    readRecencyFromQueryKey(previousQuery?.queryKey) === recencyDays
      ? keepSameSize(previous)
      : undefined;
}

export function readDocumentsIndexEnvelope({
  envelope,
  isPlaceholderData,
  requestedPage,
  requestedPageSize,
}: {
  envelope: DocumentListPage | undefined;
  isPlaceholderData: boolean;
  requestedPage: number;
  requestedPageSize: number;
}): DocumentsIndexEnvelopeRead {
  const pagedItems = envelope?.items ?? NO_DOCUMENTS;
  const total = envelope?.total ?? 0;
  const envelopeOffset = envelope?.offset ?? 0;
  const effectivePageSize = Math.max(1, envelope?.limit ?? pagedItems.length);
  const effectivePage = envelope
    ? Math.floor(envelopeOffset / effectivePageSize)
    : requestedPage;
  const { totalPages } = resolveDocumentsIndexPageBounds({
    page: effectivePage,
    pageSize: effectivePageSize,
    total,
  });
  const hasSettledEnvelope = envelope !== undefined && !isPlaceholderData;
  return {
    pagedItems,
    total,
    envelopeOffset,
    effectivePageSize,
    effectivePage,
    totalPages,
    hasSettledEnvelope,
    isRequestedPageSizeApplied: envelope?.limit === requestedPageSize,
    isOutOfRange:
      hasSettledEnvelope &&
      pagedItems.length === 0 &&
      envelopeOffset > 0 &&
      envelopeOffset >= total,
  };
}

export function buildDocumentsIndexPagination({
  envelopeRead,
  isPagerUnsettled,
  paging,
  noun = DOCUMENTS_INDEX_READOUT_NOUN,
  startPageRead,
}: {
  envelopeRead: DocumentsIndexEnvelopeRead;
  isPagerUnsettled: boolean;
  paging: DocumentsIndexPaging;
  noun?: string;
  startPageRead?: (offset: number) => (() => void) | undefined;
}): DocumentsIndexPagination {
  const {
    effectivePage,
    effectivePageSize,
    envelopeOffset,
    isRequestedPageSizeApplied,
    pagedItems,
    total,
    totalPages,
  } = envelopeRead;
  return {
    page: effectivePage,
    totalPages,
    ...(isRequestedPageSizeApplied
      ? {
          pageSize: paging.pageSize,
          pageSizeOptions: paging.pageSizeOptions,
          onPageSizeChange: paging.onPageSizeChange,
        }
      : {}),
    readout: isPagerUnsettled
      ? null
      : buildTableRangeReadout({
          page: effectivePage,
          pageSize: effectivePageSize,
          total,
          noun,
          range: {
            from: envelopeOffset + 1,
            to: envelopeOffset + pagedItems.length,
          },
        }),
    disabled: isPagerUnsettled,
    preparePage: startPageRead
      ? (page) => startPageRead(page * effectivePageSize)
      : undefined,
    onPageChange: (page) => paging.onPageChange(page, effectivePageSize),
  };
}

export type DocumentsIndexEnvelopeRead = {
  pagedItems: DocumentListPage["items"];
  total: number;
  envelopeOffset: number;
  effectivePageSize: number;
  effectivePage: number;
  totalPages: number;
  hasSettledEnvelope: boolean;
  isRequestedPageSizeApplied: boolean;
  isOutOfRange: boolean;
};

const queryKeyFiltersSchema = z.object({
  recencyDays: z.number().optional(),
});

const NO_DOCUMENTS: DocumentListPage["items"] = [];

function readRecencyFromQueryKey(
  queryKey: readonly unknown[] | undefined
): number | undefined {
  const parsed = queryKeyFiltersSchema.safeParse(queryKey?.[2]);
  return parsed.success ? parsed.data.recencyDays : undefined;
}

export const DOCUMENTS_INDEX_SEARCH_DEBOUNCE_MS = 300;

const SERVER_SORT_KEY_BY_SORT_KEY: Record<SortKey, AssignedTreeSortKey | null> =
  {
    [SortKey.StackRank]: null,
    [SortKey.Title]: AssignedTreeSortKey.Title,
    [SortKey.Type]: AssignedTreeSortKey.Type,
    [SortKey.Updated]: AssignedTreeSortKey.Updated,
    [SortKey.Assignee]: AssignedTreeSortKey.Assignee,
    [SortKey.Priority]: AssignedTreeSortKey.Priority,
    [SortKey.Status]: AssignedTreeSortKey.Status,
    [SortKey.Slug]: AssignedTreeSortKey.Slug,
  };

export function documentsIndexServerSort(
  sortBy: SortKey | null,
  sortDir: SortDirection
): { sort?: AssignedTreeSort } {
  const key = sortBy === null ? null : SERVER_SORT_KEY_BY_SORT_KEY[sortBy];
  if (key === null) {
    return {};
  }
  return {
    sort: {
      key,
      direction:
        sortDir === "desc"
          ? AssignedTreeSortDirection.Desc
          : AssignedTreeSortDirection.Asc,
    },
  };
}
