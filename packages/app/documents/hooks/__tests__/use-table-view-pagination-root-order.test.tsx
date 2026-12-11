import type { DocumentWithProject } from "@repo/api/src/types/document";
import { DocumentStatus } from "@repo/api/src/types/document";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import {
  ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY,
  ARTIFACT_TABLE_DISPLAYED_SESSION_STATUS_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  useFeatureFlagEnabled: vi.fn(),
  useFeatureFlagGateOptional: vi.fn(),
  useSortParams: vi.fn(),
}));

vi.mock(
  "@repo/app/shared/feature-flags/use-feature-flag-enabled",
  async (orig) => ({
    ...(await orig<Record<string, unknown>>()),
    useFeatureFlagEnabled: mocks.useFeatureFlagEnabled,
    useFeatureFlagGateOptional: mocks.useFeatureFlagGateOptional,
  })
);
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: mocks.useSortParams,
}));

import { useTableViewPagination } from "@repo/app/documents/hooks/use-table-view-pagination";

function statusRow(id: string, status: string): DocumentWithProject {
  return {
    ...makeArtifact({ id, title: id, slug: id }),
    status,
  } as DocumentWithProject;
}

const ROWS = [
  statusRow("row-garbage", "GARBAGE"),
  statusRow("row-executed", DocumentStatus.Executed),
  statusRow("row-draft", DocumentStatus.Draft),
];

function setRootOrderFlag(enabled: boolean): void {
  mocks.useFeatureFlagGateOptional.mockImplementation((key: string) => {
    if (key === ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY) {
      return { enabled, isReady: true };
    }
    if (key === ARTIFACT_TABLE_DISPLAYED_SESSION_STATUS_FEATURE_FLAG_KEY) {
      return { enabled: false, isReady: true };
    }
    return { enabled: false, isReady: true };
  });
}

function pageOne(): string[] {
  const { result } = renderHook(() =>
    useTableViewPagination({
      documents: ROWS,
      treeData: undefined,
      filterCategory: "documents",
      isFilterActive: false,
      groupBy: GroupByMode.None,
      sortPersistenceKey: "root-order",
      pageSize: 1,
    })
  );
  return result.current.pagedDocuments.map((doc) => doc.id);
}

describe("useTableViewPagination slices membership by the resolved ordering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useFeatureFlagEnabled.mockReturnValue(false);
    mocks.useSortParams.mockReturnValue({
      sortBy: SortKey.Status,
      sortDir: "desc",
      setSort: vi.fn(),
      clearSort: vi.fn(),
      clearPersistedSort: vi.fn(),
    });
    setRootOrderFlag(false);
  });

  it.each([false, true])(
    "puts the label-last row on page 1 (root-order key %s)",
    (enabled) => {
      setRootOrderFlag(enabled);
      expect(pageOne()).toEqual(["row-draft"]);
    }
  );

  it.each([false, true])(
    "moves the unranked row to the LAST page (root-order key %s)",
    (enabled) => {
      setRootOrderFlag(enabled);
      const { result } = renderHook(() =>
        useTableViewPagination({
          documents: ROWS,
          treeData: undefined,
          filterCategory: "documents",
          isFilterActive: false,
          groupBy: GroupByMode.None,
          sortPersistenceKey: "root-order",
          pageSize: 1,
        })
      );
      expect(result.current.totalPages).toBe(3);
      act(() => result.current.setPage(2));
      expect(result.current.pagedDocuments.map((doc) => doc.id)).toEqual([
        "row-garbage",
      ]);
    }
  );
});
