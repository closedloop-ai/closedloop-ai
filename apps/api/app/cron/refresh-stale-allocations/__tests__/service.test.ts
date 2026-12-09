import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyProjectionTally } from "@/app/agent-sessions/service/attribution/session-allocation-projection";

const {
  mockDrain,
  mockEmitMetric,
  mockFindMany,
  mockIsEnabled,
  mockQueueCensus,
  mockRunBackfill,
} = vi.hoisted(() => ({
  mockDrain: vi.fn(),
  mockEmitMetric: vi.fn(),
  mockFindMany: vi.fn(),
  mockIsEnabled: vi.fn(),
  mockQueueCensus: vi.fn(),
  mockRunBackfill: vi.fn(),
}));

vi.mock(
  "@/app/agent-sessions/service/attribution/allocation-backfill",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/app/agent-sessions/service/attribution/allocation-backfill")
    >()),
    runAllocationBackfill: mockRunBackfill,
  })
);
vi.mock(
  "@/app/agent-sessions/service/attribution/session-allocation-recompute-drain",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/app/agent-sessions/service/attribution/session-allocation-recompute-drain")
    >()),
    drainDueSessionAllocationRecomputes: mockDrain,
  })
);
vi.mock(
  "@/app/agent-sessions/service/attribution/session-allocation-recompute-queue",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/app/agent-sessions/service/attribution/session-allocation-recompute-queue")
    >()),
    readSessionAllocationQueueCensus: mockQueueCensus,
  })
);
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mockEmitMetric,
}));
vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceEnabledForOrganization: mockIsEnabled,
}));

import { AttributionBackfillStatus } from "@/app/agent-sessions/service/attribution/attribution-backfill";
import {
  ALLOCATION_SESSIONS_FIRST_METRIC,
  ALLOCATION_SESSIONS_REFRESHED_METRIC,
  AllocationRunSource,
  SessionAllocationDrainStop,
} from "@/app/agent-sessions/service/attribution/session-allocation-recompute-drain";
import { maxDuration } from "../route";
import {
  ALLOCATION_BACKLOG_DEPTH_FLEET_METRIC,
  ALLOCATION_BACKLOG_DEPTH_METRIC,
  ALLOCATION_PARKED_SESSIONS_FLEET_METRIC,
  ALLOCATION_PARKED_SESSIONS_METRIC,
  REFRESH_STALE_ALLOCATIONS_BUDGET_MS,
  REFRESH_STALE_ALLOCATIONS_PER_SESSION_BUDGET_MS,
  REFRESH_STALE_ALLOCATIONS_POST_STATEMENT_MS,
  refreshStaleAllocations,
} from "../service";

const ON_ORGANIZATION = "org-flag-on";
const OTHER_ON_ORGANIZATION = "org-flag-on-too";
const OFF_ORGANIZATION = "org-flag-off";
const OTHER_OFF_ORGANIZATION = "org-flag-off-too";
const BACKLOG_ONLY_ORGANIZATION = "org-backlog-only";
const MAX_SESSIONS = 7;
const DRAINED = {
  abandoned: 0,
  failedOrganizations: 0,
  gated: 0,
  parked: 0,
  recomputed: 2,
  requeued: 0,
  rescheduled: 0,
  released: 0,
  staleClaim: 0,
  projected: emptyProjectionTally(),
  stoppedBy: SessionAllocationDrainStop.QueueEmpty,
  queueDepthAtStart: 0,
  queueDepthAtEnd: 0,
};
const MS_PER_SECOND = 1000;

function countsWith(overrides: Partial<{ enqueued: number }>) {
  return {
    sessions: 0,
    materialized: 0,
    enqueued: 0,
    selectedByReason: {},
    ...overrides,
  };
}

function namedOrganizationIds(): string[] {
  const [options] = mockRunBackfill.mock.calls[0] ?? [];
  return [...(options?.organizationIds ?? [])];
}

const globalForPrisma = globalThis as unknown as {
  prisma: unknown;
  pool: unknown;
  signer: unknown;
};

let previousPrisma: unknown;

beforeEach(() => {
  vi.clearAllMocks();
  previousPrisma = globalForPrisma.prisma;
  const client = {
    organization: { findMany: mockFindMany },
  };
  globalForPrisma.prisma = {
    ...client,
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(client),
  };
  mockFindMany.mockResolvedValue([{ id: ON_ORGANIZATION }]);
  mockIsEnabled.mockResolvedValue(true);
  mockDrain.mockResolvedValue(DRAINED);
  mockQueueCensus.mockResolvedValue({
    claimable: 0,
    claimableOrganizationCount: 0,
    organizations: [],
    parked: 0,
    parkedOrganizationCount: 0,
  });
  mockRunBackfill.mockResolvedValue({
    enqueuedEverythingSelected: true,
    organizations: {},
    status: AttributionBackfillStatus.Completed,
  });
});

afterEach(() => {
  globalForPrisma.prisma = previousPrisma;
});

describe("refreshStaleAllocations", () => {
  it("refreshes through the ISS-13132 runner rather than a second runner", async () => {
    await refreshStaleAllocations(MAX_SESSIONS);

    expect(mockRunBackfill).toHaveBeenCalledTimes(1);
    expect(namedOrganizationIds()).toEqual([ON_ORGANIZATION]);
  });

  it("carries the route's cap to the runner, so the run is bounded", async () => {
    await refreshStaleAllocations(MAX_SESSIONS);

    const [options] = mockRunBackfill.mock.calls[0] ?? [];
    expect(options?.maxSessions).toBe(MAX_SESSIONS);
  });

  it("names only the organizations the flag admitted", async () => {
    mockFindMany.mockResolvedValue([
      { id: ON_ORGANIZATION },
      { id: OFF_ORGANIZATION },
      { id: OTHER_ON_ORGANIZATION },
    ]);
    mockIsEnabled.mockImplementation((organizationId: string) =>
      Promise.resolve(organizationId !== OFF_ORGANIZATION)
    );

    const summary = await refreshStaleAllocations(MAX_SESSIONS);

    expect(namedOrganizationIds()).toEqual([
      ON_ORGANIZATION,
      OTHER_ON_ORGANIZATION,
    ]);
    expect(summary).toMatchObject({
      organizations: 3,
      refreshedOrganizations: 2,
      gatedOrganizations: 1,
    });
  });

  /**
   * ISS-14393 AC-1: the runner is given the admitted SET, for one fleet-wide
   * selection. There is no order to assert any more — the least-recently-swept
   * rotation and the per-organization cursor it resumed from are gone, and
   * ISS-14880 drops `allocation_refresh_cursors` itself — but which
   * organizations the lane may touch is still this service's to decide, and
   * PRD-800's gate still binds it.
   */
  it("names every admitted organization, and only those", async () => {
    mockFindMany.mockResolvedValue([
      { id: ON_ORGANIZATION },
      { id: OTHER_ON_ORGANIZATION },
      { id: OTHER_OFF_ORGANIZATION },
    ]);
    mockIsEnabled.mockImplementation(
      (organizationId: string) => organizationId !== OTHER_OFF_ORGANIZATION
    );

    await refreshStaleAllocations(MAX_SESSIONS);

    expect([...namedOrganizationIds()].sort()).toEqual(
      [ON_ORGANIZATION, OTHER_ON_ORGANIZATION].sort()
    );
  });

  it("reports a run that could not enqueue everything it selected", async () => {
    mockRunBackfill.mockResolvedValue({
      enqueuedEverythingSelected: false,
      organizations: {},
      status: AttributionBackfillStatus.Running,
    });

    const summary = await refreshStaleAllocations(MAX_SESSIONS);

    expect(summary.continuationPending).toBe(true);
  });

  it("deadlines the run on its own budget, inside the route's limit", async () => {
    const start = 1000;

    let clock = start;

    await refreshStaleAllocations(MAX_SESSIONS, { now: () => clock });
    const [options] = mockRunBackfill.mock.calls[0] ?? [];

    const deadline =
      start +
      REFRESH_STALE_ALLOCATIONS_BUDGET_MS -
      REFRESH_STALE_ALLOCATIONS_POST_STATEMENT_MS;

    expect(options?.isPastDeadline?.()).toBe(false);
    clock = deadline - 1;
    expect(options?.isPastDeadline?.()).toBe(false);
    clock = deadline;
    expect(options?.isPastDeadline?.()).toBe(true);
  });

  it("measures the budget from the entry time the caller passes", async () => {
    const startedAt = 1000;
    const clock = startedAt + REFRESH_STALE_ALLOCATIONS_BUDGET_MS;

    await refreshStaleAllocations(MAX_SESSIONS, {
      now: () => clock,
      startedAt,
    });
    const [options] = mockRunBackfill.mock.calls[0] ?? [];

    expect(options?.isPastDeadline?.()).toBe(true);
  });

  it("leaves headroom under the route's maxDuration", () => {
    expect(REFRESH_STALE_ALLOCATIONS_BUDGET_MS).toBeLessThan(
      maxDuration * MS_PER_SECOND
    );
  });

  it("asks the flag for every active organization, once each", async () => {
    mockFindMany.mockResolvedValue([
      { id: ON_ORGANIZATION },
      { id: OFF_ORGANIZATION },
    ]);

    await refreshStaleAllocations(MAX_SESSIONS);

    expect(mockIsEnabled.mock.calls.map(([id]) => id).sort()).toEqual([
      OFF_ORGANIZATION,
      ON_ORGANIZATION,
    ]);
  });

  it("names a wholly gated fleet to nobody, and still reports a run", async () => {
    mockFindMany.mockResolvedValue([
      { id: ON_ORGANIZATION },
      { id: OFF_ORGANIZATION },
    ]);
    mockIsEnabled.mockResolvedValue(false);

    const summary = await refreshStaleAllocations(MAX_SESSIONS);

    expect(namedOrganizationIds()).toEqual([]);
    expect(summary).toMatchObject({
      organizations: 2,
      refreshedOrganizations: 0,
      gatedOrganizations: 2,

      enqueued: 0,
    });
  });

  it("treats an unavailable flag answer as off, narrowing the run", async () => {
    mockIsEnabled.mockResolvedValue(false);

    await refreshStaleAllocations(MAX_SESSIONS);

    expect(namedOrganizationIds()).toEqual([]);
  });

  it("totals what the walk enqueued and takes the work numbers from the drain", async () => {
    mockFindMany.mockResolvedValue([
      { id: ON_ORGANIZATION },
      { id: OTHER_ON_ORGANIZATION },
    ]);
    const drained = {
      ...DRAINED,
      abandoned: 2,
      failedOrganizations: 1,
      gated: 1,
      recomputed: 7,
    };
    mockDrain.mockResolvedValue(drained);
    mockRunBackfill.mockResolvedValue({
      enqueuedEverythingSelected: true,
      organizations: {
        [ON_ORGANIZATION]: countsWith({ enqueued: 5 }),
        [OTHER_ON_ORGANIZATION]: countsWith({ enqueued: 3 }),
      },
      status: AttributionBackfillStatus.Running,
    });

    const summary = await refreshStaleAllocations(MAX_SESSIONS);

    expect(summary).toEqual({
      continuationPending: false,
      parkedOrganizations: 0,
      parkedSessions: 0,

      enqueued: 8,
      organizations: 2,
      refreshedOrganizations: 2,
      gatedOrganizations: 0,

      failedOrganizations: 1,
      status: AttributionBackfillStatus.Running,
      recomputeQueue: drained,
    });
  });

  it("tells the runner to skip coverage reads on an unsettled run", async () => {
    await refreshStaleAllocations(MAX_SESSIONS);

    expect(mockRunBackfill).toHaveBeenCalledWith(
      expect.objectContaining({ skipCoverageWhenUnsettled: true })
    );
  });

  it("reports a run that found nothing, so silence means the cron never fired", async () => {
    const summary = await refreshStaleAllocations(MAX_SESSIONS);

    expect(summary).toEqual({
      continuationPending: false,
      parkedOrganizations: 0,
      parkedSessions: 0,
      enqueued: 0,
      organizations: 1,
      refreshedOrganizations: 1,
      gatedOrganizations: 0,
      failedOrganizations: 0,

      status: AttributionBackfillStatus.Completed,
      recomputeQueue: DRAINED,
    });
  });
});

describe("refreshStaleAllocations draining the ISS-13664 recompute queue", () => {
  it("fills the queue before draining it, on the whole run's budget", async () => {
    const startedAt = 1_000_000;
    const order: string[] = [];
    mockDrain.mockImplementation(() => {
      order.push("drain");
      return Promise.resolve(DRAINED);
    });
    mockRunBackfill.mockImplementation(() => {
      order.push("walk");
      return Promise.resolve({
        status: AttributionBackfillStatus.Completed,
        organizations: {},
      });
    });

    await refreshStaleAllocations(MAX_SESSIONS, { startedAt });

    expect(order).toEqual(["walk", "drain"]);
    const [options] = mockDrain.mock.calls[0] ?? [];

    expect(options?.deadline).toBe(
      startedAt +
        REFRESH_STALE_ALLOCATIONS_BUDGET_MS -
        REFRESH_STALE_ALLOCATIONS_POST_STATEMENT_MS
    );

    expect(REFRESH_STALE_ALLOCATIONS_PER_SESSION_BUDGET_MS).toBeLessThan(
      REFRESH_STALE_ALLOCATIONS_BUDGET_MS -
        REFRESH_STALE_ALLOCATIONS_POST_STATEMENT_MS
    );
  });

  it("reports the walk when the drain throws, with no queue summary", async () => {
    mockDrain.mockRejectedValue(new Error("claim failed"));

    const summary = await refreshStaleAllocations(MAX_SESSIONS);

    expect(mockRunBackfill).toHaveBeenCalledTimes(1);
    expect(summary.recomputeQueue).toBeNull();
  });
});

/**
 * ISS-14096 AC-1: the parked population is published by THIS cron, which fires
 * six times an hour whatever the fleet is doing, rather than by the retry route
 * that already counts it — that route fires once an hour, and its census is a
 * fleet scalar that cannot carry the per-organization breakdown.
 */
describe("the parked population metric", () => {
  const CENSUS = {
    claimable: 90,
    claimableOrganizationCount: 4,
    organizations: [
      { organizationId: ON_ORGANIZATION, claimable: 61, parked: 12 },
      { organizationId: OTHER_ON_ORGANIZATION, claimable: 8, parked: 4 },
      { organizationId: BACKLOG_ONLY_ORGANIZATION, claimable: 20, parked: 0 },
    ],
    parked: 17,
    parkedOrganizationCount: 3,
  };

  function metricsNamed(name: string) {
    return mockEmitMetric.mock.calls
      .map(([metric]) => metric)
      .filter((metric) => metric?.metric === name);
  }

  it("emits one series per organization and the exact fleet total", async () => {
    mockQueueCensus.mockResolvedValue(CENSUS);

    const summary = await refreshStaleAllocations(MAX_SESSIONS);

    expect(metricsNamed(ALLOCATION_PARKED_SESSIONS_METRIC)).toEqual([
      expect.objectContaining({
        organizationId: ON_ORGANIZATION,
        value: 12,
      }),
      expect.objectContaining({
        organizationId: OTHER_ON_ORGANIZATION,
        value: 4,
      }),
    ]);

    expect(metricsNamed(ALLOCATION_PARKED_SESSIONS_FLEET_METRIC)).toEqual([
      expect.objectContaining({
        value: 17,
        organizations: 3,
        reportedOrganizations: 2,
      }),
    ]);
    expect(summary.parkedSessions).toBe(17);
    expect(summary.parkedOrganizations).toBe(3);
  });

  it("emits backlog depth per organization, and the fleet total that survives truncation", async () => {
    mockQueueCensus.mockResolvedValue(CENSUS);

    await refreshStaleAllocations(MAX_SESSIONS);

    expect(metricsNamed(ALLOCATION_BACKLOG_DEPTH_METRIC)).toEqual([
      expect.objectContaining({ organizationId: ON_ORGANIZATION, value: 61 }),
      expect.objectContaining({
        organizationId: OTHER_ON_ORGANIZATION,
        value: 8,
      }),
      expect.objectContaining({
        organizationId: BACKLOG_ONLY_ORGANIZATION,
        value: 20,
      }),
    ]);

    expect(metricsNamed(ALLOCATION_BACKLOG_DEPTH_FLEET_METRIC)).toEqual([
      expect.objectContaining({
        value: 90,
        organizations: 4,
        reportedOrganizations: 3,
      }),
    ]);
  });

  it("publishes retired and refreshed separately, under this cron's source", async () => {
    mockDrain.mockResolvedValue({
      ...DRAINED,
      projected: {
        ...DRAINED.projected,
        firstAllocation: 7,
        refreshed: 193,
      },
    });

    await refreshStaleAllocations(MAX_SESSIONS);

    expect(metricsNamed(ALLOCATION_SESSIONS_FIRST_METRIC)).toEqual([
      expect.objectContaining({
        source: AllocationRunSource.RefreshCron,
        value: 7,
      }),
    ]);
    expect(metricsNamed(ALLOCATION_SESSIONS_REFRESHED_METRIC)).toEqual([
      expect.objectContaining({
        source: AllocationRunSource.RefreshCron,
        value: 193,
      }),
    ]);
  });

  it("publishes nothing about projections when the drain never reported", async () => {
    mockDrain.mockRejectedValue(new Error("drain threw"));

    await refreshStaleAllocations(MAX_SESSIONS);

    expect(metricsNamed(ALLOCATION_SESSIONS_FIRST_METRIC)).toEqual([]);
  });

  it("reads both populations in one census rather than once per population", async () => {
    mockQueueCensus.mockResolvedValue(CENSUS);

    await refreshStaleAllocations(MAX_SESSIONS);

    expect(mockQueueCensus).toHaveBeenCalledTimes(1);
  });

  it("reports the population as unread, rather than as zero, when the read fails", async () => {
    mockQueueCensus.mockRejectedValue(new Error("pool timeout"));

    const summary = await refreshStaleAllocations(MAX_SESSIONS);

    expect(summary.parkedSessions).toBeNull();
    expect(summary.parkedOrganizations).toBeNull();
    expect(summary.status).toBe(AttributionBackfillStatus.Completed);
    expect(metricsNamed(ALLOCATION_PARKED_SESSIONS_METRIC)).toEqual([]);
    expect(metricsNamed(ALLOCATION_BACKLOG_DEPTH_METRIC)).toEqual([]);
  });
});
