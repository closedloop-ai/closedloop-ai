import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { describe, expect, it } from "vitest";
import { reconcilePullRequestProviderIdentityInTransaction } from "@/app/branches/pull-request-provider-identity";
import { joinAmbientTransactionForSessionSyncWrites } from "../utils/db-helpers";
import {
  baseFixture,
  branchRef,
  findBranch,
  pullRequestRef,
  seedRepo,
  syncSession,
} from "./agent-session-pr-sync-helpers";

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const REPO = "acme/widgets";

describeIfDb("desktop PR sync cross-branch identity (FEA-3917)", () => {
  it("App repo: syncing the same PR under a second branch artifact reconciles onto the one row instead of colliding", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const normalized = normalizeRepoFullName(REPO);
      const seeded = await seedRepo(fx.organizationId, REPO);

      await syncSession({
        ...fx,
        externalSessionId: "sess-a",
        artifactRefs: [
          branchRef(REPO, "feature/a"),
          pullRequestRef({
            repositoryFullName: REPO,
            prNumber: 42,
            branchName: "feature/a",
            state: GitHubPRState.Open,
          }),
        ],
      });
      await syncSession({
        ...fx,
        externalSessionId: "sess-b",
        artifactRefs: [
          branchRef(REPO, "feature/b"),
          pullRequestRef({
            repositoryFullName: REPO,
            prNumber: 42,
            branchName: "feature/b",
            state: GitHubPRState.Open,
          }),
        ],
      });

      const rows = await withDb((db) =>
        db.pullRequestDetail.findMany({
          where: {
            organizationId: fx.organizationId,
            repositoryId: seeded.repositoryId,
            number: 42,
          },
        })
      );
      expect(rows).toHaveLength(1);

      const branchA = await findBranch(
        fx.organizationId,
        normalized,
        "feature/a"
      );
      const branchB = await findBranch(
        fx.organizationId,
        normalized,
        "feature/b"
      );
      expect(rows[0]?.branchArtifactId).toBe(branchA?.artifactId);
      expect(branchA?.currentPullRequestDetailId).toBe(rows[0]?.id);
      expect(branchB?.currentPullRequestDetailId).toBeNull();
    });
  });

  it("repo-less: syncing the same PR under a second branch artifact reconciles onto the one row instead of colliding on the partial unique index", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const normalized = normalizeRepoFullName(REPO);

      await syncSession({
        ...fx,
        externalSessionId: "sess-a",
        artifactRefs: [
          branchRef(REPO, "feature/a"),
          pullRequestRef({
            repositoryFullName: REPO,
            prNumber: 77,
            branchName: "feature/a",
            state: GitHubPRState.Open,
          }),
        ],
      });
      await syncSession({
        ...fx,
        externalSessionId: "sess-b",
        artifactRefs: [
          branchRef(REPO, "feature/b"),
          pullRequestRef({
            repositoryFullName: REPO,
            prNumber: 77,
            branchName: "feature/b",
            state: GitHubPRState.Open,
          }),
        ],
      });

      const rows = await withDb((db) =>
        db.pullRequestDetail.findMany({
          where: {
            organizationId: fx.organizationId,
            repositoryFullName: normalized,
            number: 77,
          },
        })
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.repositoryId).toBeNull();
      const branchA = await findBranch(
        fx.organizationId,
        normalized,
        "feature/a"
      );
      expect(rows[0]?.branchArtifactId).toBe(branchA?.artifactId);
    });
  });

  it("cross-branch reconciliation is dedup-only: a later merged sync under branch B does not freshen branch A's row into a terminal-but-unadvanced state (lifecycle-consistency guard)", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const normalized = normalizeRepoFullName(REPO);

      await syncSession({
        ...fx,
        externalSessionId: "sess-a",
        artifactRefs: [
          branchRef(REPO, "feature/a"),
          pullRequestRef({
            repositoryFullName: REPO,
            prNumber: 66,
            branchName: "feature/a",
            state: GitHubPRState.Open,
          }),
        ],
      });
      const branchA = await findBranch(
        fx.organizationId,
        normalized,
        "feature/a"
      );
      const before = await withDb((db) =>
        db.pullRequestDetail.findFirst({
          where: { branchArtifactId: branchA?.artifactId, number: 66 },
        })
      );
      expect(before?.prState).toBe(GitHubPRState.Open);

      await syncSession({
        ...fx,
        externalSessionId: "sess-b",
        artifactRefs: [
          branchRef(REPO, "feature/b"),
          pullRequestRef({
            repositoryFullName: REPO,
            prNumber: 66,
            branchName: "feature/b",
            state: GitHubPRState.Merged,
            observedAt: new Date("2026-07-11T10:00:00.000Z").toISOString(),
          }),
        ],
      });

      const rows = await withDb((db) =>
        db.pullRequestDetail.findMany({
          where: {
            organizationId: fx.organizationId,
            repositoryFullName: normalized,
            number: 66,
          },
        })
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.branchArtifactId).toBe(branchA?.artifactId);
      expect(rows[0]?.prState).toBe(GitHubPRState.Open);
      expect(rows[0]?.fetchObservedAt?.toISOString()).toBe(
        before?.fetchObservedAt?.toISOString()
      );
      const artifactA = await withDb((db) =>
        db.artifact.findUnique({
          where: { id: branchA?.artifactId },
          select: { status: true },
        })
      );
      expect(artifactA?.status).toBe(GitHubPRState.Open);
    });
  });

  it("adoption + cross-branch re-sync converges on the adopted row (AC5, repo-less -> adopted across two branch artifacts)", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const normalized = normalizeRepoFullName(REPO);

      await syncSession({
        ...fx,
        externalSessionId: "sess-a",
        artifactRefs: [
          branchRef(REPO, "feature/a"),
          pullRequestRef({
            repositoryFullName: REPO,
            prNumber: 88,
            branchName: "feature/a",
            state: GitHubPRState.Open,
          }),
        ],
      });
      const seeded = await seedRepo(fx.organizationId, REPO);
      await withDb((db) =>
        reconcilePullRequestProviderIdentityInTransaction(db, {
          organizationId: fx.organizationId,
          repositoryFullName: normalized,
          number: 88,
          repositoryId: seeded.repositoryId,
          githubId: "PR_kwDO_fea3917_88",
        })
      );

      await syncSession({
        ...fx,
        externalSessionId: "sess-b",
        artifactRefs: [
          branchRef(REPO, "feature/b"),
          pullRequestRef({
            repositoryFullName: REPO,
            prNumber: 88,
            branchName: "feature/b",
            state: GitHubPRState.Open,
          }),
        ],
      });

      const rows = await withDb((db) =>
        db.pullRequestDetail.findMany({
          where: {
            organizationId: fx.organizationId,
            repositoryFullName: normalized,
            number: 88,
          },
        })
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.repositoryId).toBe(seeded.repositoryId);
      expect(rows[0]?.githubId).toBe("PR_kwDO_fea3917_88");
    });
  });

  it("adoption skew: an adopted row is reconciled (not duplicated) when a later sync cannot resolve the repositoryId", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const normalized = normalizeRepoFullName(REPO);

      await syncSession({
        ...fx,
        externalSessionId: "sess-a",
        artifactRefs: [
          branchRef(REPO, "feature/a"),
          pullRequestRef({
            repositoryFullName: REPO,
            prNumber: 55,
            branchName: "feature/a",
            state: GitHubPRState.Open,
          }),
        ],
      });
      const seeded = await seedRepo(fx.organizationId, REPO);
      await withDb((db) =>
        reconcilePullRequestProviderIdentityInTransaction(db, {
          organizationId: fx.organizationId,
          repositoryFullName: normalized,
          number: 55,
          repositoryId: seeded.repositoryId,
          githubId: "PR_kwDO_fea3917_55",
        })
      );

      await withDb((db) =>
        db.gitHubInstallation.updateMany({
          where: { organizationId: fx.organizationId },
          data: { status: GitHubInstallationStatus.SUSPENDED },
        })
      );
      await syncSession({
        ...fx,
        externalSessionId: "sess-b",
        artifactRefs: [
          branchRef(REPO, "feature/b"),
          pullRequestRef({
            repositoryFullName: REPO,
            prNumber: 55,
            branchName: "feature/b",
            state: GitHubPRState.Open,
          }),
        ],
      });

      const rows = await withDb((db) =>
        db.pullRequestDetail.findMany({
          where: {
            organizationId: fx.organizationId,
            repositoryFullName: normalized,
            number: 55,
          },
        })
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.repositoryId).toBe(seeded.repositoryId);
    });
  });
});
