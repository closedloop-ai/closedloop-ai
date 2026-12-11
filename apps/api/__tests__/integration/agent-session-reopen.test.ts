import { randomUUID } from "node:crypto";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
  type SyncedAgentSession,
  type SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import {
  LEGACY_WAITING_WIRE_STATUS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { staleSessionReaperService } from "@/app/agent-sessions/stale-session-reaper-service";
import {
  autoRollbackTransactionJoining,
  createTestOrganization,
  createTestUser,
} from "../utils/db-helpers";

const joinAmbientTransaction = autoRollbackTransactionJoining(
  "these cases pin reopen and last_activity_at monotonicity plus what the stale sweep classifies, not the reaper's per-batch commit boundary — which still has no committed-fixture coverage anywhere — nor the sync batch's per-session boundary, which has its own committed fixture in app/agent-sessions/service/upsert-sessions-batch-commit-boundary.integration.test.ts (ISS-11312)"
);

const env = keys();
const hasDatabase = !!env.DATABASE_URL;
const describeIfDb = hasDatabase ? describe : describe.skip;

const TWO_DAYS_AGO = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
const TEST_NOW = new Date();

function createComputeTarget(organizationId: string, userId: string) {
  return withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId,
        machineName: "reopen-integration-test",
        platform: "darwin",
      },
      select: { id: true },
    })
  );
}

function makeEvent(
  externalEventId: string,
  createdAt: Date
): SyncedAgentSessionEvent {
  return {
    externalEventId,
    eventType: "assistant",
    createdAt: createdAt.toISOString(),
  };
}

function buildSession(
  externalSessionId: string,
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId,
    name: "FEA-3810 reopen test",
    status: SESSION_STATUS.ACTIVE,
    harness: "claude",
    cwd: "/tmp/worktree",
    model: "claude-opus",
    startedAt: TWO_DAYS_AGO.toISOString(),
    updatedAt: TWO_DAYS_AGO.toISOString(),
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
    batchId: randomUUID(),
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: sessions.length,
    sessions,
  };
}

function findSessionRow(computeTargetId: string, externalSessionId: string) {
  return withDb((db) =>
    db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: {
        sessionEndedAt: true,
        awaitingInputSince: true,
        lastActivityAt: true,
        artifact: { select: { status: true } },
      },
    })
  );
}

async function withStaleSessionThresholdHours<T>(
  hours: string,
  fn: () => Promise<T>
): Promise<T> {
  const prev = process.env.STALE_SESSION_AGE_HOURS;
  process.env.STALE_SESSION_AGE_HOURS = hours;
  try {
    return await fn();
  } finally {
    if (prev === undefined) {
      Reflect.deleteProperty(process.env, "STALE_SESSION_AGE_HOURS");
    } else {
      process.env.STALE_SESSION_AGE_HOURS = prev;
    }
  }
}

describeIfDb("agent-session reopen (FEA-3810)", () => {
  it("reopens an inactive session when a strictly newer event arrives via upsertSessions", async () => {
    const extId = `reopen-newer-${randomUUID()}`;

    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      const initialEvent = makeEvent("evt-initial", TWO_DAYS_AGO);
      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSession(extId, {
            status: SESSION_STATUS.ACTIVE,
            events: [initialEvent],
          }),
        ])
      );

      const sweepResult = await withStaleSessionThresholdHours("1", () =>
        staleSessionReaperService.runStaleSessionSweep()
      );
      expect(sweepResult.reaped).toBeGreaterThanOrEqual(1);

      const afterReap = await findSessionRow(computeTarget.id, extId);
      expect(afterReap?.artifact.status).toBe(SESSION_STATUS.INACTIVE);
      expect(afterReap?.sessionEndedAt).not.toBeNull();

      const newerEvent = makeEvent("evt-newer", TEST_NOW);
      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSession(extId, {
            status: SESSION_STATUS.ACTIVE,
            events: [initialEvent, newerEvent],
          }),
        ])
      );

      const afterReopen = await findSessionRow(computeTarget.id, extId);
      expect(afterReopen?.artifact.status).toBe(SESSION_STATUS.ACTIVE);
      expect(afterReopen?.sessionEndedAt).toBeNull();
    });
  });

  it("leaves an inactive session inactive when the resync carries no new events", async () => {
    const extId = `reopen-stale-${randomUUID()}`;

    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTarget = await createComputeTarget(organizationId, user.id);
      const ctx = {
        organizationId,
        userId: user.id,
        computeTargetId: computeTarget.id,
      };

      const staleEvent = makeEvent("evt-stale", TWO_DAYS_AGO);
      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSession(extId, {
            status: SESSION_STATUS.ACTIVE,
            events: [staleEvent],
          }),
        ])
      );

      await withStaleSessionThresholdHours("1", () =>
        staleSessionReaperService.runStaleSessionSweep()
      );

      const afterReap = await findSessionRow(computeTarget.id, extId);
      expect(afterReap?.artifact.status).toBe(SESSION_STATUS.INACTIVE);
      expect(afterReap?.sessionEndedAt).not.toBeNull();
      const reaperEndedAt = afterReap!.sessionEndedAt!;

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSession(extId, {
            status: LEGACY_WAITING_WIRE_STATUS,
            awaitingInputSince: TEST_NOW.toISOString(),
            events: [],
          }),
        ])
      );

      const afterStaleRetry = await findSessionRow(computeTarget.id, extId);
      expect(afterStaleRetry?.artifact.status).toBe(SESSION_STATUS.INACTIVE);
      expect(afterStaleRetry?.awaitingInputSince).toBeNull();
      expect(afterStaleRetry?.sessionEndedAt?.getTime()).toBe(
        reaperEndedAt.getTime()
      );
    });
  });
});

describeIfDb("agent-session last_activity_at monotonicity (ISS-4439)", () => {
  const startAt = new Date("2026-05-01T00:00:00.000Z");
  const olderAt = new Date("2026-05-10T00:00:00.000Z");
  const laterAt = new Date("2026-05-20T17:00:00.000Z");

  it("keeps last_activity_at at the later event's time when a replacement sync re-inserts an older event set", async () => {
    const extId = `iss4439-monotonic-${randomUUID()}`;

    await joinAmbientTransaction(async () => {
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
          buildSession(extId, {
            status: SESSION_STATUS.ACTIVE,
            startedAt: startAt.toISOString(),
            updatedAt: laterAt.toISOString(),
            dataRevision: 1,
            events: [makeEvent("evt-later", laterAt)],
          }),
        ])
      );

      const afterFirst = await findSessionRow(computeTarget.id, extId);
      expect(afterFirst?.lastActivityAt?.getTime()).toBe(laterAt.getTime());

      await agentSessionsService.upsertSessions(
        ctx,
        buildPayload([
          buildSession(extId, {
            status: SESSION_STATUS.ACTIVE,
            startedAt: startAt.toISOString(),
            updatedAt: laterAt.toISOString(),
            dataRevision: 2,
            events: [makeEvent("evt-older", olderAt)],
          }),
        ])
      );

      const afterReplacement = await findSessionRow(computeTarget.id, extId);
      expect(afterReplacement?.lastActivityAt?.getTime()).toBe(
        laterAt.getTime()
      );
    });
  });
});
