import { GitHubPRState } from "@repo/api/src/types/github";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { branchService } from "@/app/branches/branch-service";
import {
  pullRequestProviderLockHolderTxOptions,
  pullRequestProviderLockKey,
  pullRequestProviderLockTxOptions,
} from "@/app/branches/pull-request-provider-lock";
import {
  createCommittedBranchTestRunner,
  seedBranchTestContext,
} from "./branch-artifact-test-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const runCommittedBranchTest = createCommittedBranchTestRunner(
  seedBranchTestContext,
  () => Promise.resolve()
);

const PRISMA_DEFAULT_TRANSACTION_TIMEOUT_MS = 5000;

const HOLDER_LOCK_HOLD_MS = PRISMA_DEFAULT_TRANSACTION_TIMEOUT_MS + 2000;

const PULL_REQUEST_NUMBER = 7130;

describe.skipIf(!hasDatabase)("ISS-7130 PR-provider lock wait", () => {
  it("commits a contended Branch write instead of losing it to P2028", async () => {
    expect(HOLDER_LOCK_HOLD_MS).toBeGreaterThan(
      PRISMA_DEFAULT_TRANSACTION_TIMEOUT_MS
    );
    expect(HOLDER_LOCK_HOLD_MS).toBeLessThan(
      pullRequestProviderLockTxOptions.timeout
    );

    await runCommittedBranchTest(async (ctx) => {
      const branchName = "iss-7130/contended-provider-lock";
      const lockKey = pullRequestProviderLockKey({
        organizationId: ctx.organizationId,
        repositoryFullName: ctx.repositoryFullName,
        number: PULL_REQUEST_NUMBER,
      });
      const held = deferred<void>();
      const release = deferred<void>();
      const holder = withDb.tx(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0::bigint))`;
        held.resolve();
        await release.promise;
      }, pullRequestProviderLockHolderTxOptions);
      await held.promise;

      let settled = false;
      const waiter = branchService.upsertBranchArtifact({
        organizationId: ctx.organizationId,
        repositoryId: ctx.repositoryId,
        repositoryFullName: ctx.repositoryFullName,
        branchName,
        projectId: ctx.projectId,
        pullRequest: {
          githubId: `iss-7130-${ctx.organizationId}`,
          number: PULL_REQUEST_NUMBER,
          title: "Waits out the provider lock",
          htmlUrl: `https://github.com/${ctx.repositoryFullName}/pull/${PULL_REQUEST_NUMBER}`,
          state: GitHubPRState.Open,
        },
      });
      const observed = waiter.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        }
      );
      try {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, HOLDER_LOCK_HOLD_MS);
        });

        expect(settled).toBe(false);
      } finally {
        release.resolve();
        await Promise.allSettled([holder, observed]);
      }

      const [, result] = await Promise.all([holder, waiter]);
      if (!result.ok) {
        throw new Error(`Contended Branch write failed: ${result.error}`);
      }

      await expect(
        withDb((db) =>
          db.pullRequestDetail.findFirst({
            where: {
              organizationId: ctx.organizationId,
              number: PULL_REQUEST_NUMBER,
            },
            select: { branchArtifactId: true, githubId: true },
          })
        )
      ).resolves.toEqual({
        branchArtifactId: result.value.id,
        githubId: `iss-7130-${ctx.organizationId}`,
      });
    });
  });
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}
