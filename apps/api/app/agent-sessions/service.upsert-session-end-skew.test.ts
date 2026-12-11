import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDefaultAgentSessionEventMocks,
  buildSlugCounterMock,
  buildSyncedSession,
  installDb,
  persistedSessionDetail,
  SESSION_STARTED_AT,
  SESSION_UPDATED_AT,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import { SessionSyncMetric } from "./service/session-sync-metrics";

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

import { agentSessionsService } from "./service";

const PERSISTED_ARTIFACT_ID = "persisted-session-1";

const CONTEXT = {
  organizationId: "org-1",
  userId: "user-1",
  computeTargetId: "target-1",
};

const RECEIVED_AT = new Date("2026-05-20T18:00:00.000Z");

const ONE_DAY_AHEAD = new Date("2026-05-21T18:00:00.000Z");
const ONE_MS_PAST_ONE_DAY_AHEAD = new Date("2026-05-21T18:00:00.001Z");
const TWO_DAYS_AHEAD = new Date("2026-05-22T18:00:00.000Z");
const ONE_HOUR_AHEAD = new Date("2026-05-20T19:00:00.000Z");

const STORED_END = new Date("2026-05-20T17:30:00.000Z");

function buildExistingRow(sessionEndedAt: Date | null) {
  return {
    artifactId: PERSISTED_ARTIFACT_ID,
    agents: [],
    dataRevision: null,
    sessionStartedAt: SESSION_STARTED_AT,
    sessionUpdatedAt: SESSION_UPDATED_AT,
    sessionEndedAt,
    artifact: { status: SESSION_STATUS.INACTIVE },
  };
}

async function upsertAndReadEnds(
  existingRow: ReturnType<typeof buildExistingRow> | null,
  endedAt: Date | null
): Promise<{ create: Date | null; update: Date | null }> {
  const upsert = vi.fn().mockImplementation((args) =>
    persistedSessionDetail(PERSISTED_ARTIFACT_ID, {
      sessionEndedAt: existingRow
        ? (args.update.sessionEndedAt ?? null)
        : (args.create.sessionEndedAt ?? null),
    })
  );

  installDb({
    slugCounter: buildSlugCounterMock(),
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue(existingRow),
      upsert,
      update: vi.fn().mockResolvedValue({}),
    },
    agentSessionEvent: buildDefaultAgentSessionEventMocks(),
    agentSessionTokenUsage: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  });

  await agentSessionsService.upsertSessions(CONTEXT, {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "0196f2df-5b7d-7e72-9e4c-8d8af9fba011",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [
      buildSyncedSession({
        status: SESSION_STATUS.INACTIVE,
        endedAt: endedAt?.toISOString(),
      }),
    ],
  });

  if (upsert.mock.calls.length !== 1) {
    throw new Error(
      `expected exactly one sessionDetail.upsert, saw ${upsert.mock.calls.length}`
    );
  }
  const upsertArg = upsert.mock.calls[0][0];
  return {
    create: upsertArg.create.sessionEndedAt ?? null,
    update: upsertArg.update.sessionEndedAt ?? null,
  };
}

function contradictorySessionEndEmissions() {
  return mocks.emitTelemetryMetric.mock.calls
    .map(([emission]) => emission)
    .filter(
      (emission) =>
        emission?.metric === SessionSyncMetric.ContradictorySessionEndDropped
    );
}

describe("upsertSessions — implausibly-future sessionEndedAt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(RECEIVED_AT);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("refuses an end two days ahead of receive time on the create arm", async () => {
    const ends = await upsertAndReadEnds(null, TWO_DAYS_AHEAD);

    expect(ends.create).toBeNull();
  });

  it("still persists an end one hour ahead, which is ordinary clock drift", async () => {
    const ends = await upsertAndReadEnds(null, ONE_HOUR_AHEAD);

    expect(ends.create).toEqual(ONE_HOUR_AHEAD);
  });

  it("persists an end exactly one day ahead and refuses one a millisecond past it", async () => {
    const atBoundary = await upsertAndReadEnds(null, ONE_DAY_AHEAD);
    const pastBoundary = await upsertAndReadEnds(
      null,
      ONE_MS_PAST_ONE_DAY_AHEAD
    );

    expect(atBoundary.create).toEqual(ONE_DAY_AHEAD);
    expect(pastBoundary.create).toBeNull();
  });

  it("keeps a legitimate stored end when the payload carries an implausible one", async () => {
    const ends = await upsertAndReadEnds(
      buildExistingRow(STORED_END),
      TWO_DAYS_AHEAD
    );

    expect(ends.update).toEqual(STORED_END);
  });

  it("writes no end on the update arm when the row had none and the payload is implausible", async () => {
    const ends = await upsertAndReadEnds(
      buildExistingRow(null),
      TWO_DAYS_AHEAD
    );

    expect(ends.update).toBeNull();
  });
});

describe("upsertSessions — implausibly-future sessionEndedAt telemetry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(RECEIVED_AT);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts the refusal on the existing contradictory-session-end metric", async () => {
    const ends = await upsertAndReadEnds(null, TWO_DAYS_AHEAD);

    expect(ends.create).toBeNull();
    expect(contradictorySessionEndEmissions()).toEqual([
      expect.objectContaining({
        metric: SessionSyncMetric.ContradictorySessionEndDropped,
        organizationId: CONTEXT.organizationId,
        computeTargetId: CONTEXT.computeTargetId,
        count: 1,
      }),
    ]);
  });

  it("counts the refusal even when a stored end survived it", async () => {
    const ends = await upsertAndReadEnds(
      buildExistingRow(STORED_END),
      TWO_DAYS_AHEAD
    );

    expect(ends.update).toEqual(STORED_END);
    expect(contradictorySessionEndEmissions()).toEqual([
      expect.objectContaining({
        metric: SessionSyncMetric.ContradictorySessionEndDropped,
        count: 1,
      }),
    ]);
  });

  it("stays silent when the end was plausible and was stored", async () => {
    const ends = await upsertAndReadEnds(null, ONE_HOUR_AHEAD);

    expect(ends.create).toEqual(ONE_HOUR_AHEAD);
    expect(contradictorySessionEndEmissions()).toEqual([]);
  });
});
