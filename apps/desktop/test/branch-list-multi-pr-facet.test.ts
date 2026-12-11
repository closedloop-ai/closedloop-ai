import {
  BranchListPageMode,
  BranchListPullRequestPresence,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { buildBranchServerPage } from "@repo/lib/branches/branch-list-page";
import { describe, expect, it } from "vitest";
import { projectBranchListItems } from "../src/main/branch/branch-list-projection.js";
import type {
  BranchLinkRow,
  BranchPrRow,
} from "../src/main/database/branch-reads.js";

const NOW_ISO = "2026-08-21T00:00:00.000Z";

describe("Desktop Pull request facet for a multi-PR branch (ISS-13666)", () => {
  it("counts a branch with two unselected PR rows as linked", () => {
    const rows = projectBranchListItems(
      [link()],
      [pullRequest({ prNumber: 1 }), pullRequest({ prNumber: 2 })],
      [],
      new Map()
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.multiPrWarning).toBe(true);
    expect(rows[0]?.prNumber).toBeNull();

    const options = facetCounts(rows);
    expect(options[BranchListPullRequestPresence.Linked]).toBe(1);
    expect(options[BranchListPullRequestPresence.None]).toBe(0);
  });

  it("counts a branch with one PR row as linked", () => {
    const rows = projectBranchListItems(
      [link()],
      [pullRequest({ prNumber: 1 })],
      [],
      new Map()
    );

    const options = facetCounts(rows);
    expect(options[BranchListPullRequestPresence.Linked]).toBe(1);
    expect(options[BranchListPullRequestPresence.None]).toBe(0);
  });
});

function facetCounts(rows: ReturnType<typeof projectBranchListItems>) {
  const page = buildBranchServerPage(
    rows,
    {
      pageMode: BranchListPageMode.Server,
      limit: 25,
      offset: 0,
      sortKey: BranchListSortKey.LastActivity,
      sortDir: BranchListSortDirection.Desc,
    },
    NOW_ISO
  );
  const options = page.facets.pullRequests.options;
  return Object.fromEntries(
    options.map((option) => [option.id, option.count])
  ) as Record<BranchListPullRequestPresence, number>;
}

function link(): BranchLinkRow {
  return {
    repoFullName: "acme/web",
    branchName: "feature/a",
    sessionId: "session-1",
    sessionName: null,
    isPrimary: true,
    observedAt: "2026-08-20T00:00:00.000Z",
    activityAt: "2026-08-20T00:00:00.000Z",
    linesAdded: null,
    linesRemoved: null,
    filesChanged: null,
    ownerUserId: null,
    priority: null,
  };
}

function pullRequest(overrides: Partial<BranchPrRow>): BranchPrRow {
  return {
    repoFullName: "acme/web",
    branchName: "feature/a",
    prNumber: 1,
    prUrl: "https://github.com/acme/web/pull/1",
    title: "PR",
    state: "open",
    isDraft: false,
    mergedAt: null,
    closedAt: null,
    openedAt: "2026-08-20T00:00:00.000Z",
    observedAt: "2026-08-20T00:01:00.000Z",
    linesAdded: null,
    linesRemoved: null,
    filesChanged: null,
    ...overrides,
  };
}
