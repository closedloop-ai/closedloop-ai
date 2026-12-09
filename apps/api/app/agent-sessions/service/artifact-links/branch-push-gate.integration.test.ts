import {
  ArtifactType,
  BranchPushSource,
  LinkType,
} from "@repo/api/src/types/artifact";
import { CollaboratorArtifactType } from "@repo/api/src/types/artifact-collaborators";
import { BranchStatus } from "@repo/api/src/types/branch";
import { BranchPersonProvider } from "@repo/api/src/types/branch-identity";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  BRANCH_PUSH_METHOD_VALUES,
  SessionArtifactLinkKind,
  SessionPrRelationType,
  type SyncedArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { artifactCollaboratorsService } from "@/app/artifacts/collaborators/service";
import { SessionIngestWorkBudget } from "../ingest-work-budget";
import { persistSessionBranchArtifactLinks } from "./branch-links";
import {
  BRANCH_RETRY_WRITE_CHUNK_SIZE,
  BranchMaterializationRetryState,
} from "./branch-materialization-retry";
import { drainBranchMaterializationRetries } from "./branch-materialization-retry-drain";
import { BranchMaterializationRetryTerminalReason } from "./branch-materialization-retry-monitor";
import {
  BranchMaterializationRetryPolicy,
  BranchMaterializationRetryReason,
} from "./branch-materialization-retry-policy";
import { persistSessionPrArtifactLinks } from "./pr-links";
import { persistSessionPullRequestDetails } from "./pull-request-details";
import { resolveSessionRepositoryIdentity } from "./repository-authority";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const REPO_FULL_NAME = "acme/web";
const OBSERVED_AT = "2026-08-20T12:00:00.000Z";
const PUSHED_AT = "2026-08-20T13:00:00.000Z";
const GIT_PUSH_METHOD = BRANCH_PUSH_METHOD_VALUES[0];

describeIfDb("session branch push gate (ISS-8148, real Postgres)", () => {
  it("defers a local-only branch, then links retroactively on the push re-sync", async () => {
    await autoRollbackTransaction(async () => {
      const fx = await seedSessionFixture("iss8148-defer");
      const branchName = "feat/iss8148-local";

      await syncBranchLane(fx, [localOnlyRef(branchName)]);

      expect(await branchRowCount(fx.organizationId, branchName)).toBe(0);
      expect(await sessionLinkCount(fx)).toBe(0);
      expect(await retryRowCount(fx, branchName)).toBe(1);

      await syncBranchLane(fx, [localOnlyRef(branchName), pushRef(branchName)]);

      const branch = await readBranchRow(fx.organizationId, branchName);
      expect(branch).toMatchObject({
        firstPushedAt: new Date(PUSHED_AT),
        pushSource: BranchPushSource.Session,
      });
      expect(await sessionLinkCount(fx)).toBe(1);
      const owner = await withDb((db) =>
        db.artifact.findUniqueOrThrow({
          where: { id: fx.sessionArtifactId },
          select: { createdById: true },
        })
      );
      const branchId = await withDb((db) =>
        db.branchDetail.findFirstOrThrow({
          where: { organizationId: fx.organizationId, branchName },
          select: { artifactId: true },
        })
      );
      const readCollaborators = () =>
        artifactCollaboratorsService.readBatch(fx.organizationId, {
          artifactType: CollaboratorArtifactType.Branch,
          artifactIds: [branchId.artifactId],
        });
      const collaborators = await readCollaborators();
      expect(collaborators.results[0]?.collaborators.people).toEqual([
        expect.objectContaining({
          provider: BranchPersonProvider.ClosedLoop,
          userId: owner.createdById,
        }),
      ]);
      await syncBranchLane(fx, [localOnlyRef(branchName), pushRef(branchName)]);
      expect(await sessionLinkCount(fx)).toBe(1);
      expect(await readCollaborators()).toEqual(collaborators);
    });
  });

  it("advances updatedAt only when a batched push wins the earliest timestamp", async () => {
    await autoRollbackTransaction(async () => {
      const fx = await seedSessionFixture("iss9278-updated-at");
      const branchName = "feat/iss9278-push";
      await syncBranchLane(fx, [pushRef(branchName)]);
      const old = new Date("2026-01-01T00:00:00Z");
      await withDb((db) =>
        db.branchDetail.updateMany({
          where: { organizationId: fx.organizationId, branchName },
          data: { firstPushedAt: null, updatedAt: old },
        })
      );
      await syncBranchLane(fx, [pushRef(branchName)]);
      const read = () =>
        withDb((db) =>
          db.branchDetail.findFirstOrThrow({
            where: { organizationId: fx.organizationId, branchName },
            select: { updatedAt: true, firstPushedAt: true },
          })
        );
      const updated = await read();
      expect(updated.updatedAt.getTime()).toBeGreaterThan(old.getTime());
      expect(updated.firstPushedAt).toEqual(new Date(PUSHED_AT));
      await syncBranchLane(fx, [pushRef(branchName)]);
      expect(await read()).toEqual(updated);
    });
  });

  it("keeps same-batch PR head evidence behind the gated PR lanes in production order", async () => {
    await autoRollbackTransaction(async () => {
      const fx = await seedSessionFixture("iss8148-lane");
      const branchName = "feat/iss8148-pr";
      const refs: SyncedArtifactRef[] = [
        localOnlyRef(branchName),
        {
          kind: ArtifactRefTargetKind.PullRequest,
          repositoryFullName: REPO_FULL_NAME,
          prNumber: 7,
          branchName,
          method: ArtifactRefMethod.PrCreateOutput,
          relation: ArtifactRefRelation.Created,
          observedAt: OBSERVED_AT,
        },
      ];

      await withDb(async (db) => {
        const authority = await resolveAuthority(db, fx.organizationId, refs);
        await persistSessionBranchArtifactLinks(
          db,
          fx.organizationId,
          fx.sessionArtifactId,
          refs,
          authority
        );
        expect(await branchRowCount(fx.organizationId, branchName)).toBe(0);
        expect(await sessionLinkCount(fx)).toBe(0);
        expect(await retryRowCount(fx, branchName)).toBe(1);

        const pullRequestDetails = await persistSessionPullRequestDetails(
          db,
          fx.organizationId,
          fx.sessionArtifactId,
          refs,
          authority,
          { shouldUpdatePullRequestLinks: true }
        );
        await persistSessionPrArtifactLinks(
          db,
          fx.organizationId,
          fx.sessionArtifactId,
          [
            {
              repositoryFullName: REPO_FULL_NAME,
              prNumber: 7,
              relationType: SessionPrRelationType.Created,
            },
          ],
          pullRequestDetails.details
        );
      });

      const branch = await readBranchRow(fx.organizationId, branchName);
      expect(branch).toMatchObject({
        firstPushedAt: new Date(OBSERVED_AT),
        pushSource: BranchPushSource.Session,
      });
      expect(await sessionLinkCount(fx)).toBe(1);
      expect(await readSessionBranchLinkMetadata(fx, branchName)).toMatchObject(
        {
          linkKinds: expect.arrayContaining([
            SessionArtifactLinkKind.SessionBranch,
            SessionArtifactLinkKind.SessionPr,
          ]),
          prNumber: 7,
          prRefs: [
            {
              repositoryFullName: REPO_FULL_NAME,
              prNumber: 7,
              relationTypes: [SessionPrRelationType.Created],
            },
          ],
          repositoryFullName: REPO_FULL_NAME,
        }
      );
      expect(
        (
          (await readSessionBranchLinkMetadata(fx, branchName)) as Record<
            string,
            unknown
          >
        ).branchLinked
      ).toBeUndefined();
      expect(await retryRowCount(fx, branchName)).toBe(0);
    });
  });

  it("keeps linking to a legacy no-evidence row and heals it with zero deletions", async () => {
    await autoRollbackTransaction(async () => {
      const fx = await seedSessionFixture("iss8148-legacy");
      const branchName = "feat/iss8148-legacy";
      await withDb(async (db) => {
        const artifact = await db.artifact.create({
          data: {
            organizationId: fx.organizationId,
            type: ArtifactType.Branch,
            name: branchName,
            status: BranchStatus.Open,
          },
          select: { id: true },
        });
        await db.branchDetail.create({
          data: {
            artifactId: artifact.id,
            organizationId: fx.organizationId,
            repositoryFullName: REPO_FULL_NAME,
            branchName,
            firstPushedAt: null,
            pushSource: null,
          },
          select: { artifactId: true },
        });
      });

      await syncBranchLane(fx, [localOnlyRef(branchName)]);
      expect(await branchRowCount(fx.organizationId, branchName)).toBe(1);
      expect(await sessionLinkCount(fx)).toBe(1);
      expect(
        (await readBranchRow(fx.organizationId, branchName))?.firstPushedAt
      ).toBeNull();

      await syncBranchLane(fx, [pushRef(branchName)]);
      expect(await branchRowCount(fx.organizationId, branchName)).toBe(1);
      expect(await readBranchRow(fx.organizationId, branchName)).toMatchObject({
        firstPushedAt: new Date(PUSHED_AT),
        pushSource: BranchPushSource.Session,
      });
      expect(await sessionLinkCount(fx)).toBe(1);
    });
  });
});

describeIfDb(
  "session branch materialization budget overflow (ISS-8186, real Postgres)",
  () => {
    it("defers the over-budget tail durably, and the cron drain settles every deferred identity", async () => {
      await autoRollbackTransaction(
        async () => {
          const fx = await seedSessionFixture("iss8186-overflow");
          await fileSessionIntoProject(fx);
          const branchNames = overflowBranchNames(BUDGET + OVERFLOW);

          await syncBranchLane(fx, branchNames.map(pushRef));

          expect(await branchRowTotal(fx.organizationId)).toBe(BUDGET);
          expect(await sessionLinkCount(fx)).toBe(BUDGET);
          expect(await retryRowTotal(fx)).toBe(OVERFLOW);

          const summary = await drainBranchMaterializationRetries(
            afterRetryBackoff(),
            OVERFLOW
          );

          expect(summary).toMatchObject({
            claimed: OVERFLOW,
            succeeded: OVERFLOW,
            rescheduled: 0,
            terminal: 0,
            deadLettered: 0,
            failed: 0,
          });
          expect(await branchRowTotal(fx.organizationId)).toBe(
            BUDGET + OVERFLOW
          );
          expect(await sessionLinkCount(fx)).toBe(BUDGET + OVERFLOW);
          expect(await retryRowTotal(fx)).toBe(0);
          expect(await filedBranchTotal(fx.organizationId)).toBe(0);
        },
        { maxWait: HEAVY_CASE_TX_MS, timeout: HEAVY_CASE_TX_MS }
      );
    });

    it("leaves PR-vouched branch refs to the PR-detail retry path, not the branch lane overflow", async () => {
      await autoRollbackTransaction(
        async () => {
          const fx = await seedSessionFixture("iss8186-prvouch");
          const vouched = "feat/iss8186-pr-vouched";
          const refs: SyncedArtifactRef[] = [
            ...overflowBranchNames(BUDGET).map(pushRef),
            localOnlyRef(vouched),
            {
              kind: ArtifactRefTargetKind.PullRequest,
              repositoryFullName: REPO_FULL_NAME,
              prNumber: 8186,
              branchName: vouched,
              method: ArtifactRefMethod.PrCreateOutput,
              relation: ArtifactRefRelation.Created,
              observedAt: OBSERVED_AT,
            },
          ];

          await syncBranchLane(fx, refs);

          expect(await branchRowCount(fx.organizationId, vouched)).toBe(0);
          expect(await retryRowCount(fx, vouched)).toBe(1);

          const summary = await drainBranchMaterializationRetries(
            afterRetryBackoff(),
            1
          );

          expect(summary).toMatchObject({ succeeded: 0, rescheduled: 1 });
          expect(await branchRowCount(fx.organizationId, vouched)).toBe(0);
          expect(await sessionLinkCount(fx)).toBe(BUDGET);
          expect(await retryRowCount(fx, vouched)).toBe(1);
        },
        { maxWait: HEAVY_CASE_TX_MS, timeout: HEAVY_CASE_TX_MS }
      );
    });

    it("accepts an enqueue that spans more than one bulk-write statement", async () => {
      await autoRollbackTransaction(
        async () => {
          const fx = await seedSessionFixture("iss8186-chunked");
          const branchNames = overflowBranchNames(BUDGET + OVER_CEILING);

          await syncBranchLane(fx, branchNames.map(pushRef));

          expect(OVER_CEILING).toBeGreaterThan(BRANCH_RETRY_WRITE_CHUNK_SIZE);
          expect(await retryRowTotal(fx)).toBe(OVER_CEILING);
          expect(await branchRowTotal(fx.organizationId)).toBe(BUDGET);
        },
        { maxWait: HEAVY_CASE_TX_MS, timeout: HEAVY_CASE_TX_MS }
      );
    });
  }
);

describeIfDb(
  "branch materialization retry revival (ISS-8229, real Postgres)",
  () => {
    it("restarts the horizon on revival, so the first retryable drain reschedules instead of dead-lettering", async () => {
      await autoRollbackTransaction(async () => {
        const fx = await seedSessionFixture("iss8229-revive");
        const branchName = "feat/iss8229-revived";

        await syncBranchLane(fx, [localOnlyRef(branchName)]);
        expect(await retryRowCount(fx, branchName)).toBe(1);

        const staleCreatedAt = new Date(
          Date.now() - BranchMaterializationRetryPolicy.MaxHorizonMs - DAY_MS
        );
        await withDb((db) =>
          db.branchMaterializationRetry.updateMany({
            where: {
              organizationId: fx.organizationId,
              sourceArtifactId: fx.sessionArtifactId,
              repositoryFullName: REPO_FULL_NAME,
              branchName,
            },
            data: {
              state: BranchMaterializationRetryState.Terminal,
              reason: BranchMaterializationRetryTerminalReason.DefaultBranch,
              attempts: 4,
              createdAt: staleCreatedAt,
            },
          })
        );

        await syncBranchLane(fx, [localOnlyRef(branchName)]);

        const revivedRow = await readRetryRow(fx, branchName);
        expect(revivedRow?.state).toBe(BranchMaterializationRetryState.Pending);
        expect(revivedRow?.attempts).toBe(0);

        const summary = await drainBranchMaterializationRetries(
          afterRetryBackoff(),
          1
        );

        expect(summary).toMatchObject({
          claimed: 1,
          rescheduled: 1,
          deadLettered: 0,
          terminal: 0,
          failed: 0,
        });
        const rescheduled = await readRetryRow(fx, branchName);
        expect(rescheduled?.state).toBe(
          BranchMaterializationRetryState.Pending
        );
        expect(rescheduled?.reason).toBe(
          BranchMaterializationRetryReason.AuthorityUnavailable
        );
        expect(revivedRow?.createdAt.getTime()).toBeGreaterThan(
          staleCreatedAt.getTime()
        );
      });
    });
  }
);

type SessionFixture = {
  organizationId: string;
  sessionArtifactId: string;
};

const BUDGET = SessionIngestWorkBudget.BranchMaterializationsPerSession;

const OVERFLOW = 7;

const OVER_CEILING = 4682;

const HEAVY_CASE_TX_MS = 12_000;

const DAY_MS = 24 * 60 * 60 * 1000;

function overflowBranchNames(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => `feat/iss8186-${String(index).padStart(5, "0")}`
  );
}

function afterRetryBackoff(): Date {
  return new Date(
    Date.now() + BranchMaterializationRetryPolicy.BaseDelayMs * 2
  );
}

function localOnlyRef(branchName: string): SyncedArtifactRef {
  return {
    kind: ArtifactRefTargetKind.Branch,
    repositoryFullName: REPO_FULL_NAME,
    branchName,
    method: ArtifactRefMethod.GitCommand,
    relation: ArtifactRefRelation.Created,
    observedAt: OBSERVED_AT,
  };
}

function pushRef(branchName: string): SyncedArtifactRef {
  return {
    kind: ArtifactRefTargetKind.Branch,
    repositoryFullName: REPO_FULL_NAME,
    branchName,
    method: GIT_PUSH_METHOD,
    relation: ArtifactRefRelation.Output,
    observedAt: PUSHED_AT,
  };
}

async function seedSessionFixture(slug: string): Promise<SessionFixture> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  return withDb(async (db) => {
    const session = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Session,
        name: `session-${slug}`,
        status: SESSION_STATUS.ACTIVE,
        createdById: user.id,
      },
      select: { id: true },
    });
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: `machine-${slug}`,
        platform: "darwin",
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId,
        artifactId: session.id,
        computeTargetId: computeTarget.id,
        externalSessionId: `ext-${slug}`,
        harness: "claude",
        sessionStartedAt: new Date(OBSERVED_AT),
        sessionUpdatedAt: new Date(OBSERVED_AT),
        lastActivityAt: new Date(OBSERVED_AT),
      },
      select: { artifactId: true },
    });
    await db.publicRepository.create({
      data: {
        organizationId,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: `repo-${session.id}`,
          fullName: REPO_FULL_NAME,
        }),
        owner: "acme",
        name: "web",
        htmlUrl: `https://github.com/${REPO_FULL_NAME}`,
      },
      select: { id: true },
    });
    return { organizationId, sessionArtifactId: session.id };
  });
}

type LaneDb = Parameters<Parameters<typeof withDb>[0]>[0];

function resolveAuthority(
  db: LaneDb,
  organizationId: string,
  refs: SyncedArtifactRef[]
) {
  return resolveSessionRepositoryIdentity(db, organizationId, [
    { artifactRefs: refs } as Parameters<
      typeof resolveSessionRepositoryIdentity
    >[2][number],
  ]).then((probe) => probe.authorities);
}

async function syncBranchLane(
  fx: SessionFixture,
  refs: SyncedArtifactRef[]
): Promise<void> {
  await withDb(async (db) => {
    const authority = await resolveAuthority(db, fx.organizationId, refs);
    await persistSessionBranchArtifactLinks(
      db,
      fx.organizationId,
      fx.sessionArtifactId,
      refs,
      authority
    );
  });
}

function branchRowCount(
  organizationId: string,
  branchName: string
): Promise<number> {
  return withDb((db) =>
    db.branchDetail.count({
      where: { organizationId, repositoryFullName: REPO_FULL_NAME, branchName },
    })
  );
}

function readBranchRow(organizationId: string, branchName: string) {
  return withDb((db) =>
    db.branchDetail.findFirst({
      where: { organizationId, repositoryFullName: REPO_FULL_NAME, branchName },
      select: { artifactId: true, firstPushedAt: true, pushSource: true },
    })
  );
}

function sessionLinkCount(fx: SessionFixture): Promise<number> {
  return withDb((db) =>
    db.artifactLink.count({
      where: {
        organizationId: fx.organizationId,
        sourceId: fx.sessionArtifactId,
        linkType: LinkType.RelatesTo,
        target: { type: ArtifactType.Branch },
      },
    })
  );
}

function readSessionBranchLinkMetadata(fx: SessionFixture, branchName: string) {
  return withDb((db) =>
    db.artifactLink
      .findFirst({
        where: {
          organizationId: fx.organizationId,
          sourceId: fx.sessionArtifactId,
          linkType: LinkType.RelatesTo,
          target: {
            branch: { repositoryFullName: REPO_FULL_NAME, branchName },
          },
        },
        select: { metadata: true },
      })
      .then((link) => link?.metadata ?? null)
  );
}

function branchRowTotal(organizationId: string): Promise<number> {
  return withDb((db) =>
    db.branchDetail.count({
      where: { organizationId, repositoryFullName: REPO_FULL_NAME },
    })
  );
}

function retryRowTotal(fx: SessionFixture): Promise<number> {
  return withDb((db) =>
    db.branchMaterializationRetry.count({
      where: {
        organizationId: fx.organizationId,
        sourceArtifactId: fx.sessionArtifactId,
      },
    })
  );
}

function retryRowCount(
  fx: SessionFixture,
  branchName: string
): Promise<number> {
  return withDb((db) =>
    db.branchMaterializationRetry.count({
      where: {
        organizationId: fx.organizationId,
        sourceArtifactId: fx.sessionArtifactId,
        repositoryFullName: REPO_FULL_NAME,
        branchName,
      },
    })
  );
}

async function fileSessionIntoProject(fx: SessionFixture): Promise<void> {
  const session = await withDb((db) =>
    db.artifact.findUniqueOrThrow({
      where: { id: fx.sessionArtifactId },
      select: { createdById: true },
    })
  );
  if (!session.createdById) {
    throw new Error("session fixture has no creator to own the project");
  }
  const projectId = await createTestProject(
    fx.organizationId,
    session.createdById
  );
  await withDb((db) =>
    db.artifact.update({
      where: { id: fx.sessionArtifactId },
      data: { projectId },
      select: { id: true },
    })
  );
}

function filedBranchTotal(organizationId: string): Promise<number> {
  return withDb((db) =>
    db.artifact.count({
      where: {
        organizationId,
        type: ArtifactType.Branch,
        projectId: { not: null },
      },
    })
  );
}

function readRetryRow(fx: SessionFixture, branchName: string) {
  return withDb((db) =>
    db.branchMaterializationRetry.findFirst({
      where: {
        organizationId: fx.organizationId,
        sourceArtifactId: fx.sessionArtifactId,
        repositoryFullName: REPO_FULL_NAME,
        branchName,
      },
      select: {
        state: true,
        reason: true,
        attempts: true,
        createdAt: true,
      },
    })
  );
}
