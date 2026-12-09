import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { GitHubFetchMechanism } from "@repo/api/src/types/github-read-model";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { withDb } from "@repo/database";
import {
  type baseFixture,
  branchRef,
  findBranch,
  findPrByBranchNumber,
  PR_OBSERVED_AT,
  pullRequestRef,
  syncSession,
} from "./agent-session-pr-sync-helpers";

export const REPO = "acme/widgets";
export const NORMALIZED_REPO = normalizeRepoFullName(REPO);

export const CUTOFF = new Date("2026-08-22T00:00:00.000Z");
export const OLD_ATTEMPT = new Date("2026-08-01T00:00:00.000Z");
export const RECENT_ATTEMPT = new Date("2026-08-28T00:00:00.000Z");

export const ROLLBACK_OPTIONS = { maxWait: 5000, timeout: 20_000 };

export type StubShape = {
  fetchMechanism?: string;
  prState?: GitHubPRState;
  lastVerifiedAt?: Date | null;
  lastRefreshAttemptAt?: Date | null;
};

export async function syncPrRow(
  fx: Awaited<ReturnType<typeof baseFixture>>,
  branchName: string,
  prNumber: number,
  title?: string,
  repo: string = REPO
) {
  await syncSession({
    ...fx,
    artifactRefs: [
      branchRef(repo, branchName),
      pullRequestRef({
        repositoryFullName: repo,
        branchName,
        prNumber,
        ...(title ? { title } : {}),
      }),
    ],
  });
  const branch = await findBranch(
    fx.organizationId,
    normalizeRepoFullName(repo),
    branchName
  );
  if (!branch) {
    throw new Error(`branch ${branchName} did not materialize`);
  }
  const pr = await findPrByBranchNumber(branch.artifactId, prNumber);
  if (!pr) {
    throw new Error(`PR ${prNumber} did not materialize`);
  }
  return pr;
}

export async function seedStub(
  fx: Awaited<ReturnType<typeof baseFixture>>,
  branchName: string,
  prNumber: number,
  shape: StubShape,
  title?: string,
  repo: string = REPO
) {
  const pr = await syncPrRow(fx, branchName, prNumber, title, repo);
  await withDb((db) =>
    db.pullRequestDetail.update({ where: { id: pr.id }, data: shape })
  );
  return pr;
}

export function readStamp(id: string) {
  return withDb((db) =>
    db.pullRequestDetail.findUniqueOrThrow({
      where: { id },
      select: { lastVerifiedAt: true, prState: true },
    })
  );
}

export async function seedMixedPopulation(
  fx: Awaited<ReturnType<typeof baseFixture>>
) {
  const unresolvable = await seedStub(fx, "feature/unresolvable", 9001, {
    prState: GitHubPRState.Merged,
    lastVerifiedAt: PR_OBSERVED_AT,
    lastRefreshAttemptAt: OLD_ATTEMPT,
  });
  const selfHealing = await seedStub(fx, "feature/self-healing", 9002, {
    lastVerifiedAt: PR_OBSERVED_AT,
    lastRefreshAttemptAt: PR_OBSERVED_AT,
  });
  const postFix = await syncPrRow(fx, "feature/post-fix", 9003);
  const healthy = await seedStub(
    fx,
    "feature/healthy",
    9004,
    { lastVerifiedAt: PR_OBSERVED_AT, lastRefreshAttemptAt: OLD_ATTEMPT },
    "A real title"
  );
  const frozen = await seedStub(fx, "feature/frozen", 9005, {
    fetchMechanism: GitHubFetchMechanism.Graphql,
    lastVerifiedAt: PR_OBSERVED_AT,
    lastRefreshAttemptAt: OLD_ATTEMPT,
  });
  const recentlyAttempted = await seedStub(fx, "feature/recent", 9006, {
    lastVerifiedAt: PR_OBSERVED_AT,
    lastRefreshAttemptAt: RECENT_ATTEMPT,
  });
  const attemptedPostFix = await seedStub(
    fx,
    "feature/attempted-post-fix",
    9007,
    {
      lastVerifiedAt: null,
      lastRefreshAttemptAt: OLD_ATTEMPT,
    }
  );
  return {
    unresolvable,
    selfHealing,
    postFix,
    healthy,
    frozen,
    recentlyAttempted,
    attemptedPostFix,
  };
}

export const SECOND_REPO = "acme/gadgets";
export const NORMALIZED_SECOND_REPO = normalizeRepoFullName(SECOND_REPO);

export async function seedInterleavedEligible(
  fx: Awaited<ReturnType<typeof baseFixture>>
) {
  const attempts = [
    { repo: REPO, at: new Date("2026-08-01T00:00:00.000Z") },
    { repo: SECOND_REPO, at: new Date("2026-08-02T00:00:00.000Z") },
    { repo: REPO, at: new Date("2026-08-03T00:00:00.000Z") },
    { repo: SECOND_REPO, at: new Date("2026-08-04T00:00:00.000Z") },
    { repo: REPO, at: new Date("2026-08-05T00:00:00.000Z") },
  ];
  const seeded: { id: string; repo: string }[] = [];
  for (const [index, attempt] of attempts.entries()) {
    const pr = await seedStub(
      fx,
      `feature/eligible-${index}`,
      9100 + index,
      { lastVerifiedAt: PR_OBSERVED_AT, lastRefreshAttemptAt: attempt.at },
      undefined,
      attempt.repo
    );
    seeded.push({ id: pr.id, repo: attempt.repo });
  }
  return seeded;
}
