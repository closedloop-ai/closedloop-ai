// @vitest-environment jsdom

import { DocumentType } from "@repo/api/src/types/document";
import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import type { DocumentsKeysetViewState } from "@repo/app/documents/lib/documents-keyset-query";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import type { FeatureFlagAdapter } from "@repo/app/shared/feature-flags/feature-flag-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { EMPTY_TABLE_COLLAPSED_GROUPS } from "@repo/app/shared/lib/table-collapsed-groups";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import { TABLE_PAGE_SIZE_OPTIONS } from "@repo/design-system/components/ui/table-page-size-select";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useIssuesIndexRead } from "../use-issues-index-read";

/**
 * ISS-14493 IL-19, Daveth Oakhurst 2026-11-24 ("option 1"): the Issues list holds
 * its existing loading state until the summary band's flag settles, so the band
 * and the rows arrive together. If the flag never resolves (analytics blocked),
 * the hold ends at the flag deadline and the list shows without the band; that
 * default is unconfirmed by Daveth.
 */

const PAGE_SIZE = 2;
/** The flag deadline (`FEATURE_FLAG_RESOLUTION_DEADLINE_MS`), written out. */
const FLAG_DEADLINE_MS = 3000;

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  /** The summary flag's settlement, read by the adapter below. */
  summaryResolved: false,
}));
vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => ({
  useOptionalAuthSnapshot: () => ({
    isLoaded: true,
    orgId: "org-a",
    userId: "user-1",
    getToken: () => Promise.resolve(null),
  }),
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: mocks.get }),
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

/** Every flag reads off and settled, except the summary flag while it waits. */
const adapter: FeatureFlagAdapter = {
  useFeatureFlagEnabled: () => false,
  useFeatureFlagResolved: (key) =>
    key !== ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY || mocks.summaryResolved,
};

const ROWS = [1, 2].map((n) =>
  createMockDocument({ id: `issue-${n}`, type: DocumentType.Feature })
);

/** A sorted flat view, which reads the keyset walk without the scroll flag. */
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

function renderRead() {
  const client = createTestQueryClient();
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
          value: { pageSize: TABLE_PAGE_SIZE_OPTIONS[0] },
        },
        scrollContainer: null,
        scrollRestoreKey: "issues-index-scroll",
        viewKey: "issues-index",
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <FeatureFlagAdapterProvider adapter={adapter}>
            {children}
          </FeatureFlagAdapterProvider>
        </QueryClientProvider>
      ),
    }
  );
}

function shownIds(read: { documents: readonly { id: string }[] }): string[] {
  return read.documents.map(({ id }) => id);
}

beforeEach(() => {
  mocks.summaryResolved = false;
  mocks.get.mockReset();
  mocks.get.mockResolvedValue({
    items: ROWS,
    hasMore: false,
    total: ROWS.length,
    pageInfo: {
      capability: LIST_PAGE_CAPABILITY,
      limit: PAGE_SIZE,
      now: "2026-11-24T00:00:00.000Z",
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ISS-14493 IL-19 Issues list holds its loading state for the summary flag", () => {
  it("keeps the loading state and reads nothing until the summary flag settles, then shows the rows", async () => {
    const { result, rerender } = renderRead();

    expect(result.current.isLoading).toBe(true);
    expect(mocks.get).not.toHaveBeenCalled();

    mocks.summaryResolved = true;
    rerender();

    await waitFor(() =>
      expect(shownIds(result.current)).toEqual(["issue-1", "issue-2"])
    );
    expect(result.current.isLoading).toBe(false);
  });

  it("stops waiting at the flag deadline when the summary flag never resolves", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { result } = renderRead();

    expect(result.current.isLoading).toBe(true);
    expect(mocks.get).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(FLAG_DEADLINE_MS);
    });

    await waitFor(() =>
      expect(shownIds(result.current)).toEqual(["issue-1", "issue-2"])
    );
    expect(result.current.isLoading).toBe(false);
  });
});
