import { randomUUID } from "node:crypto";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { desktopAgentSessionsPayloadObjectSchema } from "@/lib/desktop-agent-sessions-schema";
import { POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import { agentSessionsService } from "../service";
import {
  AGENT_SESSION_EVENT_BIND_PARAMETERS_PER_ROW,
  AGENT_SESSION_EVENT_INSERT_CHUNK_SIZE,
} from "./session-event-persistence";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const EVENT_COUNT = 20_000;

const EXTERNAL_SESSION_ID = "iss10168-argument-ceiling-session";
const AGENT_EXTERNAL_ID = "iss10168-agent";
const STARTED_AT = "2026-09-14T12:00:00.000Z";
const UPDATED_AT = "2026-09-14T12:30:00.000Z";
const EVENT_EPOCH_MS = Date.parse(STARTED_AT);

function expectedEventAt(index: number): {
  agentExternalId: string;
  eventCreatedAt: Date;
  eventType: string;
  externalEventId: string;
  toolName: string | null;
} {
  const isToolUse = index % 2 === 1;
  return {
    agentExternalId: `${AGENT_EXTERNAL_ID}-${index % 3}`,
    eventCreatedAt: new Date(EVENT_EPOCH_MS + index * 1000),
    eventType: isToolUse ? "tool_use" : "message",
    externalEventId: `${EXTERNAL_SESSION_ID}-event-${index}`,
    toolName: isToolUse ? `Tool-${index % 7}` : null,
  };
}

function buildEvents(): SyncedAgentSession["events"] {
  return Array.from({ length: EVENT_COUNT }, (_, index) => {
    const expected = expectedEventAt(index);
    return {
      agentExternalId: expected.agentExternalId,
      createdAt: expected.eventCreatedAt.toISOString(),
      eventType: expected.eventType,
      externalEventId: expected.externalEventId,
      toolName: expected.toolName,
    };
  });
}

function buildPayload(): DesktopAgentSessionsPayload {
  const session: SyncedAgentSession = {
    agents: [
      {
        externalAgentId: `${AGENT_EXTERNAL_ID}-0`,
        name: "Implementation worker",
        status: "completed",
        type: "main",
      },
    ],
    cwd: "/tmp/iss10168",
    endedAt: UPDATED_AT,
    events: buildEvents(),
    externalSessionId: EXTERNAL_SESSION_ID,
    harness: "claude",
    model: "claude-opus-5",
    name: "ISS-10168 argument ceiling",
    startedAt: STARTED_AT,
    status: "completed",
    tokenUsageByModel: [],
    updatedAt: UPDATED_AT,
  };
  const payload = {
    batchId: randomUUID(),
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    sessionCount: 1,
    sessions: [session],
    syncMode: AgentSessionSyncMode.Incremental,
  } satisfies DesktopAgentSessionsPayload;
  const parsed = desktopAgentSessionsPayloadObjectSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error(
      `invalid ISS-10168 payload: ${JSON.stringify(parsed.error.issues)}`
    );
  }
  return payload;
}

function readPersistedEvents(computeTargetId: string) {
  return withDb(async (db) => {
    const sessionRows = await db.sessionDetail.findMany({
      select: { artifactId: true },
      where: { computeTargetId },
    });
    const events = await db.agentSessionEvent.findMany({
      select: {
        agentExternalId: true,
        eventCreatedAt: true,
        eventType: true,
        externalEventId: true,
        toolName: true,
      },
      where: {
        agentSessionId: { in: sessionRows.map((row) => row.artifactId) },
      },
    });
    return { events, sessionCount: sessionRows.length };
  });
}

async function cleanupOrganization(organizationId: string): Promise<void> {
  await withDb(async (db) => {
    const artifacts = await db.artifact.findMany({
      select: { id: true },
      where: { organizationId },
    });
    const artifactIds = artifacts.map((artifact) => artifact.id);
    await db.agentSessionEvent.deleteMany({
      where: { agentSessionId: { in: artifactIds } },
    });
    await db.agentSessionUsageRollup.deleteMany({
      where: { artifactId: { in: artifactIds } },
    });
    await db.sessionDetail.deleteMany({
      where: { artifactId: { in: artifactIds } },
    });
    await db.artifact.deleteMany({ where: { id: { in: artifactIds } } });
    await db.computeTarget.deleteMany({ where: { organizationId } });
    await db.user.deleteMany({ where: { organizationId } });
    await db.organization.deleteMany({ where: { id: organizationId } });
  });
}

describeIfDb("session event persistence past the argument ceiling", () => {
  let organizationId: string | null = null;

  afterEach(async () => {
    if (organizationId) {
      await cleanupOrganization(organizationId);
      organizationId = null;
    }
  });

  it("persists every event of a session past the ceiling, by identity", async () => {
    expect(EVENT_COUNT).toBeGreaterThan(AGENT_SESSION_EVENT_INSERT_CHUNK_SIZE);

    organizationId = await createTestOrganization();
    const user = await createTestUser(organizationId);
    const computeTarget = await withDb((db) =>
      db.computeTarget.create({
        data: {
          machineName: "iss10168-argument-ceiling",
          organizationId: organizationId as string,
          platform: "darwin",
          userId: user.id,
        },
        select: { id: true },
      })
    );

    await agentSessionsService.upsertSessions(
      {
        computeTargetId: computeTarget.id,
        organizationId,
        userId: user.id,
      },
      buildPayload()
    );

    const persisted = await readPersistedEvents(computeTarget.id);
    expect(persisted.sessionCount).toBe(1);
    expect(persisted.events).toHaveLength(EVENT_COUNT);

    const byExternalId = new Map(
      persisted.events.map((event) => [event.externalEventId, event])
    );
    expect(byExternalId.size).toBe(EVENT_COUNT);

    const mismatched: string[] = [];
    for (let index = 0; index < EVENT_COUNT; index += 1) {
      const expected = expectedEventAt(index);
      const actual = byExternalId.get(expected.externalEventId);
      if (
        actual?.agentExternalId !== expected.agentExternalId ||
        actual?.eventType !== expected.eventType ||
        actual?.toolName !== expected.toolName ||
        actual?.eventCreatedAt.getTime() !== expected.eventCreatedAt.getTime()
      ) {
        mismatched.push(expected.externalEventId);
      }
    }
    expect(mismatched).toEqual([]);
  });

  it("re-syncing the same session stays idempotent across chunk boundaries", async () => {
    organizationId = await createTestOrganization();
    const user = await createTestUser(organizationId);
    const computeTarget = await withDb((db) =>
      db.computeTarget.create({
        data: {
          machineName: "iss10168-argument-ceiling-resync",
          organizationId: organizationId as string,
          platform: "darwin",
          userId: user.id,
        },
        select: { id: true },
      })
    );
    const context = {
      computeTargetId: computeTarget.id,
      organizationId,
      userId: user.id,
    };

    await agentSessionsService.upsertSessions(context, buildPayload());
    await agentSessionsService.upsertSessions(context, buildPayload());

    const persisted = await readPersistedEvents(computeTarget.id);
    expect(persisted.events).toHaveLength(EVENT_COUNT);

    const boundaryIndexes = [
      0,
      AGENT_SESSION_EVENT_INSERT_CHUNK_SIZE - 1,
      AGENT_SESSION_EVENT_INSERT_CHUNK_SIZE,
      EVENT_COUNT - 1,
    ];
    const byExternalId = new Map(
      persisted.events.map((event) => [event.externalEventId, event])
    );
    for (const index of boundaryIndexes) {
      const expected = expectedEventAt(index);
      expect(byExternalId.get(expected.externalEventId)).toMatchObject({
        agentExternalId: expected.agentExternalId,
        eventType: expected.eventType,
        toolName: expected.toolName,
      });
    }
  });
});

describe("session event INSERT chunk bound", () => {
  it("keeps one statement within the verbatim bind ceiling, and at least one row wide", () => {
    const widestStatementBindParameters =
      AGENT_SESSION_EVENT_INSERT_CHUNK_SIZE *
      AGENT_SESSION_EVENT_BIND_PARAMETERS_PER_ROW;
    expect(widestStatementBindParameters).toBeLessThanOrEqual(
      POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS
    );
    expect(widestStatementBindParameters + 1).toBeLessThanOrEqual(
      POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS
    );
    expect(AGENT_SESSION_EVENT_INSERT_CHUNK_SIZE).toBeGreaterThanOrEqual(1);
  });
});
