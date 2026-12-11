import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
  MAX_SUPPORTED_DATA_REVISION,
  type SyncedAgentSession,
  type SyncedAgentSessionAgent,
  type SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { agentSessionsService } from "@/app/agent-sessions/service";
import {
  createTestOrganization,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;
const describeIfDb = hasDatabase ? describe : describe.skip;

const SESSION_STARTED_AT = new Date("2026-06-10T10:00:00.000Z");
const SESSION_UPDATED_AT = new Date("2026-06-10T11:00:00.000Z");

function createComputeTarget(organizationId: string, userId: string) {
  return withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId,
        machineName: "revision-test",
        platform: "darwin",
      },
      select: { id: true },
    })
  );
}

function buildSyncedSession(
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: "ext-session-rev",
    name: "Revision test session",
    status: "active",
    harness: "claude",
    cwd: "/tmp/worktree",
    model: "claude-opus",
    startedAt: SESSION_STARTED_AT.toISOString(),
    updatedAt: SESSION_UPDATED_AT.toISOString(),
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...overrides,
  };
}

function buildPayload(
  sessions: SyncedAgentSession[]
): DesktopAgentSessionsPayload {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "revision-test-batch-id",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: sessions.length,
    sessions,
  };
}

function makeEvent(
  externalEventId: string,
  eventType = "assistant"
): SyncedAgentSessionEvent {
  return {
    externalEventId,
    eventType,
    createdAt: SESSION_STARTED_AT.toISOString(),
  };
}

function makeAgent(
  externalAgentId: string,
  overrides: Partial<SyncedAgentSessionAgent> = {}
): SyncedAgentSessionAgent {
  return {
    externalAgentId,
    name: `Agent ${externalAgentId}`,
    type: "main",
    status: SESSION_STATUS.INACTIVE,
    ...overrides,
  };
}

function findSessionDetail(computeTargetId: string, externalSessionId: string) {
  return withDb((db) =>
    db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: {
        artifactId: true,
        dataRevision: true,
        toolUseCount: true,
        errorCount: true,
        agents: true,
      },
    })
  );
}

function findEvents(agentSessionId: string) {
  return withDb((db) =>
    db.agentSessionEvent.findMany({
      where: { agentSessionId },
      orderBy: { eventCreatedAt: "asc" },
      select: { externalEventId: true, eventType: true },
    })
  );
}

function findGuardedFields(computeTargetId: string, externalSessionId: string) {
  return withDb((db) =>
    db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: {
        artifactId: true,
        sessionStartedAt: true,
        sessionUpdatedAt: true,
        sessionEndedAt: true,
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
        estimatedCost: true,
        artifact: { select: { status: true } },
      },
    })
  );
}

function sumPerModelTokenUsage(agentSessionId: string) {
  return withDb((db) =>
    db.agentSessionTokenUsage.aggregate({
      where: { agentSessionId },
      _sum: {
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
        estimatedCost: true,
      },
    })
  );
}

describeIfDb("revision-gated replace-on-resync (FEA-1787)", () => {
  it("replaces events and agents when resync carries a different dataRevision", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            agents: [makeAgent("agent-a")],
            events: [makeEvent("old-evt-1"), makeEvent("old-evt-2")],
          }),
        ])
      );

      const afterFirst = await findSessionDetail(
        computeTarget.id,
        "ext-session-rev"
      );
      expect(afterFirst?.dataRevision).toBeNull();

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            dataRevision: 2,
            agents: [makeAgent("agent-b"), makeAgent("agent-c")],
            events: [makeEvent("new-evt-1"), makeEvent("new-evt-2")],
          }),
        ])
      );

      const detail = await findSessionDetail(
        computeTarget.id,
        "ext-session-rev"
      );
      expect(detail?.dataRevision).toBe(2);

      const events = await findEvents(detail?.artifactId ?? "");
      const eventIds = events.map((e) => e.externalEventId);
      expect(eventIds).not.toContain("old-evt-1");
      expect(eventIds).not.toContain("old-evt-2");
      expect(eventIds).toContain("new-evt-1");
      expect(eventIds).toContain("new-evt-2");
      expect(events).toHaveLength(2);

      const agents = detail?.agents as SyncedAgentSessionAgent[];
      const agentIds = agents.map((a) => a.externalAgentId);
      expect(agentIds).not.toContain("agent-a");
      expect(agentIds).toContain("agent-b");
      expect(agentIds).toContain("agent-c");
    });
  });

  it("appends events when resync carries the same dataRevision (no delete)", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            dataRevision: 2,
            events: [makeEvent("old-evt-1"), makeEvent("old-evt-2")],
          }),
        ])
      );

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            dataRevision: 2,
            events: [makeEvent("new-evt-1"), makeEvent("new-evt-2")],
          }),
        ])
      );

      const detail = await findSessionDetail(
        computeTarget.id,
        "ext-session-rev"
      );
      const events = await findEvents(detail?.artifactId ?? "");
      const eventIds = events.map((e) => e.externalEventId);

      expect(eventIds).toContain("old-evt-1");
      expect(eventIds).toContain("old-evt-2");
      expect(eventIds).toContain("new-evt-1");
      expect(eventIds).toContain("new-evt-2");
      expect(events).toHaveLength(4);
    });
  });

  it("appends events on both syncs when neither carries a dataRevision (backward-compatible)", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            events: [makeEvent("old-evt-1"), makeEvent("old-evt-2")],
          }),
        ])
      );

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            events: [makeEvent("new-evt-1"), makeEvent("new-evt-2")],
          }),
        ])
      );

      const detail = await findSessionDetail(
        computeTarget.id,
        "ext-session-rev"
      );
      const events = await findEvents(detail?.artifactId ?? "");
      const eventIds = events.map((e) => e.externalEventId);

      expect(eventIds).toContain("old-evt-1");
      expect(eventIds).toContain("old-evt-2");
      expect(eventIds).toContain("new-evt-1");
      expect(eventIds).toContain("new-evt-2");
      expect(events).toHaveLength(4);
    });
  });

  it("triggers replacement when stored dataRevision is NULL and resync brings a non-null revision", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            events: [makeEvent("old-evt-1"), makeEvent("old-evt-2")],
          }),
        ])
      );

      const afterFirst = await findSessionDetail(
        computeTarget.id,
        "ext-session-rev"
      );
      expect(afterFirst?.dataRevision).toBeNull();

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            dataRevision: 2,
            events: [makeEvent("new-evt-1"), makeEvent("new-evt-2")],
          }),
        ])
      );

      const detail = await findSessionDetail(
        computeTarget.id,
        "ext-session-rev"
      );
      expect(detail?.dataRevision).toBe(2);

      const events = await findEvents(detail?.artifactId ?? "");
      const eventIds = events.map((e) => e.externalEventId);

      expect(eventIds).not.toContain("old-evt-1");
      expect(eventIds).not.toContain("old-evt-2");
      expect(eventIds).toContain("new-evt-1");
      expect(eventIds).toContain("new-evt-2");
      expect(events).toHaveLength(2);
    });
  });

  it("converges correctly across chunks: first chunk replaces, subsequent same-revision chunks append", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            events: [makeEvent("legacy-evt")],
          }),
        ])
      );

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            dataRevision: 2,
            events: [makeEvent("e1"), makeEvent("e2"), makeEvent("e3")],
          }),
        ])
      );

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            dataRevision: 2,
            events: [makeEvent("e4"), makeEvent("e5")],
          }),
        ])
      );

      const detail = await findSessionDetail(
        computeTarget.id,
        "ext-session-rev"
      );
      const events = await findEvents(detail?.artifactId ?? "");
      const eventIds = events.map((e) => e.externalEventId);

      expect(eventIds).not.toContain("legacy-evt");
      expect(eventIds).toContain("e1");
      expect(eventIds).toContain("e2");
      expect(eventIds).toContain("e3");
      expect(eventIds).toContain("e4");
      expect(eventIds).toContain("e5");
      expect(events).toHaveLength(5);
    });
  });

  it("recomputes toolUseCount and errorCount from the new event set after replacement", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            events: [
              makeEvent("old-tool-1", "tool_use"),
              makeEvent("old-tool-2", "tool_use"),
              makeEvent("old-err-1", "error"),
            ],
          }),
        ])
      );

      const afterFirst = await findSessionDetail(
        computeTarget.id,
        "ext-session-rev"
      );
      expect(afterFirst?.toolUseCount).toBe(2);
      expect(afterFirst?.errorCount).toBe(1);

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            dataRevision: 2,
            events: [makeEvent("new-tool-1", "tool_use")],
          }),
        ])
      );

      const detail = await findSessionDetail(
        computeTarget.id,
        "ext-session-rev"
      );
      expect(detail?.toolUseCount).toBe(1);
      expect(detail?.errorCount).toBe(0);
    });
  });

  it("never regresses status or timestamps when an older batch replays after a newer one", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      const newerStarted = new Date("2026-06-10T10:00:00.000Z");
      const newerUpdated = new Date("2026-06-10T12:00:00.000Z");
      const newerEnded = new Date("2026-06-10T12:30:00.000Z");
      const olderStarted = new Date("2026-06-10T09:00:00.000Z");
      const olderUpdated = new Date("2026-06-10T09:30:00.000Z");

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            status: SESSION_STATUS.INACTIVE,
            startedAt: newerStarted.toISOString(),
            updatedAt: newerUpdated.toISOString(),
            endedAt: newerEnded.toISOString(),
          }),
        ])
      );

      const afterNewer = await findGuardedFields(
        computeTarget.id,
        "ext-session-rev"
      );
      expect(afterNewer?.artifact.status).toBe(SESSION_STATUS.INACTIVE);
      expect(afterNewer?.sessionEndedAt).toEqual(newerEnded);

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            status: SESSION_STATUS.ACTIVE,
            startedAt: olderStarted.toISOString(),
            updatedAt: olderUpdated.toISOString(),
            endedAt: undefined,
          }),
        ])
      );

      const afterOlder = await findGuardedFields(
        computeTarget.id,
        "ext-session-rev"
      );
      expect(afterOlder?.artifact.status).toBe(SESSION_STATUS.INACTIVE);
      expect(afterOlder?.sessionStartedAt).toEqual(newerStarted);
      expect(afterOlder?.sessionUpdatedAt).toEqual(newerUpdated);
      expect(afterOlder?.sessionEndedAt).toEqual(newerEnded);
    });
  });

  it("advances status and timestamps when a newer batch follows an older one", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      const olderStarted = new Date("2026-06-10T09:00:00.000Z");
      const olderUpdated = new Date("2026-06-10T09:30:00.000Z");
      const newerStarted = new Date("2026-06-10T10:00:00.000Z");
      const newerUpdated = new Date("2026-06-10T12:00:00.000Z");
      const newerEnded = new Date("2026-06-10T12:30:00.000Z");

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            status: SESSION_STATUS.ACTIVE,
            startedAt: olderStarted.toISOString(),
            updatedAt: olderUpdated.toISOString(),
          }),
        ])
      );

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            status: SESSION_STATUS.INACTIVE,
            startedAt: newerStarted.toISOString(),
            updatedAt: newerUpdated.toISOString(),
            endedAt: newerEnded.toISOString(),
          }),
        ])
      );

      const detail = await findGuardedFields(
        computeTarget.id,
        "ext-session-rev"
      );
      expect(detail?.artifact.status).toBe(SESSION_STATUS.INACTIVE);
      expect(detail?.sessionUpdatedAt).toEqual(newerUpdated);
      expect(detail?.sessionEndedAt).toEqual(newerEnded);
    });
  });

  it("keeps the rollup columns in sync with the per-model table when a later payload omits token usage", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            tokenUsageByModel: [
              {
                model: "claude-opus-4",
                inputTokens: 100,
                outputTokens: 200,
                cacheReadTokens: 300,
                cacheWriteTokens: 400,
                estimatedCostUsd: 1.25,
              },
            ],
          }),
        ])
      );

      const afterFirst = await findGuardedFields(
        computeTarget.id,
        "ext-session-rev"
      );
      expect(Number(afterFirst?.inputTokens)).toBe(100);
      expect(Number(afterFirst?.estimatedCost)).toBe(1.25);

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            tokenUsageByModel: [],
          }),
        ])
      );

      const afterSecond = await findGuardedFields(
        computeTarget.id,
        "ext-session-rev"
      );
      const perModel = await sumPerModelTokenUsage(
        afterSecond?.artifactId ?? ""
      );

      expect(Number(perModel._sum.inputTokens)).toBe(100);
      expect(Number(perModel._sum.estimatedCost)).toBe(1.25);

      expect(Number(afterSecond?.inputTokens)).toBe(
        Number(perModel._sum.inputTokens)
      );
      expect(Number(afterSecond?.outputTokens)).toBe(
        Number(perModel._sum.outputTokens)
      );
      expect(Number(afterSecond?.cacheReadTokens)).toBe(
        Number(perModel._sum.cacheReadTokens)
      );
      expect(Number(afterSecond?.cacheWriteTokens)).toBe(
        Number(perModel._sum.cacheWriteTokens)
      );
      expect(Number(afterSecond?.estimatedCost)).toBe(
        Number(perModel._sum.estimatedCost)
      );
    });
  });
});

describeIfDb("sentinel dataRevision dispositions (ISS-8271)", () => {
  it("folds an unchunked sentinel 0: additive apply, stored revision preserved, later reseal still supersedes", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            externalSessionId: "ext-sentinel-fold",
            dataRevision: 88,
            events: [makeEvent("sealed-evt-1")],
          }),
        ])
      );

      const folded = await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            externalSessionId: "ext-sentinel-fold",
            dataRevision: 0,
            events: [makeEvent("sealed-evt-1"), makeEvent("reassert-evt-2")],
          }),
        ])
      );
      expect(folded.persistedSessionIds).toContain("ext-sentinel-fold");

      const afterFold = await findSessionDetail(
        computeTarget.id,
        "ext-sentinel-fold"
      );
      expect(afterFold?.dataRevision).toBe(88);
      const foldedEvents = await findEvents(afterFold?.artifactId ?? "");
      const foldedIds = foldedEvents.map((e) => e.externalEventId);
      expect(foldedIds).toContain("sealed-evt-1");
      expect(foldedIds).toContain("reassert-evt-2");

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSyncedSession({
            externalSessionId: "ext-sentinel-fold",
            dataRevision: 89,
            events: [makeEvent("resealed-evt-1")],
          }),
        ])
      );
      const resealed = await findSessionDetail(
        computeTarget.id,
        "ext-sentinel-fold"
      );
      expect(resealed?.dataRevision).toBe(89);
      const resealedEvents = await findEvents(resealed?.artifactId ?? "");
      expect(resealedEvents.map((e) => e.externalEventId)).toEqual([
        "resealed-evt-1",
      ]);
    });
  });

  it("holds sentinel -1: writes nothing, omits the id, and batch siblings still persist", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      const result = await agentSessionsService.upsertSessions(ctx, {
        ...buildPayload([
          buildSyncedSession({
            externalSessionId: "ext-healthy",
            dataRevision: 90,
            events: [makeEvent("healthy-evt")],
          }),
          buildSyncedSession({
            externalSessionId: "ext-import-pending",
            dataRevision: -1,
            events: [makeEvent("partial-evt")],
          }),
        ]),
        wantsAcceptedSessionIds: true,
      });
      expect(result.persistedSessionIds).toContain("ext-healthy");
      expect(result.persistedSessionIds).not.toContain("ext-import-pending");

      const healthy = await findSessionDetail(computeTarget.id, "ext-healthy");
      expect(healthy?.dataRevision).toBe(90);

      const held = await findSessionDetail(
        computeTarget.id,
        "ext-import-pending"
      );
      expect(held).toBeNull();
    });
  });

  it("holds a too-new revision: neither committed (poison) nor rejected (dead-letter)", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      const result = await agentSessionsService.upsertSessions(ctx, {
        ...buildPayload([
          buildSyncedSession({
            externalSessionId: "ext-too-new",
            dataRevision: MAX_SUPPORTED_DATA_REVISION + 1,
            events: [makeEvent("future-evt")],
          }),
        ]),
        wantsAcceptedSessionIds: true,
      });
      expect(result.persistedSessionIds).not.toContain("ext-too-new");

      const held = await findSessionDetail(computeTarget.id, "ext-too-new");
      expect(held).toBeNull();
    });
  });

  it("rejects a non-opted-in batch carrying a held-class session before writing anything", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      await expect(
        agentSessionsService.upsertSessions(
          ctx,
          buildPayload([
            buildSyncedSession({
              externalSessionId: "ext-legacy-healthy",
              dataRevision: 90,
              events: [makeEvent("legacy-evt")],
            }),
            buildSyncedSession({
              externalSessionId: "ext-legacy-pending",
              dataRevision: -1,
            }),
          ])
        )
      ).rejects.toThrow("held_revision_requires_row_level_ack");

      const healthy = await findSessionDetail(
        computeTarget.id,
        "ext-legacy-healthy"
      );
      expect(healthy).toBeNull();
    });
  });
});
