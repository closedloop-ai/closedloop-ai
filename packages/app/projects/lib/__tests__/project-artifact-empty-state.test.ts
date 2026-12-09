import { describe, expect, it, vi } from "vitest";
import { ArtifactListEmptyStateKind } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-empty-copy";
import { genericArtifacts } from "../../../shared/components/generic-artifact-surface/preview/fixtures";
import { projectArtifactEmptyState } from "../project-artifact-empty-state";

const NO_DATE = { present: false } as const;

function stateFor(input: {
  filtersActive: boolean;
  matchCount: number;
  rowCount: number;
  hasMoreRootPages?: boolean;
}) {
  return projectArtifactEmptyState(
    {
      dateDimension: NO_DATE,
      filtersActive: input.filtersActive,
      sortedArtifacts: genericArtifacts.slice(0, input.matchCount),
    },
    {
      failed: false,
      loading: false,
      onRetry: vi.fn(),
      rowCount: input.rowCount,
      hasMoreRootPages: input.hasMoreRootPages,
    }
  )?.state;
}

describe("AC-2: Project Details zero-row state (ISS-14150)", () => {
  it("AC-2 B-14: filters that exclude every loaded row read as no results", () => {
    expect(stateFor({ filtersActive: true, matchCount: 0, rowCount: 3 })).toBe(
      ArtifactListEmptyStateKind.NoResults
    );
  });

  it("AC-2: filters that match nothing loaded, with more root pages to load, show no state yet", () => {
    expect(
      stateFor({
        filtersActive: true,
        matchCount: 0,
        rowCount: 3,
        hasMoreRootPages: true,
      })
    ).toBeUndefined();
  });

  it("AC-2: rows that match show no empty state", () => {
    expect(
      stateFor({ filtersActive: true, matchCount: 2, rowCount: 3 })
    ).toBeUndefined();
  });

  it("AC-2: an empty tab with more root pages to load is not called empty", () => {
    expect(
      stateFor({
        filtersActive: false,
        matchCount: 0,
        rowCount: 0,
        hasMoreRootPages: true,
      })
    ).toBeUndefined();
    expect(stateFor({ filtersActive: false, matchCount: 0, rowCount: 0 })).toBe(
      ArtifactListEmptyStateKind.FirstUseEmpty
    );
  });
});
