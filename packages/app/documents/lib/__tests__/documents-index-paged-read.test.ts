import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import {
  type DocumentListPage,
  DocumentType,
} from "@repo/api/src/types/document";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import { documentsPageQueryKey } from "@repo/app/documents/hooks/use-documents";
import { TABLE_PAGE_SIZE_OPTIONS } from "@repo/design-system/components/ui/table-page-size-select";
import { describe, expect, it, vi } from "vitest";
import {
  buildDocumentsIndexPagination,
  buildDocumentsIndexPlaceholder,
  documentsIndexServerSort,
  readDocumentsIndexEnvelope,
} from "../documents-index-paged-read";

const PAGE_SIZE = TABLE_PAGE_SIZE_OPTIONS[0];
const LARGER_PAGE_SIZE = TABLE_PAGE_SIZE_OPTIONS[1];

const INDEX_PARAMS = { type: DocumentType.Doc, unassignedProject: true };

function envelope(overrides: Partial<DocumentListPage> = {}): DocumentListPage {
  return {
    items: [],
    total: 137,
    limit: PAGE_SIZE,
    offset: 0,
    hasMore: true,
    ...overrides,
  };
}

function previousQueryFor(recencyDays: number | undefined) {
  return {
    queryKey: documentsPageQueryKey({
      ...INDEX_PARAMS,
      limit: PAGE_SIZE,
      offset: PAGE_SIZE,
      ...(recencyDays === undefined ? {} : { recencyDays }),
    }),
  };
}

describe("buildDocumentsIndexPlaceholder", () => {
  const previous = envelope({ offset: PAGE_SIZE });

  it("keeps the previous page for a turn with no window on either side", () => {
    const placeholder = buildDocumentsIndexPlaceholder({
      pageSize: PAGE_SIZE,
    });

    expect(placeholder(previous, previousQueryFor(undefined))).toBe(previous);
  });

  it("keeps the previous page for a turn within the same window at the same size", () => {
    const placeholder = buildDocumentsIndexPlaceholder({
      pageSize: PAGE_SIZE,
      recencyDays: 30,
    });

    expect(placeholder(previous, previousQueryFor(30))).toBe(previous);
  });

  it("drops the previous page across a size change even for the same window", () => {
    const placeholder = buildDocumentsIndexPlaceholder({
      pageSize: LARGER_PAGE_SIZE,
      recencyDays: 30,
    });

    expect(placeholder(previous, previousQueryFor(30))).toBeUndefined();
  });

  it("drops the previous page when the recency range changed", () => {
    const placeholder = buildDocumentsIndexPlaceholder({
      pageSize: PAGE_SIZE,
      recencyDays: 30,
    });
    expect(placeholder(previous, previousQueryFor(undefined))).toBeUndefined();
  });

  it("has nothing to keep with no previous query", () => {
    const placeholder = buildDocumentsIndexPlaceholder({
      pageSize: PAGE_SIZE,
    });

    expect(placeholder(undefined, undefined)).toBeUndefined();
  });
});

describe("readDocumentsIndexEnvelope", () => {
  it.each([
    ["the size the reader chose", PAGE_SIZE, true],
    ["a narrower size than the reader chose", PAGE_SIZE - 5, false],
    ["no bound at all", null, false],
  ])(
    "offers the rows-per-page control only when the server applied %s",
    (_label, limit, isRequestedPageSizeApplied) => {
      expect(
        readDocumentsIndexEnvelope({
          envelope: envelope({ limit }),
          isPlaceholderData: false,
          requestedPage: 0,
          requestedPageSize: PAGE_SIZE,
        }).isRequestedPageSizeApplied
      ).toBe(isRequestedPageSizeApplied);
    }
  );
});

describe("buildDocumentsIndexPagination", () => {
  it("turns the page at the size the server served, not the size asked for", () => {
    const served = PAGE_SIZE - 5;
    const onPageChange = vi.fn();
    const envelopeRead = readDocumentsIndexEnvelope({
      envelope: envelope({ limit: served, offset: served }),
      isPlaceholderData: false,
      requestedPage: 1,
      requestedPageSize: PAGE_SIZE,
    });

    const pagination = buildDocumentsIndexPagination({
      envelopeRead,
      isPagerUnsettled: false,
      paging: {
        page: 1,
        offset: served,
        pageSize: PAGE_SIZE,
        pageSizeOptions: TABLE_PAGE_SIZE_OPTIONS,
        isPageSizeReady: true,
        setPage: vi.fn(),
        onPageChange,
        onPageSizeChange: vi.fn(),
      },
    });
    pagination.onPageChange(2);

    expect(pagination.page).toBe(1);
    expect(onPageChange).toHaveBeenCalledWith(2, served);
  });
});

describe("documentsIndexServerSort", () => {
  it("[ISS-13167] names a server column for every sortable table key and none for stack rank", () => {
    const serverKeys = Object.values(SortKey).map(
      (key) => documentsIndexServerSort(key, "asc").sort?.key
    );

    expect(serverKeys).toEqual([
      undefined,
      AssignedTreeSortKey.Title,
      AssignedTreeSortKey.Type,
      AssignedTreeSortKey.Updated,
      AssignedTreeSortKey.Assignee,
      AssignedTreeSortKey.Priority,
      AssignedTreeSortKey.Status,
      AssignedTreeSortKey.Slug,
    ]);
  });

  it("[ISS-13167] carries the direction, and sends nothing when no column is sorted", () => {
    expect(documentsIndexServerSort(SortKey.Title, "desc")).toEqual({
      sort: {
        key: AssignedTreeSortKey.Title,
        direction: AssignedTreeSortDirection.Desc,
      },
    });
    expect(documentsIndexServerSort(SortKey.Title, "asc")).toEqual({
      sort: {
        key: AssignedTreeSortKey.Title,
        direction: AssignedTreeSortDirection.Asc,
      },
    });
    expect(documentsIndexServerSort(null, "desc")).toEqual({});
  });
});
