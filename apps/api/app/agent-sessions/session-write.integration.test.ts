import { randomUUID } from "node:crypto";
import { Status } from "@repo/api/src/types/result";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { IndexKeyOrigin } from "@/lib/index-key-lookup";
import { acquireSessionAdvisoryLocks } from "./service/advisory-locks";
import { sessionWriteService } from "./session-write-service";
import { AgentSessionBulkAssignField } from "./write-contract";

const hasDatabase = Boolean(keys().DATABASE_URL);
const organizations = createCommittedTestOrganizationTracker();

const SEEDED_AT = new Date("2026-09-01T09:00:00.000Z");

type OrgWorld = {
  organizationId: string;
  userId: string;
  otherUserId: string;
  computeTargetId: string;
  projectId: string;
  otherProjectId: string;
};

describe.skipIf(!hasDatabase)(
  "ISS-8745 Sessions write isolation against real Postgres",
  () => {
    afterEach(() => organizations.cleanup());

    it("scopes a status-only patch by the FLAT artifact organization predicate", async () => {
      const [home, foreign] = await Promise.all([seedOrg(), seedOrg()]);
      const sessionId = await seedSession(home);

      await expect(
        sessionWriteService.updateSession({
          organizationId: foreign.organizationId,
          sessionId,
          actor: { userId: "test-actor", authMethod: "session" },
          status: SESSION_STATUS.INACTIVE,
        })
      ).resolves.toEqual({ ok: false, error: Status.NotFound });
      await expect(readArtifactStatus(sessionId)).resolves.toBe(
        SESSION_STATUS.ACTIVE
      );

      const admitted = await sessionWriteService.updateSession({
        organizationId: home.organizationId,
        sessionId,
        actor: { userId: "test-actor", authMethod: "session" },
        status: SESSION_STATUS.INACTIVE,
      });
      expect(admitted.ok).toBe(true);
      await expect(readArtifactStatus(sessionId)).resolves.toBe(
        SESSION_STATUS.INACTIVE
      );
    });

    it("keeps the artifact TYPE in the patch's predicate", async () => {
      const home = await seedOrg();
      const documentId = await seedSession(home, {
        type: ArtifactType.DOCUMENT,
      });

      await expect(
        sessionWriteService.updateSession({
          organizationId: home.organizationId,
          sessionId: documentId,
          actor: { userId: "test-actor", authMethod: "session" },
          status: SESSION_STATUS.INACTIVE,
        })
      ).resolves.toEqual({ ok: false, error: Status.NotFound });
      await expect(readArtifactStatus(documentId)).resolves.toBe(
        SESSION_STATUS.ACTIVE
      );
    });

    it("leaves the authorized rows at their pre-call project when a bulk set mixes in a cross-org id", async () => {
      const [home, foreign] = await Promise.all([seedOrg(), seedOrg()]);
      const [first, second] = await Promise.all([
        seedSession(home, { projectId: home.projectId }),
        seedSession(home, { projectId: home.projectId }),
      ]);
      const foreignSessionId = await seedSession(foreign);

      await expect(
        sessionWriteService.bulkAssignSessions({
          organizationId: home.organizationId,
          sessionIds: [first, second, foreignSessionId],
          field: AgentSessionBulkAssignField.Project,
          value: home.otherProjectId,
        })
      ).resolves.toEqual({ ok: false, error: Status.NotFound });
      await expect(readProjectIds([first, second])).resolves.toEqual([
        home.projectId,
        home.projectId,
      ]);
      await expect(readProjectIds([foreignSessionId])).resolves.toEqual([null]);

      const admitted = await sessionWriteService.bulkAssignSessions({
        organizationId: home.organizationId,
        sessionIds: [first, second],
        field: AgentSessionBulkAssignField.Project,
        value: home.otherProjectId,
      });
      expect(admitted.ok).toBe(true);
      await expect(readProjectIds([first, second])).resolves.toEqual([
        home.otherProjectId,
        home.otherProjectId,
      ]);
    });

    it("leaves the surviving rows' project unchanged when a bulk set names a deleted id", async () => {
      const home = await seedOrg();
      const [first, second, doomed] = await Promise.all([
        seedSession(home, { projectId: home.projectId }),
        seedSession(home, { projectId: home.projectId }),
        seedSession(home),
      ]);
      await withDb((db) => db.artifact.delete({ where: { id: doomed } }));

      await expect(
        sessionWriteService.bulkAssignSessions({
          organizationId: home.organizationId,
          sessionIds: [first, second, doomed],
          field: AgentSessionBulkAssignField.Project,
          value: home.otherProjectId,
        })
      ).resolves.toEqual({ ok: false, error: Status.NotFound });
      await expect(readProjectIds([first, second])).resolves.toEqual([
        home.projectId,
        home.projectId,
      ]);

      const admitted = await sessionWriteService.bulkAssignSessions({
        organizationId: home.organizationId,
        sessionIds: [first, second],
        field: AgentSessionBulkAssignField.Project,
        value: home.otherProjectId,
      });
      expect(admitted.ok).toBe(true);
      await expect(readProjectIds([first, second])).resolves.toEqual([
        home.otherProjectId,
        home.otherProjectId,
      ]);
    });

    it("refuses a cross-org project TARGET on a bulk assign whose every session id is authorized", async () => {
      const [home, foreign] = await Promise.all([seedOrg(), seedOrg()]);
      const [first, second] = await Promise.all([
        seedSession(home, { projectId: home.projectId }),
        seedSession(home, { projectId: home.projectId }),
      ]);

      await expect(
        sessionWriteService.bulkAssignSessions({
          organizationId: home.organizationId,
          sessionIds: [first, second],
          field: AgentSessionBulkAssignField.Project,
          value: foreign.projectId,
        })
      ).resolves.toEqual({ ok: false, error: Status.BadRequest });
      await expect(readProjectIds([first, second])).resolves.toEqual([
        home.projectId,
        home.projectId,
      ]);
    });

    it("refuses a cross-org compute TARGET on create and leaves no session behind", async () => {
      const [home, foreign] = await Promise.all([seedOrg(), seedOrg()]);
      const externalSessionId = `iss-8745-${randomUUID()}`;

      await expect(
        sessionWriteService.createSession({
          organizationId: home.organizationId,
          actorUserId: home.userId,
          computeTargetId: foreign.computeTargetId,
          externalSessionId,
        })
      ).resolves.toEqual({ ok: false, error: Status.BadRequest });
      await expect(
        readDetailArtifactId(foreign.computeTargetId, externalSessionId)
      ).resolves.toBeNull();

      const admitted = await sessionWriteService.createSession({
        organizationId: home.organizationId,
        actorUserId: home.userId,
        computeTargetId: home.computeTargetId,
        externalSessionId,
      });
      expect(admitted.ok).toBe(true);
      const created = await withDb((db) =>
        db.sessionDetail.findUniqueOrThrow({
          where: {
            computeTargetId_externalSessionId: {
              computeTargetId: home.computeTargetId,
              externalSessionId,
            },
          },
          select: { metadataActivityCoverageStartedAt: true },
        })
      );
      expect(created.metadataActivityCoverageStartedAt).toBeInstanceOf(Date);
    });

    it("creates the session with the validated ownerUserId as its assignee, and none when omitted", async () => {
      const home = await seedOrg();
      const create = (ownerUserId?: string) =>
        sessionWriteService.createSession({
          organizationId: home.organizationId,
          actorUserId: home.userId,
          computeTargetId: home.computeTargetId,
          externalSessionId: `iss-12251-${randomUUID()}`,
          ...(ownerUserId ? { ownerUserId } : {}),
        });

      const owned = await create(home.otherUserId);
      const unowned = await create();
      if (!(owned.ok && unowned.ok)) {
        throw new Error("expected both creates to succeed");
      }

      await expect(readOwnerUserId(owned.value.session.id)).resolves.toBe(
        home.otherUserId
      );
      await expect(
        readOwnerUserId(unowned.value.session.id)
      ).resolves.toBeNull();
    });

    it("serializes two concurrent creates of one session identity onto a single row", async () => {
      const home = await seedOrg();
      const externalSessionId = `iss-8745-${randomUUID()}`;
      const create = () =>
        sessionWriteService.createSession({
          organizationId: home.organizationId,
          actorUserId: home.userId,
          computeTargetId: home.computeTargetId,
          externalSessionId,
        });

      const [first, second] = await Promise.all([create(), create()]);
      if (!(first.ok && second.ok)) {
        throw new Error("a concurrent create did not resolve to a Result");
      }
      expect([first.value.created, second.value.created].sort()).toEqual([
        false,
        true,
      ]);
      expect(first.value.session.id).toBe(second.value.session.id);
      await expect(
        countDetails(home.computeTargetId, externalSessionId)
      ).resolves.toBe(1);
    }, 20_000);

    it("makes a create WAIT behind the lock an in-flight sync holds, then adopt its row", async () => {
      const home = await seedOrg();
      const externalSessionId = `iss-8745-${randomUUID()}`;
      const release = deferred<void>();
      const holder = withDb.tx(
        async (tx) => {
          await acquireSessionAdvisoryLocks(
            tx,
            externalSessionId,
            IndexKeyOrigin.Wire
          );
          await tx.sessionDetail.create({
            data: {
              organization: { connect: { id: home.organizationId } },
              artifact: {
                create: {
                  organizationId: home.organizationId,
                  type: ArtifactType.SESSION,
                  name: "iss-8745 in-flight sync",
                  status: SESSION_STATUS.ACTIVE,
                },
              },
              computeTarget: { connect: { id: home.computeTargetId } },
              externalSessionId,
              sessionStartedAt: SEEDED_AT,
              sessionUpdatedAt: SEEDED_AT,
              lastActivityAt: SEEDED_AT,
            },
            select: { artifactId: true },
          });
          await release.promise;
        },
        { timeout: 20_000 }
      );
      if (!(await waitForLockState(externalSessionId, "held"))) {
        release.resolve();
        const holderOutcome = await holder.then(
          () => "committed",
          (error: unknown) => `failed with ${String(error)}`
        );
        throw new Error(
          `precondition unmet: the in-flight sync never took the advisory lock within ${LOCK_POLL_DEADLINE_MS}ms (holder ${holderOutcome}); createSession was not started`
        );
      }

      const creating = sessionWriteService.createSession({
        organizationId: home.organizationId,
        actorUserId: home.userId,
        computeTargetId: home.computeTargetId,
        externalSessionId,
      });
      const blocked = await waitForLockState(externalSessionId, "waiting");
      release.resolve();
      const [, created] = await Promise.all([holder, creating]);

      expect(blocked).toBe(true);
      if (!created.ok) {
        throw new Error(`create refused with status ${created.error}`);
      }
      expect(created.value.created).toBe(false);
      await expect(
        countDetails(home.computeTargetId, externalSessionId)
      ).resolves.toBe(1);
    }, 20_000);
  }
);

async function seedOrg(): Promise<OrgWorld> {
  const organizationId = await organizations.create();
  const [user, otherUser] = await Promise.all([
    createTestUser(organizationId),
    createTestUser(organizationId),
  ]);
  const [computeTargetId, projectId, otherProjectId] = await Promise.all([
    createComputeTarget(organizationId, user.id, `lane-8745-${randomUUID()}`),
    createTestProject(organizationId, user.id, { name: "Seeded project" }),
    createTestProject(organizationId, user.id, { name: "Target project" }),
  ]);
  return {
    organizationId,
    userId: user.id,
    otherUserId: otherUser.id,
    computeTargetId,
    projectId,
    otherProjectId,
  };
}

function seedSession(
  world: OrgWorld,
  overrides: {
    projectId?: string;
    type?: (typeof ArtifactType)[keyof typeof ArtifactType];
  } = {}
): Promise<string> {
  return withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId: world.organizationId,
        type: overrides.type ?? ArtifactType.SESSION,
        name: `iss-8745-${randomUUID()}`,
        status: SESSION_STATUS.ACTIVE,
        ...(overrides.projectId ? { projectId: overrides.projectId } : {}),
        session: {
          create: {
            organizationId: world.organizationId,
            computeTargetId: world.computeTargetId,
            externalSessionId: `iss-8745-${randomUUID()}`,
            sessionStartedAt: SEEDED_AT,
            sessionUpdatedAt: SEEDED_AT,
            lastActivityAt: SEEDED_AT,
          },
        },
      },
      select: { id: true },
    });
    return artifact.id;
  });
}

function readOwnerUserId(artifactId: string): Promise<string | null> {
  return withDb(async (db) => {
    const artifact = await db.artifact.findUnique({
      where: { id: artifactId },
      select: { assigneeId: true },
    });
    return artifact?.assigneeId ?? null;
  });
}

function readProjectIds(
  artifactIds: readonly string[]
): Promise<(string | null)[]> {
  return withDb(async (db) => {
    const rows = await db.artifact.findMany({
      where: { id: { in: [...artifactIds] } },
      select: { id: true, projectId: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row.projectId]));
    return artifactIds.map((id) => byId.get(id) ?? null);
  });
}

function readArtifactStatus(artifactId: string): Promise<string> {
  return withDb(async (db) => {
    const artifact = await db.artifact.findUniqueOrThrow({
      where: { id: artifactId },
      select: { status: true },
    });
    return artifact.status;
  });
}

function readDetailArtifactId(
  computeTargetId: string,
  externalSessionId: string
): Promise<string | null> {
  return withDb(async (db) => {
    const detail = await db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: { artifactId: true },
    });
    return detail?.artifactId ?? null;
  });
}

function countDetails(
  computeTargetId: string,
  externalSessionId: string
): Promise<number> {
  return withDb((db) =>
    db.sessionDetail.count({
      where: { computeTargetId, externalSessionId },
    })
  );
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

const LOCK_POLL_DEADLINE_MS = 2000;

async function waitForLockState(
  externalSessionId: string,
  state: "held" | "waiting"
): Promise<boolean> {
  const granted = state === "held";
  const giveUpAt = Date.now() + LOCK_POLL_DEADLINE_MS;
  for (let attempt = 0; attempt < 400 && Date.now() < giveUpAt; attempt += 1) {
    const [row] = await withDb(
      (db) => db.$queryRaw<{ matches: number }[]>`
        SELECT count(*)::int AS matches
        FROM pg_locks
        WHERE locktype = 'advisory'
          AND granted = ${granted}
          AND classid::bigint =
            ((hashtext(${externalSessionId})::bigint >> 32) & 4294967295)
          AND objid::bigint =
            (hashtext(${externalSessionId})::bigint & 4294967295)
      `
    );
    if ((row?.matches ?? 0) > 0) {
      return true;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return false;
}
