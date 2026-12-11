import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeCanonicalDetailRow } from "@/__tests__/support/integrations/github/backfill-service.test-fixtures";

const artifactFindManyMock = vi.hoisted(() => vi.fn());

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  withDb: (
    callback: (db: {
      artifact: { findMany: typeof artifactFindManyMock };
    }) => unknown
  ) => callback({ artifact: { findMany: artifactFindManyMock } }),
}));

import { getBackfillTargetPullRequestNumbers } from "./backfill-target-pull-requests";

const REPOSITORY_ID = "repo-1";
const REPOSITORY_FULL_NAME = "closedloop-ai/closedloop-ai";

type CandidateScopeArm = {
  organizationId?: string;
  repositoryId?: string | null;
  repositoryFullName?: string;
};
type CandidateScope = CandidateScopeArm & { OR?: CandidateScopeArm[] };
type CandidateRow = ReturnType<typeof makeCanonicalDetailRow> & {
  organizationId: string;
};

// Prisma semantics: an absent key constrains nothing, and `OR` needs one arm.
function matchesArm(row: CandidateRow, arm: CandidateScopeArm): boolean {
  return (
    (arm.organizationId === undefined ||
      row.organizationId === arm.organizationId) &&
    (arm.repositoryId === undefined || row.repositoryId === arm.repositoryId) &&
    (arm.repositoryFullName === undefined ||
      row.repositoryFullName === arm.repositoryFullName)
  );
}

function matchesScope(
  row: CandidateRow,
  scope: CandidateScope | undefined
): boolean {
  if (scope === undefined) {
    return true;
  }
  return (
    matchesArm(row, scope) &&
    (scope.OR === undefined || scope.OR.some((arm) => matchesArm(row, arm)))
  );
}

/** One App-backed branch whose candidates are filtered by the query's scope. */
function seedBranchCandidates(candidates: CandidateRow[]) {
  artifactFindManyMock.mockImplementation(
    (query: {
      select?: { pullRequestDetails?: { where?: CandidateScope } };
    }) => {
      const scope = query.select?.pullRequestDetails?.where;
      return Promise.resolve([
        {
          id: "branch-1",
          branch: {
            currentPullRequestDetailId: null,
            repositoryId: REPOSITORY_ID,
            repositoryFullName: REPOSITORY_FULL_NAME,
            repository: { fullName: REPOSITORY_FULL_NAME },
          },
          pullRequestDetails: candidates.filter((row) =>
            matchesScope(row, scope)
          ),
        },
      ]);
    }
  );
}

function candidate(
  overrides: Parameters<typeof makeCanonicalDetailRow>[0] = {},
  organizationId = "org-1"
): CandidateRow {
  return { ...makeCanonicalDetailRow(overrides), organizationId };
}

const ownMergedRow = candidate({
  id: "pr-merged",
  number: 900,
  htmlUrl: "https://github.com/closedloop-ai/closedloop-ai/pull/900",
  prState: "MERGED",
  mergedAt: new Date("2026-07-01T00:00:00.000Z"),
});

const foreignLiveRow = candidate({
  id: "pr-foreign",
  number: 777,
  htmlUrl: "https://github.com/stranger/other-repo/pull/777",
  repositoryId: "repo-foreign",
  repositoryFullName: "stranger/other-repo",
  repository: { fullName: "stranger/other-repo" },
});

describe("getBackfillTargetPullRequestNumbers candidate scope", () => {
  beforeEach(() => {
    artifactFindManyMock.mockReset();
  });

  // PR #6453 review: the canonical population keys on `branchArtifactId`
  // alone, so an unscoped candidate list lets a foreign LIVE row outrank the
  // branch's own terminal PR, and the extractor then drops the foreign URL.
  it("targets the branch's own PR over a foreign live PR", async () => {
    seedBranchCandidates([ownMergedRow, foreignLiveRow]);

    await expect(
      getBackfillTargetPullRequestNumbers(
        "org-1",
        REPOSITORY_ID,
        REPOSITORY_FULL_NAME
      )
    ).resolves.toEqual([900]);
  });

  // ISS-10173: `PullRequestDetail.repositoryId` is nullable enrichment, so an
  // App-backed branch can own a desktop-written row no installation adopted
  // yet. Scoping by the swept repository's id alone drops that row.
  it("keeps an App-backed branch's un-adopted repo-less PR", async () => {
    seedBranchCandidates([
      candidate({
        id: "pr-unadopted",
        number: 901,
        htmlUrl: "https://github.com/closedloop-ai/closedloop-ai/pull/901",
        repositoryId: null,
      }),
      foreignLiveRow,
    ]);

    await expect(
      getBackfillTargetPullRequestNumbers(
        "org-1",
        REPOSITORY_ID,
        REPOSITORY_FULL_NAME
      )
    ).resolves.toEqual([901]);
  });

  // The relation reaches `PullRequestDetail` on `branchArtifactId` alone, so a
  // row written under another organization with this repository's identity
  // would otherwise compete for the branch's canonical PR.
  it("excludes a live PR row from another organization", async () => {
    seedBranchCandidates([
      ownMergedRow,
      candidate(
        {
          id: "pr-other-org",
          number: 77,
          htmlUrl: "https://github.com/closedloop-ai/closedloop-ai/pull/77",
        },
        "org-2"
      ),
    ]);

    await expect(
      getBackfillTargetPullRequestNumbers(
        "org-1",
        REPOSITORY_ID,
        REPOSITORY_FULL_NAME
      )
    ).resolves.toEqual([900]);
  });
});
