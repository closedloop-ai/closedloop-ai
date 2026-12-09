import { DOCUMENT_SUMMARY_WINDOW_DAYS } from "@repo/api/src/types/document-list-summary";
import {
  HierarchyAvailability,
  type ProjectArtifactTotals,
  ProjectTreeCategory,
  TreeTruncationReason,
} from "@repo/api/src/types/project-tree";
import {
  MATCHING_TOTAL_PENDING,
  MATCHING_TOTAL_UNAVAILABLE,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { describe, expect, it } from "vitest";
import { projectArtifactMatchingTotal } from "../project-artifact-matching-total";
import type { ProjectArtifactReadModel } from "../project-artifact-read-model";

const TOTALS: ProjectArtifactTotals = {
  all: 640,
  [ProjectTreeCategory.Prds]: 40,
  [ProjectTreeCategory.Features]: 400,
  [ProjectTreeCategory.Plans]: 50,
  [ProjectTreeCategory.Branches]: 150,
};

function model(
  overrides: Partial<ProjectArtifactReadModel> = {}
): ProjectArtifactReadModel {
  return {
    artifactsById: new Map(),
    orderedArtifactIds: [],
    parentByArtifactId: new Map(),
    parentContextByArtifactId: new Map(),
    hierarchyByArtifactId: new Map(),
    truncation: undefined,
    ...overrides,
  };
}

const BOUNDED = model({
  artifactTotals: TOTALS,
  truncation: {
    anchorsIncluded: 100,
    anchorsMatchedAtLeast: 101,
    reasons: [TreeTruncationReason.AnchorCap],
  },
});

const BASE = {
  failed: false,
  filtersActive: false,
  loading: false,
  matchingCount: 100,
  summary: undefined,
} as const;

function summaryOf(total: number) {
  return {
    data: {
      neverEdited: 0,
      producedByAgentSessions: 0,
      total,
      updatedInWindow: 0,
      windowDays: DOCUMENT_SUMMARY_WINDOW_DAYS,
    },
    isError: false,
    isLoading: false,
  };
}

describe("projectArtifactMatchingTotal (ISS-14609)", () => {
  it("counts the filtered rows when the tree holds the whole population", () => {
    expect(
      projectArtifactMatchingTotal({
        ...BASE,
        category: "all",
        filtersActive: true,
        matchingCount: 7,
        model: model({ artifactTotals: TOTALS }),
      })
    ).toEqual({ phase: MatchingTotalPhase.Exact, total: 7 });
  });

  it("takes the server's exact count, not the loaded prefix, for a bounded unfiltered view", () => {
    expect(
      projectArtifactMatchingTotal({ ...BASE, category: "all", model: BOUNDED })
    ).toEqual({ phase: MatchingTotalPhase.Exact, total: 640 });
    expect(
      projectArtifactMatchingTotal({
        ...BASE,
        category: "issues",
        model: BOUNDED,
      })
    ).toEqual({ phase: MatchingTotalPhase.Exact, total: 400 });
    expect(
      projectArtifactMatchingTotal({
        ...BASE,
        category: "branches",
        model: BOUNDED,
      })
    ).toEqual({ phase: MatchingTotalPhase.Exact, total: 150 });
  });

  it("treats a tree with an unread child page as bounded", () => {
    const partial = model({
      artifactTotals: TOTALS,
      hierarchyByArtifactId: new Map([
        [
          "root",
          {
            availability: HierarchyAvailability.Complete,
            childCount: 300,
            nextCursor: "next",
          },
        ],
      ]),
    });
    expect(
      projectArtifactMatchingTotal({ ...BASE, category: "all", model: partial })
    ).toEqual({ phase: MatchingTotalPhase.Exact, total: 640 });
  });

  it("is unavailable when a bounded view's server omits the counts", () => {
    expect(
      projectArtifactMatchingTotal({
        ...BASE,
        category: "all",
        model: { ...BOUNDED, artifactTotals: undefined },
      })
    ).toBe(MATCHING_TOTAL_UNAVAILABLE);
  });

  it("takes the documents summary for a bounded, filtered documents view", () => {
    expect(
      projectArtifactMatchingTotal({
        ...BASE,
        category: "issues",
        filtersActive: true,
        model: BOUNDED,
        summary: summaryOf(212),
      })
    ).toEqual({ phase: MatchingTotalPhase.Exact, total: 212 });
  });

  it("never states the unfiltered count for a filtered bounded view", () => {
    expect(
      projectArtifactMatchingTotal({
        ...BASE,
        category: "all",
        filtersActive: true,
        model: BOUNDED,
      })
    ).toBe(MATCHING_TOTAL_UNAVAILABLE);
  });

  it("is pending while loading and unavailable when the read failed", () => {
    expect(
      projectArtifactMatchingTotal({
        ...BASE,
        category: "all",
        loading: true,
        model: BOUNDED,
      })
    ).toBe(MATCHING_TOTAL_PENDING);
    expect(
      projectArtifactMatchingTotal({
        ...BASE,
        category: "all",
        failed: true,
        loading: true,
        model: BOUNDED,
      })
    ).toBe(MATCHING_TOTAL_UNAVAILABLE);
  });

  it("states a confirmed empty project as zero", () => {
    expect(
      projectArtifactMatchingTotal({
        ...BASE,
        category: "all",
        matchingCount: 0,
        model: model(),
      })
    ).toEqual({ phase: MatchingTotalPhase.Exact, total: 0 });
  });
});
