import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(
    vi.fn((fn: (db: unknown) => unknown) => fn({})),
    { tx: vi.fn() }
  ),
  emitTelemetryMetric: vi.fn(),
  upsertSessionSlice: vi.fn(),
  stampIngestSyncWatermark: vi.fn(),
  stampIngestWatermarkAfterFailedBatch: vi.fn(),
  recordObservedRepositories: vi.fn(),
}));

vi.mock(
  "@/app/agent-sessions/service/attribution/project-committed-allocations",
  () => ({
    projectCommittedAllocations: vi.fn(),
  })
);
vi.mock("@repo/database", () => ({ withDb: mocks.withDb }));
vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mocks.emitTelemetryMetric,
}));
vi.mock("@/app/agent-sessions/service", () => ({
  agentSessionsService: { upsertSessions: vi.fn() },
}));
vi.mock("@/app/agent-sessions/service/upsert-session-slice", () => ({
  upsertSessionSlice: mocks.upsertSessionSlice,
}));
vi.mock("@/app/agent-sessions/service/ingest-sync-stamp", () => ({
  stampIngestSyncWatermark: mocks.stampIngestSyncWatermark,
  stampIngestWatermarkAfterFailedBatch:
    mocks.stampIngestWatermarkAfterFailedBatch,
}));
vi.mock("@/app/agent-sessions/service/artifact-links/slug-links", () => ({
  resolveArtifactSlugMap: vi.fn().mockResolvedValue(new Map()),
}));
vi.mock("@/lib/github/observed-repository-store", () => ({
  recordObservedRepositories: mocks.recordObservedRepositories,
}));
vi.mock("@/app/settings/frustration-setting-service", () => ({
  frustrationSettingService: { isFrustrationEnabled: async () => false },
}));

import type { DesktopAgentSessionsPayload } from "@repo/api/src/types/agent-session";
import { SessionSyncMetric } from "@/app/agent-sessions/service/session-sync-metrics";
import { upsertSessionsBatch } from "@/app/agent-sessions/service/upsert-sessions-batch";
import {
  DesktopAgentSessionsRateLimiter,
  handleDesktopAgentSessionsEvent,
} from "../desktop-agent-sessions-handler";
import {
  desktopAgentSessionsHandlerContext as baseContext,
  validDesktopAgentSessionsPayload as validPayload,
} from "./desktop-agent-sessions-handler-fixtures";

const SESSION_COUNT = 10;
const FAR_PAST_BUDGET_MS = 999_999;

const [TEMPLATE_SESSION] = validPayload.sessions;

const SOCKET_PAYLOAD = {
  ...validPayload,
  sessionCount: SESSION_COUNT,
  wantsAcceptedSessionIds: true,
  sessions: Array.from({ length: SESSION_COUNT }, (_, index) => ({
    ...TEMPLATE_SESSION,
    externalSessionId: `sess-${index}`,
  })),
};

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

function boundedUpsertBatch(readings: readonly number[]) {
  const readNowMs = scriptedClock(readings);
  return (
    context: {
      organizationId: string;
      userId: string;
      computeTargetId: string;
    },
    payload: DesktopAgentSessionsPayload
  ) => upsertSessionsBatch(context, payload, { readNowMs });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.withDb.mockImplementation((fn: (db: unknown) => unknown) =>
    fn({
      computeTarget: {
        findFirst: async () => ({ id: baseContext.targetId }),
      },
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

describe("desktop agent-sessions ingest — transport-neutral work bound", () => {
  it("bounds a socket-lane batch that no byte ceiling would have stopped", async () => {
    const ack = await handleDesktopAgentSessionsEvent(
      SOCKET_PAYLOAD,
      baseContext,
      {
        rateLimiter: new DesktopAgentSessionsRateLimiter(),
        upsertBatch: boundedUpsertBatch([0, 1, 2, FAR_PAST_BUDGET_MS]),
      }
    );

    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(3);
    expect(ack).toEqual({
      accepted: true,
      acceptedSessionIds: ["sess-0", "sess-1", "sess-2"],
    });
  });

  it("reports the socket-lane deferral to the operator", async () => {
    await handleDesktopAgentSessionsEvent(SOCKET_PAYLOAD, baseContext, {
      rateLimiter: new DesktopAgentSessionsRateLimiter(),
      upsertBatch: boundedUpsertBatch([0, 1, 2, FAR_PAST_BUDGET_MS]),
    });

    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.IngestRuntimeBudgetDeferred,
        count: SESSION_COUNT - 3,
        attemptedSessionCount: 3,
      })
    );
  });

  it("accepts the whole socket-lane batch when the budget holds", async () => {
    const ack = await handleDesktopAgentSessionsEvent(
      SOCKET_PAYLOAD,
      baseContext,
      {
        rateLimiter: new DesktopAgentSessionsRateLimiter(),
        upsertBatch: boundedUpsertBatch(
          Array.from({ length: SESSION_COUNT }, () => 0)
        ),
      }
    );

    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(SESSION_COUNT);
    expect(ack).toEqual({
      accepted: true,
      acceptedSessionIds: SOCKET_PAYLOAD.sessions.map(
        (session) => session.externalSessionId
      ),
    });
  });
});
