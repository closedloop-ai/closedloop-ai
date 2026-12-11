// @vitest-environment jsdom

import { DocumentType } from "@repo/api/src/types/document";
import {
  LIST_PAGE_CAPABILITY,
  ListPageMode,
} from "@repo/api/src/types/list-page-contract";
import type { DocumentsKeysetViewState } from "@repo/app/documents/lib/documents-keyset-query";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { EMPTY_TABLE_COLLAPSED_GROUPS } from "@repo/app/shared/lib/table-collapsed-groups";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { TABLE_PAGE_SIZE_OPTIONS } from "@repo/design-system/components/ui/table-page-size-select";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useIssuesIndexRead } from "../use-issues-index-read";

const PAGE_SIZE = 2;
const NEXT_CURSOR = "cursor-after-page-1";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  snapshot: {
    isLoaded: true,
    orgId: "org-a" as string | null,
    userId: "user-1" as string | null,
    getToken: () => Promise.resolve(null),
  },
}));
vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => ({
  useOptionalAuthSnapshot: () => mocks.snapshot,
}));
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

const ROWS = Object.fromEntries(
  ["org-a", "org-b"].map((org) => [
    org,
    [1, 2, 3].map((n) =>
      createMockDocument({
        id: `${org}-issue-${n}`,
        type: DocumentType.Feature,
      })
    ),
  ])
);
const PAGE_INFO = {
  capability: LIST_PAGE_CAPABILITY,
  limit: PAGE_SIZE,
  now: "2026-11-18T00:00:00.000Z",
};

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

function keysetPage(params: URLSearchParams) {
  const rows = ROWS[mocks.snapshot.orgId ?? ""] ?? [];
  return params.get("cursor") === NEXT_CURSOR
    ? { items: rows.slice(2), hasMore: false, pageInfo: PAGE_INFO }
    : {
        items: rows.slice(0, 2),
        hasMore: true,
        nextCursor: NEXT_CURSOR,
        total: rows.length,
        pageInfo: PAGE_INFO,
      };
}

function shownIds(result: {
  current: { documents: readonly { id: string }[] };
}): string[] {
  return result.current.documents.map(({ id }) => id);
}

beforeEach(() => {
  mocks.snapshot.orgId = "org-a";
  mocks.get.mockReset();
  mocks.get.mockImplementation((path: string) => {
    const params = new URL(path, "https://api.test").searchParams;
    if (params.get("pageMode") !== ListPageMode.Keyset) {
      return new Promise(() => undefined);
    }
    return Promise.resolve(keysetPage(params));
  });
});

describe("ISS-13707 off arm: the page window across an organization change", () => {
  it("never shows the old organization's rows and starts the new walk on its first page", async () => {
    const shownAfterSwitch: string[] = [];
    const { result, rerender } = renderHook(
      () => {
        const read = useIssuesIndexRead({
          filterSurfaceOpen: false,
          keysetState: SORTED_VIEW,
          onKeysetStateChange: vi.fn(),
          recencyDays: undefined,
          remembered: {
            isReady: true,
            setPageSize: vi.fn(),
            value: { pageSize: TABLE_PAGE_SIZE_OPTIONS[0] },
          },
          scrollContainer: null,
          scrollRestoreKey: "issues-index-scroll",
          viewKey: "issues-index",
        });
        if (mocks.snapshot.orgId === "org-b") {
          shownAfterSwitch.push(...shownIds({ current: read }));
        }
        return read;
      },
      { wrapper: createWrapperWithClient(createTestQueryClient()) }
    );
    await waitFor(() =>
      expect(shownIds(result)).toEqual(["org-a-issue-1", "org-a-issue-2"])
    );
    act(() => result.current.pagination?.onPageChange(1));
    await waitFor(() => expect(shownIds(result)).toEqual(["org-a-issue-3"]));

    mocks.snapshot.orgId = "org-b";
    rerender();
    await waitFor(() =>
      expect(shownIds(result)).toEqual(["org-b-issue-1", "org-b-issue-2"])
    );
    expect(shownAfterSwitch.length).toBeGreaterThan(0);
    expect(shownAfterSwitch.filter((id) => id.startsWith("org-a"))).toEqual([]);
    expect(result.current.pagination).toMatchObject({ page: 0 });
  });
});
