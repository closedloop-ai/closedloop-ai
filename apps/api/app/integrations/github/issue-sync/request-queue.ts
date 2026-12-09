import { AsyncLocalStorage } from "node:async_hooks";
import { type GitHubSyncRequest, Prisma, withDb } from "@repo/database";
import { v7 } from "uuid";
import { chunksOf } from "@/lib/chunks-of";
import { recordSyncFailure } from "./sync-failure-policy";
import { isPendingReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

export const githubSyncRequestQueue = {
  enqueue(organizationId: string, input: GitHubSyncRequestIntent) {
    return withDb((db) =>
      db.gitHubSyncRequest.upsert({
        where: {
          organizationId_operationKey: {
            organizationId,
            operationKey: input.operationKey,
          },
        },
        create: { organizationId, ...input },
        update: {},
      })
    );
  },

  enqueueLatest(organizationId: string, input: GitHubSyncRequestIntent) {
    return withDb((db) =>
      db.gitHubSyncRequest.upsert({
        where: {
          organizationId_operationKey: {
            organizationId,
            operationKey: input.operationKey,
          },
        },
        create: { organizationId, ...input },
        update: {
          payload: input.payload,
          actorId: input.actorId ?? null,
          claimGeneration: { increment: 1 },
          nextAttemptAt: new Date(),
          lastError: null,
        },
      })
    );
  },

  enqueueLatestMany(
    organizationId: string,
    inputs: readonly GitHubSyncRequestIntent[]
  ) {
    const latest = new Map(inputs.map((input) => [input.operationKey, input]));
    const ordered = [...latest.values()].sort((a, b) =>
      a.operationKey.localeCompare(b.operationKey)
    );
    if (!ordered.length) {
      return Promise.resolve();
    }
    return withDb.tx(async (tx) => {
      const now = new Date();
      for (const batch of chunksOf(ordered, 200)) {
        const rows = Prisma.join(
          batch.map(
            (input) =>
              Prisma.sql`(${v7()}::uuid,${organizationId}::uuid,${input.subjectKey},${input.operationKey},${input.kind},${input.actorId ?? null}::uuid,${JSON.stringify(input.payload)}::jsonb,${now},${now},${now})`
          )
        );
        await tx.$executeRaw(Prisma.sql`INSERT INTO github_sync_requests (id,organization_id,subject_key,operation_key,kind,actor_id,payload,next_attempt_at,created_at,updated_at) VALUES ${rows}
          ON CONFLICT (organization_id,operation_key) DO UPDATE SET
            subject_key=EXCLUDED.subject_key,kind=EXCLUDED.kind,actor_id=EXCLUDED.actor_id,payload=EXCLUDED.payload,
            claim_generation=github_sync_requests.claim_generation+1,next_attempt_at=EXCLUDED.next_attempt_at,last_error=NULL,updated_at=EXCLUDED.updated_at`);
      }
    });
  },

  async refreshBeforeWrite(claim: GitHubSyncRequest, now = new Date()) {
    const renewed = await withDb.tx(async (db) => {
      const config = await db.gitHubIssueSyncConfig.findUnique({
        where: { organizationId: claim.organizationId },
        select: { enabled: true },
      });
      if (!(config?.enabled && claim.claimedAt)) {
        return false;
      }
      const result = await db.gitHubSyncRequest.updateMany({
        where: {
          id: claim.id,
          organizationId: claim.organizationId,
          claimGeneration: claim.claimGeneration,
          claimedAt: claim.claimedAt,
          AND: { claimedAt: { gt: new Date(now.getTime() - CLAIM_LEASE_MS) } },
        },
        data: { claimedAt: now },
      });
      return result.count > 0;
    });
    if (renewed) {
      claim.claimedAt = now;
    }
    return renewed;
  },

  release(claim: GitHubSyncRequest) {
    if (!claim.claimedAt) {
      return Promise.resolve({ count: 0 });
    }
    return withDb((db) =>
      db.gitHubSyncRequest.updateMany({
        where: {
          id: claim.id,
          organizationId: claim.organizationId,
          claimedAt: claim.claimedAt,
        },
        data: { claimedAt: null },
      })
    );
  },

  claim(organizationId: string, now = new Date()) {
    return withDb.tx(async (db) => {
      const configuration = await db.gitHubIssueSyncConfig.findUnique({
        where: { organizationId },
      });
      if (!configuration?.enabled) {
        return null;
      }
      let candidates = await db.gitHubSyncRequest.findMany({
        where: {
          organizationId,
          kind: { in: interactiveKinds },
          AND: [
            {
              OR: [
                { payload: { path: ["historical"], equals: Prisma.DbNull } },
                { NOT: { payload: { path: ["historical"], equals: true } } },
              ],
            },
          ],
          nextAttemptAt: { lte: now },
          OR: [
            { claimedAt: null },
            { claimedAt: { lte: new Date(now.getTime() - CLAIM_LEASE_MS) } },
          ],
        },
        orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
        take: claimCandidateBatchSize,
      });
      if (!candidates.length) {
        candidates = await db.gitHubSyncRequest.findMany({
          where: {
            organizationId,
            AND: [
              {
                OR: [
                  { kind: { notIn: interactiveKinds } },
                  { payload: { path: ["historical"], equals: true } },
                ],
              },
            ],
            nextAttemptAt: { lte: now },
            OR: [
              { claimedAt: null },
              { claimedAt: { lte: new Date(now.getTime() - CLAIM_LEASE_MS) } },
            ],
          },
          orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
          take: claimCandidateBatchSize,
        });
      }
      for (const candidate of candidates) {
        const locks = await db.$queryRaw<
          { acquired: boolean }[]
        >`SELECT pg_try_advisory_xact_lock(hashtextextended(${`github-sync:${organizationId}:${candidate.subjectKey}`}, 0::bigint)) AS acquired`;
        if (!locks[0]?.acquired) {
          continue;
        }
        const active = await db.gitHubSyncRequest.findFirst({
          where: {
            organizationId,
            subjectKey: candidate.subjectKey,
            claimedAt: { gt: new Date(now.getTime() - CLAIM_LEASE_MS) },
          },
        });
        if (active) {
          continue;
        }
        const claim = await db.gitHubSyncRequest.updateMany({
          where: {
            id: candidate.id,
            organizationId,
            claimGeneration: candidate.claimGeneration,
            OR: [
              { claimedAt: null },
              { claimedAt: { lte: new Date(now.getTime() - CLAIM_LEASE_MS) } },
            ],
          },
          data: {
            claimedAt: now,
            claimGeneration: { increment: 1 },
            attempts: { increment: 1 },
          },
        });
        if (claim.count) {
          return db.gitHubSyncRequest.findFirst({
            where: { id: candidate.id, organizationId },
          });
        }
      }
      return null;
    });
  },

  completeAttempt(claim: GitHubSyncRequest) {
    return withDb((db) =>
      db.gitHubSyncRequest.updateMany({
        where: {
          id: claim.id,
          organizationId: claim.organizationId,
          attempts: { gt: 0 },
        },
        data: { attempts: 0 },
      })
    );
  },

  settle(claim: GitHubSyncRequest) {
    return withDb((db) =>
      db.gitHubSyncRequest.deleteMany({
        where: {
          id: claim.id,
          organizationId: claim.organizationId,
          claimGeneration: claim.claimGeneration,
        },
      })
    );
  },

  runAttempt(
    claim: GitHubSyncRequest,
    execute: (attempt: GitHubSyncAttempt) => Promise<void>
  ) {
    const attempt: GitHubSyncAttempt = {
      claimId: claim.id,
      rescheduled: false,
      failureRecorded: false,
    };
    return attemptScope.run(attempt, () => execute(attempt));
  },

  async reschedule(
    claim: GitHubSyncRequest,
    reason: string,
    retryAfterSeconds?: number
  ) {
    const pending = isPendingReason(reason);
    const attempt = currentAttempt(claim);
    if (attempt) {
      attempt.rescheduled = true;
    }
    const delay =
      retryAfterSeconds === undefined
        ? Math.min(300, 2 ** Math.min(claim.attempts, 8))
        : Math.max(1, retryAfterSeconds);
    const joinsOuterTransaction = withDb.inTransaction();
    const updated = await withDb.tx(async (db) => {
      const result = await db.gitHubSyncRequest.updateMany({
        where: {
          id: claim.id,
          organizationId: claim.organizationId,
          claimGeneration: claim.claimGeneration,
        },
        data: {
          claimedAt: null,
          lastError: reason,
          nextAttemptAt: new Date(Date.now() + delay * 1000),
          ...(pending ? { attempts: 0 } : {}),
        },
      });
      if (result.count) {
        await recordSyncFailure(db, claim, reason);
      }
      return result;
    });
    if (attempt && updated.count && !pending && !joinsOuterTransaction) {
      attempt.failureRecorded = true;
    }
    return updated;
  },
};

export type GitHubSyncAttempt = {
  readonly claimId: string;
  rescheduled: boolean;
  failureRecorded: boolean;
};

const attemptScope = new AsyncLocalStorage<GitHubSyncAttempt>();

function currentAttempt(claim: GitHubSyncRequest) {
  const attempt = attemptScope.getStore();
  return attempt?.claimId === claim.id ? attempt : null;
}

const CLAIM_LEASE_MS = 120_000;

const interactiveKinds = [
  GitHubSyncWorkKind.IssueRelations,
  GitHubSyncWorkKind.IssueHierarchy,
  GitHubSyncWorkKind.IssueProjectMembership,
  GitHubSyncWorkKind.Project,
  GitHubSyncWorkKind.ProjectFields,
  GitHubSyncWorkKind.ProjectFieldResolution,
  GitHubSyncWorkKind.StatusMapping,
  GitHubSyncWorkKind.NativeFieldMutation,
  GitHubSyncWorkKind.NativeProjectMembership,
  GitHubSyncWorkKind.PublishIssueMetadata,
  GitHubSyncWorkKind.PullRequestIssueReferences,
  GitHubSyncWorkKind.CreateIssue,
  GitHubSyncWorkKind.NotifyFailure,
  GitHubSyncWorkKind.PublishClosingPullRequest,
  GitHubSyncWorkKind.PublishIssue,
  GitHubSyncWorkKind.PublishProject,
  GitHubSyncWorkKind.PublishComment,
  GitHubSyncWorkKind.CommentEvent,
  GitHubSyncWorkKind.Issue,
];

export type GitHubSyncRequestIntent = {
  subjectKey: string;
  operationKey: string;
  kind: GitHubSyncWorkKind;
  actorId?: string;
  payload: Prisma.InputJsonObject;
};

const claimCandidateBatchSize = 10;
