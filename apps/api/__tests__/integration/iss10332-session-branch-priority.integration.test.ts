import { randomUUID } from "node:crypto";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import { ArtifactPriorityMutationErrorCode } from "@repo/api/src/types/artifact-priority-mutation";
import { Priority } from "@repo/api/src/types/common";
import { Status } from "@repo/api/src/types/result";
import { PRIORITY_VALUES } from "@repo/api/src/types/search-query";
import {
  ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { drainBranchMaterializationRetries } from "@/app/agent-sessions/service/artifact-links/branch-materialization-retry-drain";
import { BranchMaterializationRetryPolicy } from "@/app/agent-sessions/service/artifact-links/branch-materialization-retry-policy";
import { branchService } from "@/app/branches/branch-service";
import { artifactBulkPriorityService } from "@/app/documents/artifact-bulk-priority-service";
import { parseDesktopAgentSessionsPayload } from "@/lib/desktop-agent-sessions-schema";
import {
  createTestOrganization,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "../utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const REPOSITORY_FULL_NAME = "closedloop-ai/closedloop-ai";
const BRANCH_NAME = "feat/iss-10332-priority";
const STARTED_AT = "2026-09-21T12:00:00.000Z";
const UPDATED_AT = "2026-09-21T12:05:00.000Z";
const RESYNCED_AT = "2026-09-21T12:30:00.000Z";
const EXTERNAL_SESSION_ID = "iss-10332-priority-session";
const RESYNCED_HEAD_SHA = "1033200000000000000000000000000000000002";

type DesktopPriority = { session?: string; branch?: string };

type OrganizationFixture = {
  organizationId: string;
  ingest: (updatedAt: string, desktop?: DesktopPriority) => Promise<void>;
  grantRepositoryAuthority: () => Promise<void>;
};

type SeededOrganization = {
  organizationId: string;
  sessionId: string;
  branchId: string;
  ingest: (updatedAt: string, desktop?: DesktopPriority) => Promise<void>;
};

const DEFERRED_CASE_TX_OPTIONS = { maxWait: 5000, timeout: 20_000 };

describeIfDb("ISS-10332 session and branch priority", () => {
  it("keeps a user-set session and branch priority across a re-ingest", async () => {
    const seeded = await seedOrganization("a");
    try {
      await setPriority(seeded, ArtifactType.SESSION, seeded.sessionId, {
        priority: Priority.Urgent,
      });
      await setPriority(seeded, ArtifactType.BRANCH, seeded.branchId, {
        priority: Priority.Low,
      });

      await seeded.ingest(RESYNCED_AT);
      const pushed = await branchService.upsertBranchArtifact({
        organizationId: seeded.organizationId,
        repositoryFullName: REPOSITORY_FULL_NAME,
        branchName: BRANCH_NAME,
        projectId: null,
        headSha: RESYNCED_HEAD_SHA,
        headShaObservedAt: new Date(RESYNCED_AT),
      });
      expect(pushed.ok ? pushed.value.id : null).toBe(seeded.branchId);

      expect(await readArtifactName(seeded.sessionId)).toBe(
        sessionNameAt(RESYNCED_AT)
      );
      expect(await readBranchHeadSha(seeded.branchId)).toBe(RESYNCED_HEAD_SHA);

      expect(await readPriority(seeded.sessionId)).toBe(Priority.Urgent);
      expect(await readPriority(seeded.branchId)).toBe(Priority.Low);
    } finally {
      await cleanupOrganization(seeded.organizationId);
    }
  });

  it("refuses another organization's session and branch, and leaves them unset", async () => {
    const mine = await seedOrganization("a");
    const theirs = await seedOrganization("b");
    try {
      for (const [artifactType, artifactId] of [
        [ArtifactType.SESSION, theirs.sessionId],
        [ArtifactType.BRANCH, theirs.branchId],
      ] as const) {
        const result = await artifactBulkPriorityService.updatePriority({
          artifactId,
          artifactType,
          organizationId: mine.organizationId,
          priority: Priority.High,
        });
        expect(result.ok ? null : result.error.status).toBe(Status.NotFound);
        expect(await readPriority(artifactId)).toBeNull();
      }

      await setPriority(mine, ArtifactType.SESSION, mine.sessionId, {
        priority: Priority.High,
      });
      expect(await readPriority(mine.sessionId)).toBe(Priority.High);
      expect(await readPriority(theirs.sessionId)).toBeNull();
    } finally {
      await cleanupOrganization(mine.organizationId);
      await cleanupOrganization(theirs.organizationId);
    }
  });

  it("refuses an artifact of a different type than the entry point names", async () => {
    const seeded = await seedOrganization("a");
    try {
      const asSession = await artifactBulkPriorityService.updatePriority({
        artifactId: seeded.branchId,
        artifactType: ArtifactType.SESSION,
        organizationId: seeded.organizationId,
        priority: Priority.High,
      });
      const asBranch = await artifactBulkPriorityService.updatePriority({
        artifactId: seeded.sessionId,
        artifactType: ArtifactType.BRANCH,
        organizationId: seeded.organizationId,
        priority: Priority.High,
      });
      const asDocument = await artifactBulkPriorityService.batchUpdatePriority(
        [seeded.sessionId],
        Priority.High,
        seeded.organizationId
      );

      expect(asSession.ok ? null : asSession.error.status).toBe(
        Status.NotFound
      );
      expect(asBranch.ok ? null : asBranch.error.status).toBe(Status.NotFound);
      expect(asDocument.ok ? null : asDocument.error.code).toBe(
        ArtifactPriorityMutationErrorCode.ArtifactsNotFound
      );
      expect(await readPriority(seeded.sessionId)).toBeNull();
      expect(await readPriority(seeded.branchId)).toBeNull();
    } finally {
      await cleanupOrganization(seeded.organizationId);
    }
  });

  it("refuses a SESSION artifact with no session_detail row, before writing anything", async () => {
    const seeded = await seedOrganization("a");
    try {
      await withDb((db) =>
        db.sessionDetail.delete({
          where: { artifactId: seeded.sessionId },
          select: { artifactId: true },
        })
      );

      const result = await artifactBulkPriorityService.updatePriority({
        artifactId: seeded.sessionId,
        artifactType: ArtifactType.SESSION,
        organizationId: seeded.organizationId,
        priority: Priority.Urgent,
      });

      expect(result.ok ? null : result.error.status).toBe(Status.NotFound);
      expect(await readPriority(seeded.sessionId)).toBeNull();
    } finally {
      await cleanupOrganization(seeded.organizationId);
    }
  });

  it("declares the Postgres Priority enum in the wire ordinal's low-to-high order", async () => {
    const rows = await withDb(
      (db) =>
        db.$queryRaw<{ enumlabel: string }[]>`
        SELECT e."enumlabel"
        FROM pg_enum e
        JOIN pg_type t ON t."oid" = e."enumtypid"
        WHERE t."typname" = 'Priority'
        ORDER BY e."enumsortorder" ASC
      `
    );

    expect(rows.map((row) => row.enumlabel)).toEqual(PRIORITY_VALUES);
  });

  it("guards on expectedPriority, where null asserts unset and absent is unguarded", async () => {
    const seeded = await seedOrganization("a");
    try {
      const stale = await artifactBulkPriorityService.updatePriority({
        artifactId: seeded.branchId,
        artifactType: ArtifactType.BRANCH,
        organizationId: seeded.organizationId,
        priority: Priority.Urgent,
        expectedPriority: Priority.High,
      });
      expect(stale.ok ? null : stale.error.code).toBe(
        ArtifactPriorityMutationErrorCode.StalePriority
      );
      expect(stale.ok ? null : stale.error.status).toBe(Status.Conflict);
      expect(await readPriority(seeded.branchId)).toBeNull();

      await setPriority(seeded, ArtifactType.BRANCH, seeded.branchId, {
        priority: Priority.Urgent,
        expectedPriority: null,
      });
      expect(await readPriority(seeded.branchId)).toBe(Priority.Urgent);

      const staleNull = await artifactBulkPriorityService.updatePriority({
        artifactId: seeded.branchId,
        artifactType: ArtifactType.BRANCH,
        organizationId: seeded.organizationId,
        priority: Priority.Low,
        expectedPriority: null,
      });
      expect(staleNull.ok).toBe(false);
      expect(await readPriority(seeded.branchId)).toBe(Priority.Urgent);

      await setPriority(seeded, ArtifactType.BRANCH, seeded.branchId, {
        priority: null,
      });
      expect(await readPriority(seeded.branchId)).toBeNull();
    } finally {
      await cleanupOrganization(seeded.organizationId);
    }
  });

  it.each([ArtifactType.SESSION, ArtifactType.BRANCH] as const)(
    "accepts a same-value retry of a %s priority write whose expectation is stale",
    async (artifactType) => {
      const seeded = await seedOrganization("a");
      const artifactId =
        artifactType === ArtifactType.SESSION
          ? seeded.sessionId
          : seeded.branchId;
      try {
        const write = {
          artifactId,
          artifactType,
          organizationId: seeded.organizationId,
          priority: Priority.Urgent,
          expectedPriority: null,
        };
        const first = await artifactBulkPriorityService.updatePriority(write);
        const retry = await artifactBulkPriorityService.updatePriority(write);

        expect(first.ok ? first.value.changed : first.error.code).toBe(true);
        expect(retry.ok ? retry.value.changed : retry.error.code).toBe(false);
        expect(await readPriority(artifactId)).toBe(Priority.Urgent);

        const moved = await artifactBulkPriorityService.updatePriority({
          ...write,
          priority: Priority.Low,
        });
        expect(moved.ok ? null : moved.error.code).toBe(
          ArtifactPriorityMutationErrorCode.StalePriority
        );
        expect(await readPriority(artifactId)).toBe(Priority.Urgent);
      } finally {
        await cleanupOrganization(seeded.organizationId);
      }
    }
  );
});

describeIfDb("ISS-10332 desktop priority seed on sync", () => {
  it("adopts a desktop priority into an artifact holding none, on create and on update, in its own org only", async () => {
    const updated = await seedOrganization("b");
    const created = await seedOrganization("a", {
      session: Priority.Urgent,
      branch: Priority.High,
    });
    try {
      expect(await readPriority(created.sessionId)).toBe(Priority.Urgent);
      expect(await readPriority(created.branchId)).toBe(Priority.High);
      expect(await readPriority(updated.sessionId)).toBeNull();
      expect(await readPriority(updated.branchId)).toBeNull();

      await updated.ingest(RESYNCED_AT, {
        session: Priority.Low,
        branch: Priority.Medium,
      });
      expect(await readArtifactName(updated.sessionId)).toBe(
        sessionNameAt(RESYNCED_AT)
      );
      expect(await readPriority(updated.sessionId)).toBe(Priority.Low);
      expect(await readPriority(updated.branchId)).toBe(Priority.Medium);
      expect(await readPriority(created.sessionId)).toBe(Priority.Urgent);
      expect(await readPriority(created.branchId)).toBe(Priority.High);
    } finally {
      await cleanupOrganization(created.organizationId);
      await cleanupOrganization(updated.organizationId);
    }
  });

  it("never overwrites a priority the cloud already holds", async () => {
    const seeded = await seedOrganization("a");
    try {
      await setPriority(seeded, ArtifactType.SESSION, seeded.sessionId, {
        priority: Priority.Urgent,
      });
      await setPriority(seeded, ArtifactType.BRANCH, seeded.branchId, {
        priority: Priority.Low,
      });

      await seeded.ingest(RESYNCED_AT, {
        session: Priority.Medium,
        branch: Priority.High,
      });

      expect(await readArtifactName(seeded.sessionId)).toBe(
        sessionNameAt(RESYNCED_AT)
      );
      expect(await readPriority(seeded.sessionId)).toBe(Priority.Urgent);
      expect(await readPriority(seeded.branchId)).toBe(Priority.Low);
    } finally {
      await cleanupOrganization(seeded.organizationId);
    }
  });

  it("keeps a web clear across a re-sync that no longer carries the desktop's priority", async () => {
    const cleared = await seedOrganization("a", {
      session: Priority.High,
      branch: Priority.High,
    });
    const untouched = await seedOrganization("b", {
      session: Priority.High,
      branch: Priority.High,
    });
    try {
      expect(await readPriority(cleared.sessionId)).toBe(Priority.High);
      expect(await readPriority(cleared.branchId)).toBe(Priority.High);
      await setPriority(cleared, ArtifactType.SESSION, cleared.sessionId, {
        priority: null,
      });
      await setPriority(cleared, ArtifactType.BRANCH, cleared.branchId, {
        priority: null,
      });

      await cleared.ingest(RESYNCED_AT);
      await untouched.ingest(RESYNCED_AT);

      expect(await readArtifactName(cleared.sessionId)).toBe(
        sessionNameAt(RESYNCED_AT)
      );
      expect(await readPriority(cleared.sessionId)).toBeNull();
      expect(await readPriority(cleared.branchId)).toBeNull();
      expect(await readPriority(untouched.sessionId)).toBe(Priority.High);
      expect(await readPriority(untouched.branchId)).toBe(Priority.High);

      const staleResyncAt = "2026-09-21T13:30:00.000Z";
      await cleared.ingest(staleResyncAt, {
        session: Priority.High,
        branch: Priority.High,
      });
      expect(await readPriority(cleared.sessionId)).toBe(Priority.High);
      expect(await readPriority(cleared.branchId)).toBe(Priority.High);
    } finally {
      await cleanupOrganization(cleared.organizationId);
      await cleanupOrganization(untouched.organizationId);
    }
  });

  it("leaves the cloud untouched for an omitted or an unknown desktop priority", async () => {
    const seeded = await seedOrganization("a");
    try {
      await setPriority(seeded, ArtifactType.SESSION, seeded.sessionId, {
        priority: Priority.High,
      });

      await seeded.ingest(RESYNCED_AT);
      expect(await readPriority(seeded.sessionId)).toBe(Priority.High);
      expect(await readPriority(seeded.branchId)).toBeNull();

      const newerSyncAt = "2026-09-21T13:00:00.000Z";
      await seeded.ingest(newerSyncAt, {
        session: "CRITICAL",
        branch: "CRITICAL",
      });
      expect(await readArtifactName(seeded.sessionId)).toBe(
        sessionNameAt(newerSyncAt)
      );
      expect(await readPriority(seeded.sessionId)).toBe(Priority.High);
      expect(await readPriority(seeded.branchId)).toBeNull();
    } finally {
      await cleanupOrganization(seeded.organizationId);
    }
  });
});

describeIfDb("ISS-10332 desktop priority seed on a deferred branch", () => {
  it("seeds the claim when the retry drain materializes the branch, in its own org only", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const unclaimed = await createOrganizationFixture("b");
      const claimed = await createOrganizationFixture("a");
      await unclaimed.ingest(UPDATED_AT);
      await claimed.ingest(UPDATED_AT);
      await claimed.ingest(RESYNCED_AT, { branch: Priority.High });

      expect(await branchCount(claimed.organizationId)).toBe(0);
      expect(await retryRowCount(claimed.organizationId)).toBe(1);
      expect(await retryRowCount(unclaimed.organizationId)).toBe(1);

      await unclaimed.grantRepositoryAuthority();
      await claimed.grantRepositoryAuthority();
      await drainBranchMaterializationRetries(afterRetryBackoff());

      expect(await retryRowCount(claimed.organizationId)).toBe(0);
      expect(await retryRowCount(unclaimed.organizationId)).toBe(0);
      expect(
        await readPriority(
          await readArtifactId(claimed.organizationId, ArtifactType.BRANCH)
        )
      ).toBe(Priority.High);
      expect(
        await readPriority(
          await readArtifactId(unclaimed.organizationId, ArtifactType.BRANCH)
        )
      ).toBeNull();
    }, DEFERRED_CASE_TX_OPTIONS);
  });

  it("never overwrites a priority the branch gained before the drain ran", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await createOrganizationFixture("a");
      await fixture.ingest(UPDATED_AT, { branch: Priority.Low });
      await fixture.grantRepositoryAuthority();
      const pushed = await branchService.upsertBranchArtifact({
        organizationId: fixture.organizationId,
        repositoryFullName: REPOSITORY_FULL_NAME,
        branchName: BRANCH_NAME,
        projectId: null,
        headSha: RESYNCED_HEAD_SHA,
        headShaObservedAt: new Date(RESYNCED_AT),
      });
      if (!pushed.ok) {
        throw new Error("branch push refused");
      }
      const branchId = pushed.value.id;
      await setPriority(fixture, ArtifactType.BRANCH, branchId, {
        priority: Priority.Urgent,
      });

      await drainBranchMaterializationRetries(afterRetryBackoff());

      expect(await retryRowCount(fixture.organizationId)).toBe(0);
      expect(await readPriority(branchId)).toBe(Priority.Urgent);
    }, DEFERRED_CASE_TX_OPTIONS);
  });
});

async function setPriority(
  seeded: { organizationId: string },
  artifactType: typeof ArtifactType.SESSION | typeof ArtifactType.BRANCH,
  artifactId: string,
  write: { priority: Priority | null; expectedPriority?: Priority | null }
): Promise<void> {
  const result = await artifactBulkPriorityService.updatePriority({
    artifactId,
    artifactType,
    organizationId: seeded.organizationId,
    ...write,
  });
  if (!result.ok) {
    throw new Error(`priority write refused: ${result.error.code}`);
  }
}

async function readPriority(artifactId: string): Promise<Priority | null> {
  const row = await withDb((db) =>
    db.artifact.findUniqueOrThrow({
      where: { id: artifactId },
      select: { priority: true },
    })
  );
  return row.priority;
}

function sessionNameAt(updatedAt: string): string {
  return `ISS-10332 priority ${updatedAt}`;
}

async function readArtifactName(artifactId: string): Promise<string | null> {
  const row = await withDb((db) =>
    db.artifact.findUniqueOrThrow({
      where: { id: artifactId },
      select: { name: true },
    })
  );
  return row.name;
}

async function readBranchHeadSha(artifactId: string): Promise<string | null> {
  const row = await withDb((db) =>
    db.branchDetail.findUniqueOrThrow({
      where: { artifactId },
      select: { headSha: true },
    })
  );
  return row.headSha;
}

async function seedOrganization(
  label: string,
  firstIngest?: DesktopPriority
): Promise<SeededOrganization> {
  const fixture = await createOrganizationFixture(label);
  await fixture.grantRepositoryAuthority();
  await fixture.ingest(UPDATED_AT, firstIngest);
  return {
    organizationId: fixture.organizationId,
    sessionId: await readArtifactId(
      fixture.organizationId,
      ArtifactType.SESSION
    ),
    branchId: await readArtifactId(fixture.organizationId, ArtifactType.BRANCH),
    ingest: fixture.ingest,
  };
}

async function createOrganizationFixture(
  label: string
): Promise<OrganizationFixture> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const computeTarget = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: `iss-10332-priority-${label}`,
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  return {
    organizationId,
    ingest: async (updatedAt, desktop) => {
      await agentSessionsService.upsertSessions(
        { organizationId, userId: user.id, computeTargetId: computeTarget.id },
        buildPayload(updatedAt, desktop)
      );
    },
    grantRepositoryAuthority: async () => {
      await withDb((db) =>
        db.publicRepository.create({
          data: {
            organizationId,
            ...persistedGitHubRepositoryAuthority({
              githubRepoId: `repo-iss-10332-${label}`,
              fullName: REPOSITORY_FULL_NAME,
            }),
            owner: "closedloop-ai",
            name: "closedloop-ai",
            htmlUrl: `https://github.com/${REPOSITORY_FULL_NAME}`,
          },
        })
      );
    },
  };
}

function branchCount(organizationId: string): Promise<number> {
  return withDb((db) =>
    db.artifact.count({ where: { organizationId, type: ArtifactType.BRANCH } })
  );
}

function retryRowCount(organizationId: string): Promise<number> {
  return withDb((db) =>
    db.branchMaterializationRetry.count({ where: { organizationId } })
  );
}

function afterRetryBackoff(): Date {
  return new Date(
    Date.now() + BranchMaterializationRetryPolicy.BaseDelayMs * 2
  );
}

async function readArtifactId(
  organizationId: string,
  type: typeof ArtifactType.SESSION | typeof ArtifactType.BRANCH
): Promise<string> {
  const rows = await withDb((db) =>
    db.artifact.findMany({
      where: { organizationId, type },
      select: { id: true },
    })
  );
  if (rows.length !== 1) {
    throw new Error(`expected one ${type} artifact, found ${rows.length}`);
  }
  return rows[0].id;
}

function buildPayload(
  updatedAt: string,
  desktop?: DesktopPriority
): Parameters<typeof agentSessionsService.upsertSessions>[1] {
  const payload = {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: randomUUID(),
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [buildSession(updatedAt, desktop)],
  };
  const parsed = parseDesktopAgentSessionsPayload(payload);
  if (!parsed.ok) {
    throw new Error(`invalid integration payload: ${parsed.reason}`);
  }
  return parsed.payload;
}

function buildSession(
  updatedAt: string,
  desktop: DesktopPriority = {}
): Record<string, unknown> {
  return {
    ...(desktop.session === undefined ? {} : { priority: desktop.session }),
    externalSessionId: EXTERNAL_SESSION_ID,
    name: sessionNameAt(updatedAt),
    status: "active",
    harness: "claude",
    cwd: "/tmp/iss-10332",
    model: "claude-opus-5",
    startedAt: STARTED_AT,
    updatedAt,
    agents: [
      {
        externalAgentId: "agent-iss-10332",
        name: "Implementation worker",
        type: "main",
        status: "active",
      },
    ],
    events: [
      {
        externalEventId: `${EXTERNAL_SESSION_ID}-event-0`,
        agentExternalId: "agent-iss-10332",
        eventType: "message",
        createdAt: STARTED_AT,
      },
    ],
    tokenUsageByModel: [],
    tokenEvents: [],
    artifactRefs: [
      {
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: REPOSITORY_FULL_NAME,
        branchName: BRANCH_NAME,
        method: "git_push",
        relation: ArtifactRefRelation.Created,
        observedAt: updatedAt,
        ...(desktop.branch === undefined ? {} : { priority: desktop.branch }),
      },
    ],
    prRefs: [],
  };
}

async function cleanupOrganization(organizationId: string): Promise<void> {
  await withDb(async (db) => {
    const artifacts = await db.artifact.findMany({
      where: { organizationId },
      select: { id: true },
    });
    const artifactIds = artifacts.map((artifact) => artifact.id);
    await db.agentSessionEvent.deleteMany({
      where: { agentSessionId: { in: artifactIds } },
    });
    await db.artifactLink.deleteMany({
      where: {
        OR: [
          { sourceId: { in: artifactIds } },
          { targetId: { in: artifactIds } },
        ],
      },
    });
    await db.sessionDetail.deleteMany({
      where: { artifactId: { in: artifactIds } },
    });
    await db.branchDetail.deleteMany({ where: { organizationId } });
    await db.publicRepository.deleteMany({ where: { organizationId } });
    await db.artifact.deleteMany({ where: { id: { in: artifactIds } } });
    await db.computeTarget.deleteMany({ where: { organizationId } });
    await db.user.deleteMany({ where: { organizationId } });
    await db.organization.deleteMany({ where: { id: organizationId } });
  });
}
