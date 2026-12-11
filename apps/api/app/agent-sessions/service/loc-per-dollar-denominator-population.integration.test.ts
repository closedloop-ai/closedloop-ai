import { LinkType } from "@repo/api/src/types/artifact";
import {
  BranchParticipationKind,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { LocPerDollarCoverageState } from "@repo/api/src/types/loc-per-dollar-coverage";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
  linkValidSessionToBranch,
  type TestSessionCostColumns,
} from "@/__tests__/utils/db-helpers";
import { relinkPullRequestBranchInTransaction } from "@/app/branches/pull-request-branch-relink";
import { buildUsageSummary } from "./usage-summary";

const probeSeam = vi.hoisted(() => ({
  beforeProbe: null as (() => Promise<void>) | null,
  calls: 0,
}));

vi.mock("./loc-per-dollar-coverage", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./loc-per-dollar-coverage")>();
  return {
    ...actual,
    readLocPerDollarCoverageCounts: async (
      ...args: Parameters<typeof actual.readLocPerDollarCoverageCounts>
    ) => {
      if (probeSeam.beforeProbe) {
        probeSeam.calls += 1;
        await probeSeam.beforeProbe();
      }
      return await actual.readLocPerDollarCoverageCounts(...args);
    },
  };
});

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committed = createCommittedTestOrganizationTracker();

afterEach(async () => {
  probeSeam.beforeProbe = null;
  probeSeam.calls = 0;
  await committed.cleanup();
});

const WINDOW_START = "2026-07-01T00:00:00.000Z";
const WINDOW_END = "2026-07-31T23:59:59.999Z";
const IN_WINDOW = new Date("2026-07-10T09:00:00.000Z");
const BEFORE_WINDOW = new Date("2026-05-02T09:00:00.000Z");
const MERGED_AT = new Date("2026-07-15T12:00:00.000Z");
const LAST_VERIFIED_AT = new Date("2026-07-15T13:00:00.000Z");

const PR_ADDITIONS = 600;
const PR_DELETIONS = 400;
const MERGED_LOC = PR_ADDITIONS + PR_DELETIONS;

const SHIPPED_COST = 2;
const UNSHIPPED_COST = 6;
const OUT_OF_WINDOW_COST = 500;

function meteredCost(estimatedCost: number): TestSessionCostColumns {
  return { estimatedCost, billingMode: "api", dataRevision: 1 };
}

describeIfDb("LOC/$ denominator population (ISS-7705 AC3)", () => {
  it("divides by no-push session cost alongside the merged-PR session's", async () => {
    const { organizationId, userId } = await seedOrgWithOwner();
    await seedMergedPrSessionAt(organizationId, userId, "shipped");
    await createTestSessionDetail({
      organizationId,
      userId,
      label: "no-push",
      sessionTimestamp: IN_WINDOW,
      cost: meteredCost(UNSHIPPED_COST),
    });

    const summary = await buildUsageSummary(usageInput(organizationId));

    expect(summary.totalSessions).toBe(2);
    expect(summary.apiEstimatedCost).toBe(SHIPPED_COST + UNSHIPPED_COST);
    expect(summary.mergedLocPerDollar).toBeCloseTo(
      MERGED_LOC / (SHIPPED_COST + UNSHIPPED_COST),
      6
    );
    expect(summary.mergedLocPerDollarCoverage).toMatchObject({
      state: LocPerDollarCoverageState.Complete,
      numeratorSessionCount: 1,
      denominatorSessionCount: 2,
      excludedSessionCount: 0,
    });
  });

  it("keeps a no-push session outside the window out of the divisor", async () => {
    const { organizationId, userId } = await seedOrgWithOwner();
    await seedMergedPrSessionAt(organizationId, userId, "shipped");
    await createTestSessionDetail({
      organizationId,
      userId,
      label: "no-push-in",
      sessionTimestamp: IN_WINDOW,
      cost: meteredCost(UNSHIPPED_COST),
    });
    await createTestSessionDetail({
      organizationId,
      userId,
      label: "no-push-out",
      sessionTimestamp: BEFORE_WINDOW,
      cost: meteredCost(OUT_OF_WINDOW_COST),
    });

    const summary = await buildUsageSummary(usageInput(organizationId));

    expect(summary.totalSessions).toBe(2);
    expect(summary.apiEstimatedCost).toBe(SHIPPED_COST + UNSHIPPED_COST);
  });

  it("counts a session that reached two merged PRs once in the numerator cohort", async () => {
    const { organizationId, userId } = await seedOrgWithOwner();
    const first = await seedMergedPrBranch(organizationId, "dedup-a");
    const second = await seedMergedPrBranch(organizationId, "dedup-b");
    const sessionArtifactId = await linkValidSessionToBranch({
      organizationId,
      userId,
      branchArtifactId: first,
      label: "dedup",
      sessionTimestamp: IN_WINDOW,
      linkKind: SessionArtifactLinkKind.SessionPr,
      cost: meteredCost(SHIPPED_COST),
    });
    await withDb((db) =>
      db.artifactLink.create({
        data: {
          organizationId,
          sourceId: sessionArtifactId,
          targetId: second,
          linkType: LinkType.RelatesTo,
          metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
        },
      })
    );

    const summary = await buildUsageSummary(usageInput(organizationId));

    expect(summary.totalSessions).toBe(1);
    expect(summary.apiEstimatedCost).toBe(SHIPPED_COST);
    expect(summary.mergedPrCount).toBe(2);
    expect(summary.mergedLocPerDollarCoverage).toMatchObject({
      state: LocPerDollarCoverageState.Complete,
      numeratorSessionCount: 1,
      denominatorSessionCount: 1,
      excludedSessionCount: 0,
    });
  });

  it("does not count a copy whose canonical copy is outside the divisor as covered", async () => {
    const { organizationId, userId } = await seedOrgWithOwner();
    const branchArtifactId = await seedMergedPrBranch(organizationId, "copy");
    const { canonical, copy } = await seedTwoMachineSession(
      organizationId,
      userId
    );
    await withDb((db) =>
      db.artifactLink.create({
        data: {
          organizationId,
          sourceId: copy,
          targetId: branchArtifactId,
          linkType: LinkType.RelatesTo,
          branchParticipation: BranchParticipationKind.Wrote,
          metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
        },
      })
    );

    const summary = await buildUsageSummary(usageInput(organizationId));

    expect(canonical).not.toBe(copy);
    expect(summary.totalSessions).toBe(0);
    expect(summary.mergedLocPerDollarCoverage).toMatchObject({
      numeratorSessionCount: 1,
      excludedSessionCount: 1,
    });
  });
});

describeIfDb("LOC/$ coverage probe snapshot (ISS-7694)", () => {
  it("counts the numerator's session when a relink commits between the merged-PR read and the probe", async () => {
    const { organizationId, userId } = await seedOrgWithOwner();
    const label = "relinked";
    const repositoryFullName = `acme/${label}`;
    const sourceBranchId = await seedMergedPrBranch(organizationId, label);
    await linkValidSessionToBranch({
      organizationId,
      userId,
      branchArtifactId: sourceBranchId,
      label,
      sessionTimestamp: IN_WINDOW,
      metadata: {
        linkKind: SessionArtifactLinkKind.SessionPr,
        repositoryFullName,
        prNumber: 1,
        relationTypes: [SessionPrRelationType.Created],
      },
      cost: meteredCost(SHIPPED_COST),
    });
    const targetBranchId = await seedBranch(organizationId, `${label}-target`);
    const pullRequest = await withDb((db) =>
      db.pullRequestDetail.findFirstOrThrow({
        where: { organizationId, branchArtifactId: sourceBranchId },
        select: { id: true },
      })
    );

    let release: (() => void) | undefined;
    const seamReached = new Promise<void>((resolve) => {
      release = resolve;
    });
    const relinked = seamReached.then(() =>
      withDb.tx((tx) =>
        relinkPullRequestBranchInTransaction(tx, {
          organizationId,
          pullRequestDetailId: pullRequest.id,
          branchArtifactId: targetBranchId,
          repositoryFullName,
          pullRequestNumber: 1,
        })
      )
    );
    probeSeam.beforeProbe = async () => {
      release?.();
      await relinked;
    };
    const summary = await buildUsageSummary(usageInput(organizationId));
    probeSeam.beforeProbe = null;

    expect(probeSeam.calls).toBe(1);
    expect(await relinked).toBe(true);
    expect(summary.mergedLocPerDollar).toBeCloseTo(
      MERGED_LOC / SHIPPED_COST,
      6
    );
    expect(summary.mergedLocPerDollarCoverage).toMatchObject({
      state: LocPerDollarCoverageState.Complete,
      numeratorSessionCount: 1,
      excludedSessionCount: 0,
    });
  });
});

function usageInput(organizationId: string) {
  return {
    organizationId,
    filters: { startDate: WINDOW_START, endDate: WINDOW_END },
  };
}

async function seedOrgWithOwner(): Promise<{
  organizationId: string;
  userId: string;
}> {
  const organizationId = await committed.create();
  const owner = await createTestUser(organizationId);
  return { organizationId, userId: owner.id };
}

async function seedBranch(
  organizationId: string,
  label: string
): Promise<string> {
  return await withDb(async (db) => {
    const branch = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: `branch-${label}`,
        status: BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: branch.id,
        organizationId,
        repositoryFullName: `acme/${label}`,
        branchName: label,
      },
      select: { artifactId: true },
    });
    return branch.id;
  });
}

async function seedMergedPrBranch(
  organizationId: string,
  label: string
): Promise<string> {
  const branchArtifactId = await seedBranch(organizationId, label);
  return await withDb(async (db) => {
    const pr = await db.pullRequestDetail.create({
      data: {
        organizationId,
        branchArtifactId,
        number: 1,
        repositoryFullName: `acme/${label}`,
        prState: GitHubPRState.Merged,
        mergedAt: MERGED_AT,
        additions: PR_ADDITIONS,
        deletions: PR_DELETIONS,
        isCurrent: true,
        lastVerifiedAt: LAST_VERIFIED_AT,
      },
      select: { id: true },
    });
    await db.branchDetail.update({
      where: { artifactId: branchArtifactId },
      data: { currentPullRequestDetailId: pr.id },
      select: { artifactId: true },
    });
    return branchArtifactId;
  });
}

async function seedMergedPrSessionAt(
  organizationId: string,
  userId: string,
  label: string
): Promise<string> {
  const branchArtifactId = await seedMergedPrBranch(organizationId, label);
  return await linkValidSessionToBranch({
    organizationId,
    userId,
    branchArtifactId,
    label,
    sessionTimestamp: IN_WINDOW,
    linkKind: SessionArtifactLinkKind.SessionPr,
    cost: meteredCost(SHIPPED_COST),
  });
}

async function seedTwoMachineSession(
  organizationId: string,
  userId: string
): Promise<{ canonical: string; copy: string }> {
  const ids: string[] = [];
  for (const label of ["two-machine-a", "two-machine-b"]) {
    ids.push(
      await createTestSessionDetail({
        organizationId,
        userId,
        label,
        sessionTimestamp: IN_WINDOW,
        cost: meteredCost(SHIPPED_COST),
      })
    );
  }
  const rows = await withDb((db) =>
    db.sessionDetail.findMany({
      where: { artifactId: { in: ids } },
      select: { artifactId: true, computeTargetId: true },
      orderBy: { computeTargetId: "asc" },
    })
  );
  const [canonical, copy] = rows.map((row) => row.artifactId);
  if (!(canonical && copy)) {
    throw new Error("seedTwoMachineSession created fewer than two sessions");
  }
  const externalSessionId = `two-machine-${organizationId}`;
  await withDb(async (db) => {
    await db.sessionDetail.update({
      where: { artifactId: canonical },
      data: {
        externalSessionId,
        sessionStartedAt: BEFORE_WINDOW,
        lastActivityAt: BEFORE_WINDOW,
      },
      select: { artifactId: true },
    });
    await db.sessionDetail.update({
      where: { artifactId: copy },
      data: { externalSessionId, lastActivityAt: BEFORE_WINDOW },
      select: { artifactId: true },
    });
  });
  return { canonical, copy };
}
