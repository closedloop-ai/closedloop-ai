import {
  BranchParticipationKind,
  normalizeRepoFullName,
} from "@repo/api/src/types/branch";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS } from "@/app/cron/reconcile-pull-requests/constants";
import { readGitHubDeliveryCoverageCounts } from "@/app/cron/reconcile-pull-requests/delivery-coverage-metrics";
import { isDeliveryCoverageCovered } from "@/app/cron/reconcile-pull-requests/delivery-coverage-predicate";
import { selectCoverageGapPullRequestTargets } from "@/app/cron/reconcile-pull-requests/session-linked-targets";
import { createCommittedTestOrganizationTracker } from "../utils/db-helpers";
import {
  baseFixture,
  branchRef,
  findBranch,
  findPrByBranchNumber,
  pullRequestRef,
  seedRepo,
  syncSession,
} from "./agent-session-pr-sync-helpers";

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const REPOSITORY = "acme/widgets";
const NORMALIZED = normalizeRepoFullName(REPOSITORY);
const BRANCH_NAME = "feature/iss12034";
const GAP_PR = 41;
const NOW = new Date("2026-07-12T12:00:00.000Z");
const INSIDE_DEBOUNCE = new Date(
  NOW.getTime() - RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS + 60_000
);

type GapScope = {
  organizationId: string;
  repositoryId: string;
  detailId: string;
  linkId: string;
};

async function seedUncoveredSessionLinkedPr(): Promise<GapScope> {
  const fixture = await baseFixture();
  committedOrganizations.track(fixture.organizationId);
  const repo = await seedRepo(fixture.organizationId, REPOSITORY);
  await syncSession({
    organizationId: fixture.organizationId,
    userId: fixture.userId,
    computeTargetId: fixture.computeTargetId,
    sourceArtifactId: fixture.sourceArtifactId,
    artifactRefs: [
      branchRef(REPOSITORY, BRANCH_NAME),
      pullRequestRef({
        repositoryFullName: REPOSITORY,
        prNumber: GAP_PR,
        branchName: BRANCH_NAME,
      }),
    ],
  });
  const branch = await findBranch(
    fixture.organizationId,
    NORMALIZED,
    BRANCH_NAME
  );
  if (!branch) {
    throw new Error("session ingest did not create the branch");
  }
  const detail = await findPrByBranchNumber(branch.artifactId, GAP_PR);
  if (!detail) {
    throw new Error("session ingest did not create the PR row");
  }
  const branchLink = await withDb((db) =>
    db.artifactLink.findFirst({
      where: {
        organizationId: fixture.organizationId,
        targetId: branch.artifactId,
      },
      select: { id: true, metadata: true },
    })
  );
  if (!branchLink) {
    throw new Error("session ingest did not link the session to the branch");
  }
  await withDb((db) =>
    db.pullRequestDetail.update({
      where: { id: detail.id },
      data: {
        repositoryId: repo.repositoryId,
        isCurrent: false,
        additions: null,
        deletions: null,
        lastRefreshAttemptAt: null,
      },
    })
  );
  await withDb((db) =>
    db.artifactLink.update({
      where: { id: branchLink.id },
      data: {
        branchParticipation: BranchParticipationKind.Wrote,
        metadata: {
          ...(branchLink.metadata as Record<string, unknown>),
          linkKind: SessionArtifactLinkKind.SessionPr,
          linkKinds: [SessionArtifactLinkKind.SessionPr],
          prRefs: [
            {
              repositoryFullName: REPOSITORY,
              prNumber: GAP_PR,
              relationTypes: [SessionPrRelationType.Created],
              method: ArtifactRefMethod.PrCreateOutput,
            },
          ],
        },
      },
    })
  );
  return {
    organizationId: fixture.organizationId,
    repositoryId: repo.repositoryId,
    detailId: detail.id,
    linkId: branchLink.id,
  };
}

function selectGap(scope: GapScope) {
  return selectCoverageGapPullRequestTargets({
    organizationId: scope.organizationId,
    repositoryId: scope.repositoryId,
    repositoryFullName: REPOSITORY,
    now: NOW,
  });
}

function patchDetail(detailId: string, data: Record<string, unknown>) {
  return withDb((db) =>
    db.pullRequestDetail.update({ where: { id: detailId }, data })
  );
}

function readCounts(scope: GapScope) {
  return readGitHubDeliveryCoverageCounts({
    organizationId: scope.organizationId,
    repositoryId: scope.repositoryId,
    repositoryFullName: REPOSITORY,
  });
}

async function addSiblingPr(scope: GapScope, number: number) {
  const { branchArtifactId } = await withDb((db) =>
    db.pullRequestDetail.findUniqueOrThrow({
      where: { id: scope.detailId },
      select: { branchArtifactId: true },
    })
  );
  return await withDb((db) =>
    db.pullRequestDetail.create({
      data: {
        organizationId: scope.organizationId,
        repositoryId: scope.repositoryId,
        repositoryFullName: NORMALIZED,
        branchArtifactId,
        number,
        title: "sibling PR on the same branch",
        isCurrent: false,
        additions: null,
        deletions: null,
      },
      select: { id: true },
    })
  );
}

describeIfDb("ISS-12034 installed-tier delivery-coverage gap selector", () => {
  let scope: GapScope;

  beforeEach(async () => {
    scope = await seedUncoveredSessionLinkedPr();
  });

  afterEach(() => committedOrganizations.cleanup());

  it("returns the exact row the monitored coverage ratio is missing", async () => {
    const counts = await readGitHubDeliveryCoverageCounts({
      organizationId: scope.organizationId,
      repositoryId: scope.repositoryId,
      repositoryFullName: REPOSITORY,
    });
    const targets = await selectGap(scope);

    expect(counts.sessionLinkedPrCount).toBe(1);
    expect(counts.enrichedOrVisiblePrCount).toBe(0);
    expect(targets).toEqual([
      expect.objectContaining({
        pullRequestDetailId: scope.detailId,
        number: GAP_PR,
      }),
    ]);

    const stored = await withDb((db) =>
      db.pullRequestDetail.findUniqueOrThrow({
        where: { id: scope.detailId },
        select: { additions: true, deletions: true, isCurrent: true },
      })
    );
    expect(isDeliveryCoverageCovered(stored)).toBe(false);
  });

  it("skips a row promoted to its branch's current PR", async () => {
    await patchDetail(scope.detailId, { isCurrent: true });

    const counts = await readGitHubDeliveryCoverageCounts({
      organizationId: scope.organizationId,
      repositoryId: scope.repositoryId,
      repositoryFullName: REPOSITORY,
    });

    expect(counts.enrichedOrVisiblePrCount).toBe(1);
    expect(await selectGap(scope)).toEqual([]);
  });

  it("skips a row whose LOC already landed", async () => {
    await patchDetail(scope.detailId, { additions: 10, deletions: 2 });

    const counts = await readGitHubDeliveryCoverageCounts({
      organizationId: scope.organizationId,
      repositoryId: scope.repositoryId,
      repositoryFullName: REPOSITORY,
    });

    expect(counts.enrichedOrVisiblePrCount).toBe(1);
    expect(await selectGap(scope)).toEqual([]);
  });

  it("still selects a row missing only ONE LOC column", async () => {
    await patchDetail(scope.detailId, { additions: 10, deletions: null });

    expect(await selectGap(scope)).toEqual([
      expect.objectContaining({ number: GAP_PR }),
    ]);
  });

  it("skips a row attempted inside the debounce window", async () => {
    await patchDetail(scope.detailId, {
      lastRefreshAttemptAt: INSIDE_DEBOUNCE,
    });

    expect(await selectGap(scope)).toEqual([]);
  });

  it("offers the row again once the debounce window has passed", async () => {
    await patchDetail(scope.detailId, {
      lastRefreshAttemptAt: new Date(
        NOW.getTime() - RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS - 60_000
      ),
    });

    expect(await selectGap(scope)).toEqual([
      expect.objectContaining({ number: GAP_PR }),
    ]);
  });

  it("does not select an uncovered row with no session evidence behind it", async () => {
    const branchArtifactId = await withDb(async (db) => {
      const row = await db.pullRequestDetail.findUniqueOrThrow({
        where: { id: scope.detailId },
        select: { branchArtifactId: true },
      });
      return row.branchArtifactId;
    });
    const unlinked = await withDb((db) =>
      db.pullRequestDetail.create({
        data: {
          organizationId: scope.organizationId,
          repositoryId: scope.repositoryId,
          repositoryFullName: NORMALIZED,
          branchArtifactId,
          number: 9041,
          title: "unlinked history PR",
          isCurrent: false,
          additions: null,
          deletions: null,
        },
        select: { id: true },
      })
    );

    const targets = await selectGap(scope);

    expect(targets.map((target) => target.number)).toEqual([GAP_PR]);
    expect(targets.map((target) => target.pullRequestDetailId)).not.toContain(
      unlinked.id
    );
  });

  it("selects a PR linked only by a reviewing session", async () => {
    await withDb((db) =>
      db.artifactLink.update({
        where: { id: scope.linkId },
        data: { branchParticipation: BranchParticipationKind.Reviewed },
      })
    );

    const counts = await readCounts(scope);

    expect(counts.sessionLinkedPrCount).toBe(1);
    expect(counts.enrichedOrVisiblePrCount).toBe(0);
    expect(await selectGap(scope)).toEqual([
      expect.objectContaining({ pullRequestDetailId: scope.detailId }),
    ]);
  });

  it("selects a legacy refless session_pr link's only PR on the branch", async () => {
    await withDb((db) =>
      db.artifactLink.update({
        where: { id: scope.linkId },
        data: { metadata: { linkKind: SessionArtifactLinkKind.SessionPr } },
      })
    );

    const counts = await readCounts(scope);

    expect(counts.sessionLinkedPrCount).toBe(1);
    expect(counts.enrichedOrVisiblePrCount).toBe(0);
    expect(await selectGap(scope)).toEqual([
      expect.objectContaining({ pullRequestDetailId: scope.detailId }),
    ]);
  });

  it("does not use the legacy fallback once the branch holds a second PR", async () => {
    await withDb((db) =>
      db.artifactLink.update({
        where: { id: scope.linkId },
        data: { metadata: { linkKind: SessionArtifactLinkKind.SessionPr } },
      })
    );
    await addSiblingPr(scope, 9042);

    const counts = await readCounts(scope);

    expect(counts.sessionLinkedPrCount).toBe(0);
    expect(await selectGap(scope)).toEqual([]);
  });

  it("does not select a repo-less row when the repo has an id", async () => {
    await patchDetail(scope.detailId, { repositoryId: null });

    expect(await selectGap(scope)).toEqual([]);
  });

  it("does not leak a row across organizations", async () => {
    const other = await baseFixture();
    committedOrganizations.track(other.organizationId);

    const targets = await selectCoverageGapPullRequestTargets({
      organizationId: other.organizationId,
      repositoryId: scope.repositoryId,
      repositoryFullName: REPOSITORY,
      now: NOW,
    });

    expect(targets).toEqual([]);
  });
});

const committedOrganizations = createCommittedTestOrganizationTracker();
