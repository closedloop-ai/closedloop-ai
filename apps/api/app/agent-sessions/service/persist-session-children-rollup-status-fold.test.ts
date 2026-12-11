import {
  SESSION_STATUS,
  type SessionStatus,
} from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildSyncedSession } from "@/__tests__/support/agent-sessions/service.test-harness";
import { persistSessionChildren } from "./persist-session-children";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const ARTIFACT_ID = "a-1";
const ORGANIZATION_ID = "org-1";

const RETIRED_STATUS_WAITING = "waiting";
const RETIRED_STATUS_COMPLETED = "completed";
const RETIRED_STATUS_ABANDONED = "abandoned";
const UNMODELLED_STATUS = "brand-new-status";

const SOUND_ANALYTICS = {
  agentTurns: 2,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  errorEvents: 0,
  estimatedCostUsd: 1.5,
  eventCount: 3,
  harness: "claude",
  humanTurns: 1,
  inputTokens: 10,
  isHuman: true,
  outputTokens: 5,
  startedAt: "2026-08-01T00:00:00.000Z",
  startedDay: "2026-08-01",
  status: SESSION_STATUS.INACTIVE,
  toolInvocations: 4,
};

function txWithSpies() {
  const rollupUpsert = vi.fn().mockResolvedValue({ artifactId: ARTIFACT_ID });
  const tx = {
    $executeRawUnsafe: vi.fn(),
    $queryRawUnsafe: vi
      .fn()
      .mockResolvedValue([
        { toolUseCount: 0n, errorCount: 0n, maxEventCreatedAt: null },
      ]),
    agentSessionActivitySegment: {
      createMany: vi.fn(),
      deleteMany: vi.fn(),
      findFirst: vi.fn(),
    },
    agentSessionEvent: { deleteMany: vi.fn() },
    agentSessionTokenEvent: { createMany: vi.fn() },
    agentSessionTokenUsage: { createMany: vi.fn(), deleteMany: vi.fn() },
    agentSessionUsageRollup: { upsert: rollupUpsert },
    artifact: { findFirst: vi.fn() },
    sessionDetail: { update: vi.fn().mockResolvedValue({}) },
  };
  return { rollupUpsert, tx };
}

async function persistRollupStatus(
  analyticsOverrides: Record<string, unknown>,
  guardedStatus: SessionStatus = SESSION_STATUS.ACTIVE
): Promise<{ create: { status: unknown }; update: { status: unknown } }> {
  const { rollupUpsert, tx } = txWithSpies();
  const session = buildSyncedSession({ events: [] }) as Record<string, unknown>;
  session.sessionAnalytics = { ...SOUND_ANALYTICS, ...analyticsOverrides };
  await persistSessionChildren(
    tx as unknown as Parameters<typeof persistSessionChildren>[0],
    ARTIFACT_ID,
    ORGANIZATION_ID,
    session as never,
    [],
    { guardedStatus, shouldReplace: false, shouldUpdateTokenEventCosts: true }
  );
  const [call] = rollupUpsert.mock.calls;
  if (!call) {
    throw new Error("the usage-rollup upsert never ran");
  }
  return call[0];
}

describe("agent_session_usage_rollups.status fold (ISS-9434)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    RETIRED_STATUS_WAITING,
    RETIRED_STATUS_COMPLETED,
    RETIRED_STATUS_ABANDONED,
    UNMODELLED_STATUS,
  ])(
    "folds the unrecognized spelling %s to the lifecycle set instead of storing it",
    async (rawStatus) => {
      const upsert = await persistRollupStatus({ status: rawStatus });

      expect(upsert.create.status).toBe(SESSION_STATUS.ACTIVE);
      expect(upsert.update.status).toBe(SESSION_STATUS.ACTIVE);
    }
  );

  it("keeps the stored terminal status when a straggler batch claims the run is active", async () => {
    const upsert = await persistRollupStatus(
      { status: SESSION_STATUS.ACTIVE },
      SESSION_STATUS.INACTIVE
    );

    expect(upsert.create.status).toBe(SESSION_STATUS.INACTIVE);
    expect(upsert.update.status).toBe(SESSION_STATUS.INACTIVE);
  });

  it("lets a terminal incoming status through against a terminal guard", async () => {
    const upsert = await persistRollupStatus(
      { status: SESSION_STATUS.ERROR },
      SESSION_STATUS.INACTIVE
    );

    expect(upsert.create.status).toBe(SESSION_STATUS.ERROR);
  });

  it("does not invent a status for a session with none, whatever the guard says", async () => {
    const upsert = await persistRollupStatus(
      { status: null },
      SESSION_STATUS.INACTIVE
    );

    expect(upsert.create.status).toBeNull();
  });

  it("still writes the rollup row — an unrecognized status never rejects the payload", async () => {
    const upsert = await persistRollupStatus({ status: UNMODELLED_STATUS });

    expect(upsert.create).toMatchObject({
      artifactId: ARTIFACT_ID,
      eventCount: SOUND_ANALYTICS.eventCount,
      status: SESSION_STATUS.ACTIVE,
    });
  });

  it.each(Object.values(SESSION_STATUS))(
    "stores the lifecycle value %s unchanged",
    async (lifecycle) => {
      const upsert = await persistRollupStatus({ status: lifecycle });

      expect(upsert.create.status).toBe(lifecycle);
    }
  );

  it("writes NULL when the payload carries no rollup status, never a fabricated active", async () => {
    const upsert = await persistRollupStatus({ status: null });

    expect(upsert.create.status).toBeNull();
    expect(upsert.update.status).toBeNull();
  });
});
