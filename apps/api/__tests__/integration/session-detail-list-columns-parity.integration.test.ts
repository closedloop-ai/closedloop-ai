import { randomUUID } from "node:crypto";
import { Harness } from "@repo/api/src/types/agent-component";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createSessionArtifact,
  ENDED_AT,
  insertDetailWithoutOrganization,
  readParity,
  STARTED_AT,
  seedWorld,
  UPDATED_AT,
  type World,
} from "@/__tests__/integration/session-detail-list-columns-parity.test-helpers";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { upsertSessionsBatch } from "@/app/agent-sessions/service/upsert-sessions-batch";
import { sessionWriteService } from "@/app/agent-sessions/session-write-service";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();

const RESYNC_UPDATED_AT = "2026-10-01T12:00:00.000Z";
const RESYNC_ENDED_AT = "2026-10-01T11:30:00.000Z";

const ACTOR = {
  userId: "iss13034-parity-actor",
  authMethod: "session",
} as const;

const CHECK_VIOLATION = "23514";

describe.skipIf(!DATABASE_URL)(
  "ISS-13034 session_detail list columns match their TypeScript derivations",
  () => {
    let client: Client;

    beforeAll(async () => {
      client = new Client({ connectionString: DATABASE_URL });
      await client.connect();
    });

    afterAll(async () => {
      await client.end();
    });

    afterEach(() => organizations.cleanup());

    it("holds after an ingest create of a running and an ended session", async () => {
      const world = await seedWorld(organizations);
      const ids = await ingest(world, [
        buildSession("running", { status: SESSION_STATUS.ACTIVE }),
        buildSession("ended", {
          status: SESSION_STATUS.INACTIVE,
          endedAt: ENDED_AT,
        }),
      ]);

      const { actual, expected } = await readParity(client, ids);
      expect(actual).toEqual(expected);
    });

    it("holds after an API create with and without an owner", async () => {
      const world = await seedWorld(organizations);
      const ids = await Promise.all([
        createViaApi(world, world.otherOwnerId),
        createViaApi(world),
      ]);

      const { actual, expected } = await readParity(client, ids);
      expect(actual).toEqual(expected);
    });

    it("follows a rename of the owning user, to a non-ASCII name and to an email-only owner", async () => {
      const world = await seedWorld(organizations);
      const ids = await Promise.all([
        createViaApi(world, world.ownerId),
        createViaApi(world, world.otherOwnerId),
      ]);

      await renameUser(world.ownerId, {
        firstName: "  \u00C9lodie\u00A0",
        lastName: "\u039F\u0394\u039F\u03A3",
      });
      const renamed = await readParity(client, ids);
      expect(renamed.actual).toEqual(renamed.expected);

      await renameUser(world.otherOwnerId, {
        firstName: null,
        lastName: "",
        email: `Bob.Baker+${randomUUID()}@Example.COM`,
      });
      const emailOnly = await readParity(client, ids);
      expect(emailOnly.actual).toEqual(emailOnly.expected);
    });

    it("follows a status change that makes an ended session run again", async () => {
      const world = await seedWorld(organizations);
      const ids = await ingest(world, [
        buildSession("reopened", {
          status: SESSION_STATUS.INACTIVE,
          endedAt: ENDED_AT,
        }),
        buildSession("still-ended", {
          status: SESSION_STATUS.ERROR,
          endedAt: ENDED_AT,
        }),
      ]);

      const updated = await sessionWriteService.updateSession({
        organizationId: world.organizationId,
        sessionId: ids[0],
        actor: ACTOR,
        status: SESSION_STATUS.ACTIVE,
      });
      expect(updated.ok).toBe(true);

      const { actual, expected } = await readParity(client, ids);
      expect(actual).toEqual(expected);
    });

    it("follows an ingest re-sync that writes an end time", async () => {
      const world = await seedWorld(organizations);
      const running = buildSession("ends-later", {
        status: SESSION_STATUS.ACTIVE,
      });
      const ids = await ingest(world, [
        running,
        buildSession("keeps-running", { status: SESSION_STATUS.ACTIVE }),
      ]);

      await ingest(world, [
        {
          ...running,
          status: SESSION_STATUS.INACTIVE,
          updatedAt: RESYNC_UPDATED_AT,
          endedAt: RESYNC_ENDED_AT,
        },
      ]);

      const { actual, expected } = await readParity(client, ids);
      expect(actual).toEqual(expected);
    });

    it("fills the organization an older writer leaves out, and refuses another organization's", async () => {
      const [home, foreign] = await Promise.all([
        seedWorld(organizations),
        seedWorld(organizations),
      ]);
      const artifactIds = await Promise.all([
        createSessionArtifact(home, home.ownerId),
        createSessionArtifact(home, home.otherOwnerId),
      ]);

      await client.query("BEGIN");
      try {
        for (const artifactId of artifactIds) {
          await insertDetailWithoutOrganization(client, home, artifactId);
        }
        const { actual, expected } = await readParity(client, artifactIds);
        expect(actual).toEqual(expected);

        const refusal = await client
          .query(
            `UPDATE "session_detail" SET "organization_id" = $1::uuid,
                    "updated_at" = now()
              WHERE "artifact_id" = $2::uuid`,
            [foreign.organizationId, artifactIds[0]]
          )
          .then(
            () => null,
            (error: { code?: string }) => error.code
          );
        expect(refusal).toBe(CHECK_VIOLATION);
      } finally {
        await client.query("ROLLBACK");
      }
    });
  }
);

function buildSession(
  label: string,
  overrides: Partial<SyncedAgentSession>
): SyncedAgentSession {
  return {
    externalSessionId: `iss13034-parity-${label}-${randomUUID()}`,
    name: `ISS-13034 parity ${label}`,
    status: SESSION_STATUS.ACTIVE,
    harness: Harness.Claude,
    cwd: "/tmp/iss13034-parity",
    startedAt: STARTED_AT,
    updatedAt: UPDATED_AT,
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...overrides,
  };
}

async function ingest(
  world: World,
  sessions: SyncedAgentSession[]
): Promise<string[]> {
  await upsertSessionsBatch(
    {
      organizationId: world.organizationId,
      userId: world.ownerId,
      computeTargetId: world.computeTargetId,
    },
    {
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      batchId: randomUUID(),
      syncMode: AgentSessionSyncMode.Incremental,
      sessionCount: sessions.length,
      sessions,
    }
  );
  const rows = await withDb((db) =>
    db.sessionDetail.findMany({
      where: {
        computeTargetId: world.computeTargetId,
        externalSessionId: {
          in: sessions.map((session) => session.externalSessionId),
        },
      },
      select: { artifactId: true, externalSessionId: true },
    })
  );
  const byExternalId = new Map(
    rows.map((row) => [row.externalSessionId, row.artifactId])
  );
  return sessions.map((session) => {
    const artifactId = byExternalId.get(session.externalSessionId);
    if (!artifactId) {
      throw new Error(`ingest stored no row for ${session.externalSessionId}`);
    }
    return artifactId;
  });
}

async function createViaApi(
  world: World,
  ownerUserId?: string
): Promise<string> {
  const created = await sessionWriteService.createSession({
    organizationId: world.organizationId,
    actorUserId: world.ownerId,
    computeTargetId: world.computeTargetId,
    externalSessionId: `iss13034-parity-api-${randomUUID()}`,
    ...(ownerUserId ? { ownerUserId } : {}),
  });
  if (!created.ok) {
    throw new Error(`createSession refused with status ${created.error}`);
  }
  return created.value.session.id;
}

async function renameUser(
  userId: string,
  data: { firstName: string | null; lastName: string; email?: string }
): Promise<void> {
  await withDb((db) => db.user.update({ where: { id: userId }, data }));
}
