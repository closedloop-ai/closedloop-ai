import { Harness } from "@repo/api/src/types/agent-component";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
  type SyncedAgentSession,
  type SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { upsertSessionsBatch } from "./upsert-sessions-batch";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const SESSION_COUNT = 4;
const EVENTS_PER_SESSION = 2;

const STARTED_AT = "2026-09-20T10:00:00.000Z";
const UPDATED_AT = "2026-09-20T11:00:00.000Z";

describeIfDb(
  "upsertSessionsBatch — committed per-session commit boundary",
  () => {
    const tracker = createCommittedTestOrganizationTracker();
    let organizationId = "";

    beforeAll(async () => {
      organizationId = await tracker.create();
      const user = await createTestUser(organizationId);
      const computeTargetId = await createComputeTarget(
        organizationId,
        user.id,
        "iss11312-boundary-machine"
      );
      await upsertSessionsBatch(
        { organizationId, userId: user.id, computeTargetId },
        buildPayload(SESSION_COUNT)
      );
    });

    afterAll(async () => {
      await tracker.cleanup();
    });

    it("ingests every session in the batch, and every event of each", async () => {
      const rows = await withDb(
        (db) =>
          db.$queryRaw<{ sessions: bigint; events: bigint }[]>`
        SELECT count(DISTINCT d.artifact_id) AS sessions,
               count(e.id) AS events
        FROM session_detail d
        JOIN artifacts a ON a.id = d.artifact_id
        LEFT JOIN agent_session_events e ON e.agent_session_id = d.artifact_id
        WHERE a.organization_id = ${organizationId}::uuid
      `
      );

      expect(Number(rows[0]?.sessions)).toBe(SESSION_COUNT);
      expect(Number(rows[0]?.events)).toBe(SESSION_COUNT * EVENTS_PER_SESSION);
    });

    it("carries more than one session, so more than one boundary is observable", () => {
      expect(SESSION_COUNT).toBeGreaterThan(1);
    });

    it("gives each session's slice its own writing transaction id, not one shared one", async () => {
      const writers = await withDb(
        (db) =>
          db.$queryRaw<{ xmin: string }[]>`
        SELECT DISTINCT a.xmin::text AS xmin
        FROM artifacts a
        JOIN session_detail d ON d.artifact_id = a.id
        WHERE a.organization_id = ${organizationId}::uuid
      `
      );

      expect(writers).toHaveLength(SESSION_COUNT);
    });

    it("commits a session's artifact and its detail row in the same transaction", async () => {
      const rows = await withDb(
        (db) =>
          db.$queryRaw<{ paired: bigint; mismatches: bigint }[]>`
        SELECT count(*) AS paired,
               count(*) FILTER (WHERE a.xmin <> d.xmin) AS mismatches
        FROM artifacts a
        JOIN session_detail d ON d.artifact_id = a.id
        WHERE a.organization_id = ${organizationId}::uuid
      `
      );

      expect(Number(rows[0]?.paired)).toBe(SESSION_COUNT);
      expect(Number(rows[0]?.mismatches)).toBe(0);
    });

    it("commits a session's child event rows in that same transaction", async () => {
      const rows = await withDb(
        (db) =>
          db.$queryRaw<{ paired: bigint; mismatches: bigint }[]>`
        SELECT count(*) AS paired,
               count(*) FILTER (WHERE a.xmin <> e.xmin) AS mismatches
        FROM artifacts a
        JOIN agent_session_events e ON e.agent_session_id = a.id
        WHERE a.organization_id = ${organizationId}::uuid
      `
      );

      expect(Number(rows[0]?.paired)).toBe(SESSION_COUNT * EVENTS_PER_SESSION);
      expect(Number(rows[0]?.mismatches)).toBe(0);
    });
  }
);

function buildEvent(
  sessionIndex: number,
  eventIndex: number
): SyncedAgentSessionEvent {
  return {
    externalEventId: `iss11312-boundary-event-${sessionIndex}-${eventIndex}`,
    eventType: "assistant",
    createdAt: STARTED_AT,
  };
}

function buildSession(index: number): SyncedAgentSession {
  return {
    externalSessionId: `iss11312-boundary-session-${index}`,
    name: `ISS-11312 boundary session ${index}`,
    status: SESSION_STATUS.ACTIVE,
    harness: Harness.Claude,
    cwd: "/tmp/iss11312-boundary",
    startedAt: STARTED_AT,
    updatedAt: UPDATED_AT,
    agents: [],
    events: Array.from({ length: EVENTS_PER_SESSION }, (_, eventIndex) =>
      buildEvent(index, eventIndex)
    ),
    tokenUsageByModel: [],
  };
}

function buildPayload(sessionCount: number): DesktopAgentSessionsPayload {
  const sessions = Array.from({ length: sessionCount }, (_, index) =>
    buildSession(index)
  );
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "0b6a1d3e-4c5f-4a2b-9d8e-1f2a3b4c5d6e",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: sessions.length,
    sessions,
  };
}
