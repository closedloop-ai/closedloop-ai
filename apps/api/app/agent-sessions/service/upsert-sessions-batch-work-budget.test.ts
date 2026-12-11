import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(
    vi.fn((fn: (db: unknown) => unknown) => fn({})),
    { tx: vi.fn() }
  ),
  emitTelemetryMetric: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  recordObservedRepositories: vi.fn(),
  upsertSessionSlice: vi.fn(),
  stampIngestSyncWatermark: vi.fn(),
  stampIngestWatermarkAfterFailedBatch: vi.fn(),
}));

vi.mock("./attribution/project-committed-allocations", () => ({
  projectCommittedAllocations: vi.fn(),
}));
vi.mock("@repo/database", () => ({ withDb: mocks.withDb }));
vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, warn: mocks.logWarn },
}));
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mocks.emitTelemetryMetric,
}));
vi.mock("@/lib/github/observed-repository-store", () => ({
  recordObservedRepositories: mocks.recordObservedRepositories,
}));
vi.mock("./upsert-session-slice", () => ({
  upsertSessionSlice: mocks.upsertSessionSlice,
}));
vi.mock("./ingest-sync-stamp", () => ({
  stampIngestSyncWatermark: mocks.stampIngestSyncWatermark,
  stampIngestWatermarkAfterFailedBatch:
    mocks.stampIngestWatermarkAfterFailedBatch,
}));
vi.mock("./artifact-links/slug-links", () => ({
  resolveArtifactSlugMap: vi.fn().mockResolvedValue(new Map()),
}));
vi.mock("@/app/settings/frustration-setting-service", () => ({
  frustrationSettingService: { isFrustrationEnabled: async () => false },
}));

import {
  legacyPayload,
  rowLevelAckPayload,
} from "@/__tests__/support/agent-sessions/upsert-sessions-batch.test-fixtures";
import { activityTilingStrippedThrottle } from "./activity-tiling-strip";
import {
  AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS,
  AGENT_SESSION_UPSERT_TX_TIMEOUT_MS,
  SessionIngestWorkBudget,
} from "./ingest-work-budget";
import { SessionSyncMetric } from "./session-sync-metrics";
import { upsertSessionsBatch } from "./upsert-sessions-batch";

const ORGANIZATION_ID = "org-budget-1";
const COMPUTE_TARGET_ID = "target-budget-1";
const CONTEXT = {
  organizationId: ORGANIZATION_ID,
  userId: "user-budget-1",
  computeTargetId: COMPUTE_TARGET_ID,
};

const FAR_PAST_BUDGET_MS = 999_999;

const JUST_UNDER_BUDGET_MS = 19_900;

const MID_BUDGET_MS = 6000;

const SLOW_ACQUIRE_MS = 4900;

function sliceTransactionOptions(): Array<{
  maxWait: number;
  timeout: number;
}> {
  return mocks.withDb.tx.mock.calls.map(
    (call) => call[1] as { maxWait: number; timeout: number }
  );
}

function sessionIds(count: number, offset = 0): string[] {
  return Array.from({ length: count }, (_, index) => `ext-${index + offset}`);
}

function scriptedClock(readings: readonly number[]): () => number {
  let index = 0;
  return () => {
    const reading = readings[index];
    if (reading === undefined) {
      throw new Error(`scriptedClock exhausted after ${index} readings`);
    }
    index += 1;
    return reading;
  };
}

function persistedIdsFrom(): string[] {
  return mocks.upsertSessionSlice.mock.calls.map(
    (call) =>
      (call[1] as { session: { externalSessionId: string } }).session
        .externalSessionId
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  activityTilingStrippedThrottle.clear();
  mocks.withDb.mockImplementation((fn: (db: unknown) => unknown) =>
    fn({
      computeTarget: { findFirst: async () => ({ id: COMPUTE_TARGET_ID }) },
    })
  );
  mocks.withDb.tx.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn({ $executeRaw: async () => 0 })
  );
  mocks.upsertSessionSlice.mockImplementation(() => ({
    persisted: true,
    observedRepositoryFullNames: [],
  }));
  mocks.recordObservedRepositories.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("upsertSessionsBatch — ingest runtime budget", () => {
  it("stops opening slices once the budget is spent and echoes only what it reached", async () => {
    const result = await upsertSessionsBatch(
      CONTEXT,
      rowLevelAckPayload(sessionIds(10)),
      { readNowMs: scriptedClock([0, 1, 2, FAR_PAST_BUDGET_MS]) }
    );

    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(3);
    expect(result.persistedSessionIds).toEqual(["ext-0", "ext-1", "ext-2"]);
  });

  it("reports the deferred tail rather than truncating it silently", async () => {
    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(sessionIds(10)), {
      readNowMs: scriptedClock([0, 1, 2, FAR_PAST_BUDGET_MS]),
    });

    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.IngestRuntimeBudgetDeferred,
        organizationId: ORGANIZATION_ID,
        computeTargetId: COMPUTE_TARGET_ID,
        count: 7,
        attemptedSessionCount: 3,
      })
    );
  });

  it("emits no deferral for a batch that ran to completion", async () => {
    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(sessionIds(4)), {
      readNowMs: scriptedClock([0, 1, 2, 3]),
    });

    expect(mocks.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.IngestRuntimeBudgetDeferred,
      })
    );
  });

  it("converges: the deferred tail is persisted by the next request", async () => {
    const all = sessionIds(10);
    const first = await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(all), {
      readNowMs: scriptedClock([0, 1, 2, FAR_PAST_BUDGET_MS]),
    });

    const stillQueued = all.filter(
      (id) => !first.persistedSessionIds.includes(id)
    );
    mocks.upsertSessionSlice.mockClear();

    const second = await upsertSessionsBatch(
      CONTEXT,
      rowLevelAckPayload(stillQueued),
      { readNowMs: scriptedClock(stillQueued.map(() => 0)) }
    );

    expect(persistedIdsFrom()).toEqual(stillQueued);
    expect([
      ...first.persistedSessionIds,
      ...second.persistedSessionIds,
    ]).toEqual(all);
  });

  it("always attempts at least one session, so a request cannot livelock", async () => {
    const result = await upsertSessionsBatch(
      CONTEXT,
      rowLevelAckPayload(sessionIds(10)),
      { readNowMs: scriptedClock([0, FAR_PAST_BUDGET_MS]) }
    );

    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(1);
    expect(result.persistedSessionIds).toEqual(["ext-0"]);
  });

  it("never defers for a client that cannot express a partial batch", async () => {
    const result = await upsertSessionsBatch(
      CONTEXT,
      legacyPayload(sessionIds(10)),
      { readNowMs: scriptedClock([0, FAR_PAST_BUDGET_MS]) }
    );

    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(10);
    expect(result.persistedSessionIds).toEqual(sessionIds(10));
    expect(mocks.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.IngestRuntimeBudgetDeferred,
      })
    );
  });

  it("refuses a slice the remaining deadline cannot cover, not merely one past the budget", async () => {
    const result = await upsertSessionsBatch(
      CONTEXT,
      rowLevelAckPayload(sessionIds(10)),
      {
        readNowMs: scriptedClock([
          0,
          ...sessionIds(9).map(() => JUST_UNDER_BUDGET_MS),
        ]),
      }
    );

    expect(JUST_UNDER_BUDGET_MS).toBeLessThan(
      SessionIngestWorkBudget.RuntimeMs
    );
    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(1);
    expect(result.persistedSessionIds).toEqual(["ext-0"]);
    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.IngestRuntimeBudgetDeferred,
        count: 9,
        attemptedSessionCount: 1,
      })
    );
  });

  it("gives an admitted slice only the deadline the request can still cover", async () => {
    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(sessionIds(2)), {
      readNowMs: scriptedClock([0, MID_BUDGET_MS]),
    });

    const [first, second] = sliceTransactionOptions();
    expect(first.timeout).toBe(AGENT_SESSION_UPSERT_TX_TIMEOUT_MS);
    expect(MID_BUDGET_MS + second.maxWait + second.timeout).toBeLessThanOrEqual(
      SessionIngestWorkBudget.RuntimeMs
    );
    expect(second.timeout).toBeGreaterThan(0);
    expect(second.maxWait).toBe(AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS);
  });

  it("leaves a legacy client's slices on the unclamped guardrail", async () => {
    await upsertSessionsBatch(CONTEXT, legacyPayload(sessionIds(3)), {
      readNowMs: scriptedClock([0, FAR_PAST_BUDGET_MS]),
    });

    expect(sliceTransactionOptions()).toEqual([
      {
        maxWait: AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS,
        timeout: AGENT_SESSION_UPSERT_TX_TIMEOUT_MS,
      },
      {
        maxWait: AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS,
        timeout: AGENT_SESSION_UPSERT_TX_TIMEOUT_MS,
      },
      {
        maxWait: AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS,
        timeout: AGENT_SESSION_UPSERT_TX_TIMEOUT_MS,
      },
    ]);
  });

  it("rejects a truncated batch whose every ATTEMPTED slice threw", async () => {
    mocks.upsertSessionSlice.mockImplementation(() => {
      throw new Error("slice exploded");
    });

    await expect(
      upsertSessionsBatch(CONTEXT, rowLevelAckPayload(sessionIds(10)), {
        readNowMs: scriptedClock([0, 1, 2, FAR_PAST_BUDGET_MS]),
      })
    ).rejects.toThrow("slice exploded");
    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(3);
  });

  it("arms each slice's statement_timeout with its whole transaction budget, however long the connection acquire took (ISS-14750)", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 0 });
    const armed: unknown[] = [];
    mocks.withDb.tx.mockImplementation((fn: (tx: unknown) => unknown) => {
      vi.setSystemTime(Date.now() + SLOW_ACQUIRE_MS);
      return fn({
        $executeRaw: (_sql: TemplateStringsArray, ...values: unknown[]) => {
          armed.push(...values);
          return Promise.resolve(0);
        },
      });
    });

    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(sessionIds(2)), {
      readNowMs: scriptedClock([0, MID_BUDGET_MS]),
    });

    expect(SLOW_ACQUIRE_MS).toBeLessThan(AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS);
    expect(sliceTransactionOptions().map((options) => options.timeout)).toEqual(
      [
        AGENT_SESSION_UPSERT_TX_TIMEOUT_MS,
        SessionIngestWorkBudget.RuntimeMs -
          MID_BUDGET_MS -
          AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS,
      ]
    );
    expect(armed).toEqual(
      sliceTransactionOptions().map((options) => `${options.timeout}ms`)
    );
  });
});
