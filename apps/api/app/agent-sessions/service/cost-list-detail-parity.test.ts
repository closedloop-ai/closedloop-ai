import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSessionDetailRecord,
  buildSessionListRecord,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import {
  queryRawWithTokenEventBuckets,
  tokenEventBucketRows,
} from "@/__tests__/support/agent-sessions/token-event-buckets.test-fixtures";
import { agentSessionsService } from "../service";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("./session-list-compiled-read", async () => {
  const { compiledSessionListReadModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return compiledSessionListReadModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const EVENT_AT = new Date("2026-01-01T00:10:00.000Z");
const SESSION_ID = "session-1";

const TOKENS_PER_EVENT_INPUT = 10;
const TOKENS_PER_EVENT_OUTPUT = 5;
const TOKENS_PER_EVENT = TOKENS_PER_EVENT_INPUT + TOKENS_PER_EVENT_OUTPUT;

/**
 * Drive both the list and detail read paths for a single session that has the
 * given stored rollup and per-event token-cost stream, and return the `cost`
 * string each surface displays.
 *
 * ISS-7176: BOTH surfaces resolve `.cost` from `estimatedCost` on their own
 * record now, with no per-event aggregation on either side; the detail's
 * token stream (read as bucket rows) feeds only its per-turn and per-phase
 * breakdowns. Every other `$queryRaw` answers empty: the merged-row read
 * finding no copies (ISS-12817).
 */
async function readListAndDetailCost(input: {
  storedRollup: number;
  tokenEventCosts: number[];
}): Promise<{ listCost: string; detailCost: string }> {
  const tokenEvents = input.tokenEventCosts.map((estimatedCost) => ({
    eventCreatedAt: EVENT_AT,
    estimatedCost,
    inputTokens: TOKENS_PER_EVENT_INPUT,
    outputTokens: TOKENS_PER_EVENT_OUTPUT,
  }));
  const rollupTokenTotal = input.tokenEventCosts.length * TOKENS_PER_EVENT;

  installDb({
    sessionDetail: {
      findMany: vi.fn().mockResolvedValue([
        buildSessionListRecord({
          artifactId: SESSION_ID,
          estimatedCost: input.storedRollup,
          inputTokens: rollupTokenTotal,
          outputTokens: 0,
        }),
      ]),
      count: vi.fn().mockResolvedValue(1),
    },
  });
  const list = await agentSessionsService.findSessions({
    organizationId: "org-1",
    filters: {},
  });
  const listCost = list.items[0]?.cost ?? "";

  installDb({
    sessionDetail: {
      findFirst: vi.fn().mockResolvedValue(
        buildSessionDetailRecord({
          artifactId: SESSION_ID,
          estimatedCost: input.storedRollup,
          inputTokens: rollupTokenTotal,
          outputTokens: 0,
        })
      ),
    },
    sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: queryRawWithTokenEventBuckets(
      tokenEventBucketRows(SESSION_ID, tokenEvents)
    ),
  });
  const detail = await agentSessionsService.findSessionDetail({
    id: SESSION_ID,
    organizationId: "org-1",
  });
  const detailCost = detail?.cost ?? "";

  return { listCost, detailCost };
}

describe("session cost list/detail parity (FEA-4276, re-decided by ISS-7176)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows the same cost on list and detail for a normal record", async () => {
    const { listCost, detailCost } = await readListAndDetailCost({
      storedRollup: 0.5,
      tokenEventCosts: [0.15, 0.35],
    });

    expect(listCost).toBe("$0.50");
    expect(detailCost).toBe("$0.50");
    expect(listCost).toBe(detailCost);
  });

  it("shows the ROLLUP on both surfaces when the per-event stream disagrees 41x", async () => {
    const { listCost, detailCost } = await readListAndDetailCost({
      storedRollup: 1378.39,
      tokenEventCosts: [5, 10, 7, 11.24],
    });

    expect(listCost).toBe("$1,378.39");
    expect(detailCost).toBe("$1,378.39");
    expect(listCost).toBe(detailCost);
  });

  it("falls back to the stored rollup on BOTH surfaces when there are no token events", async () => {
    const { listCost, detailCost } = await readListAndDetailCost({
      storedRollup: 1.25,
      tokenEventCosts: [],
    });

    expect(listCost).toBe("$1.25");
    expect(detailCost).toBe("$1.25");
    expect(listCost).toBe(detailCost);
  });

  it("keeps the rollup for legacy literal-zero events after the no-backfill migration", async () => {
    const { listCost, detailCost } = await readListAndDetailCost({
      storedRollup: 12.5,
      tokenEventCosts: [0, 0],
    });

    expect(listCost).toBe("$12.50");
    expect(detailCost).toBe("$12.50");
  });
});
