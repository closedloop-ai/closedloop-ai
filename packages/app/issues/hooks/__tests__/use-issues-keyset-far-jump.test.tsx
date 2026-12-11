// @vitest-environment jsdom

import { DocumentType } from "@repo/api/src/types/document";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import { TABLE_PAGE_SIZE_MAX } from "@repo/api/src/types/table-page-size-limits";
import type { DocumentsKeysetViewState } from "@repo/app/documents/lib/documents-keyset-query";
import { createDocumentsListFixtureServer } from "@repo/app/documents/test-fixtures/documents-list-fixture-server";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { EMPTY_TABLE_COLLAPSED_GROUPS } from "@repo/app/shared/lib/table-collapsed-groups";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useIssuesIndexRead } from "../use-issues-index-read";

const PAGE_SIZE = 25;
const ROW_COUNT = 1203;
const LAST_PAGE = Math.ceil(ROW_COUNT / PAGE_SIZE) - 1;

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: mocks.get }),
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
}));
vi.mock("@repo/app/shared/hooks/use-table-page-size-options", () => ({
  useTablePageSizeOptions: () => ({
    isExtendedLadderEnabled: false,
    isReady: true,
    options: [PAGE_SIZE],
    pageSize: PAGE_SIZE,
  }),
}));
vi.mock("@repo/app/shared/hooks/use-view-state-persistence", () => ({
  useViewStatePersistence: (_key: string | null, value: unknown) => [
    value,
    vi.fn(),
    vi.fn(),
  ],
}));

const ISSUES = Array.from({ length: ROW_COUNT }, (_, index) =>
  createMockDocument({
    id: `issue-${index + 1}`,
    title: `Issue ${String(index + 1).padStart(4, "0")}`,
    type: DocumentType.Feature,
  })
);

const SORTED_VIEW: DocumentsKeysetViewState = {
  artifactKind: ArtifactKind.Issue,
  filters: initialArtifactFilters,
  extensionFilters: {},
  groupBy: "none",
  secondaryGroupBy: "none",
  sortBy: "name",
  sortDir: "asc",
  currentUserId: "user-1",
  facetFields: [],
  collapsedGroups: EMPTY_TABLE_COLLAPSED_GROUPS,
  showEmptyGroups: false,
  showEmptySubgroups: false,
  groupOrder: "custom",
  secondaryGroupOrder: "asc",
  layout: "list",
};

let server = createDocumentsListFixtureServer(ISSUES);

function renderRead() {
  return renderHook(
    () =>
      useIssuesIndexRead({
        filterSurfaceOpen: false,
        keysetState: SORTED_VIEW,
        onKeysetStateChange: vi.fn(),
        recencyDays: undefined,
        remembered: {
          isReady: true,
          setPageSize: vi.fn(),
          value: { pageSize: PAGE_SIZE },
        },
        scrollContainer: null,
        scrollRestoreKey: "issues-index-scroll",
        viewKey: "issues-index",
      }),
    { wrapper: createWrapperWithClient(createTestQueryClient()) }
  );
}

function cursorReadLimits(from = 0): number[] {
  return server.requests
    .slice(from)
    .filter(
      (params) =>
        params.get("pageMode") === ListPageMode.Keyset && params.has("cursor")
    )
    .map((params) => Number(params.get("limit")));
}

function shownIds(result: {
  current: { documents: readonly { id: string }[] };
}): string[] {
  return result.current.documents.map(({ id }) => id);
}

function pageSizeWalkRows(page: number): string[] {
  const first = server.requests.find(
    (params) =>
      params.get("pageMode") === ListPageMode.Keyset && !params.has("cursor")
  );
  if (!first) {
    throw new Error("The list sent no first keyset page");
  }
  const replay = createDocumentsListFixtureServer(ISSUES);
  const rows: string[] = [];
  let cursor: string | undefined;
  do {
    const params = new URLSearchParams(first);
    params.set("limit", String(PAGE_SIZE));
    if (cursor !== undefined) {
      params.set("cursor", cursor);
    }
    const read = replay.readKeysetPage(params.toString());
    rows.push(...read.items.map(({ id }) => id));
    cursor = read.nextCursor;
  } while (cursor !== undefined && rows.length < (page + 1) * PAGE_SIZE);
  return rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
}

async function jumpToLastPage() {
  const view = renderRead();
  await waitFor(() =>
    expect(view.result.current.pagination?.totalPages).toBe(LAST_PAGE + 1)
  );
  act(() => view.result.current.pagination?.onPageChange(LAST_PAGE));
  await waitFor(() =>
    expect(view.result.current.pagination).toMatchObject({
      disabled: false,
      page: LAST_PAGE,
    })
  );
  return view;
}

beforeEach(() => {
  server = createDocumentsListFixtureServer(ISSUES);
  mocks.get.mockReset();
  mocks.get.mockImplementation((path: string) => server.get(path));
});

describe("ISS-13707 off arm: a far page-number jump (ruling C, 2026-11-18)", () => {
  it("reads the rows up to a far page in pages of up to the server's ceiling, not one page at a time", async () => {
    await jumpToLastPage();
    const rowsNeeded = (LAST_PAGE + 1) * PAGE_SIZE - PAGE_SIZE;
    expect(cursorReadLimits()).toEqual([
      TABLE_PAGE_SIZE_MAX,
      TABLE_PAGE_SIZE_MAX,
      rowsNeeded - 2 * TABLE_PAGE_SIZE_MAX,
    ]);
    expect(cursorReadLimits()).toHaveLength(
      Math.ceil(rowsNeeded / TABLE_PAGE_SIZE_MAX)
    );
  });

  it("lands on the rows a walk read one page at a time shows for that page, with the same readout", async () => {
    const { result } = await jumpToLastPage();
    expect(shownIds(result)).toEqual(pageSizeWalkRows(LAST_PAGE));
    expect(shownIds(result)).toEqual([
      "issue-1201",
      "issue-1202",
      "issue-1203",
    ]);
    expect(result.current.pagination?.readout).toContain(
      "1,201–1,203 of 1,203"
    );
  });

  it("keeps the far page loaded and shown when the walk is read again", async () => {
    const { result } = await jumpToLastPage();
    const before = server.requests.length;
    await act(async () => {
      await result.current.refetch();
    });
    expect(cursorReadLimits(before)).toEqual([
      TABLE_PAGE_SIZE_MAX,
      TABLE_PAGE_SIZE_MAX,
      200,
    ]);
    expect(result.current.pagination).toMatchObject({
      disabled: false,
      page: LAST_PAGE,
    });
    expect(shownIds(result)).toEqual([
      "issue-1201",
      "issue-1202",
      "issue-1203",
    ]);
  });

  it("an adjacent Next still reads one page of the page size", async () => {
    const { result } = renderRead();
    await waitFor(() =>
      expect(result.current.pagination?.totalPages).toBe(LAST_PAGE + 1)
    );
    act(() => result.current.pagination?.onPageChange(1));
    await waitFor(() => expect(shownIds(result)[0]).toBe("issue-26"));
    expect(cursorReadLimits()).toEqual([PAGE_SIZE]);
    expect(shownIds(result)).toEqual(pageSizeWalkRows(1));
  });
});
