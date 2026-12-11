import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockDrain, mockEmitMetric, mockGate, mockRunBackfill } = vi.hoisted(
  () => ({
    mockDrain: vi.fn(),
    mockEmitMetric: vi.fn(),
    mockGate: vi.fn(),
    mockRunBackfill: vi.fn(),
  })
);

vi.mock(
  "../../app/agent-sessions/service/attribution/session-allocation-recompute-drain",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../app/agent-sessions/service/attribution/session-allocation-recompute-drain")
    >()),
    drainDueSessionAllocationRecomputes: mockDrain,
  })
);
vi.mock(
  "../../app/agent-sessions/service/attribution/allocation-backfill",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../app/agent-sessions/service/attribution/allocation-backfill")
    >()),
    runAllocationBackfill: mockRunBackfill,
  })
);
vi.mock("../attribution-script-gate", () => ({
  assertAttributionEvidenceOnForOrganizations: mockGate,
}));
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mockEmitMetric,
}));

const {
  ALLOCATION_SESSIONS_FIRST_METRIC,
  ALLOCATION_SESSIONS_REFRESHED_METRIC,
  ALLOCATION_SESSIONS_SKIPPED_METRIC,
  AllocationRunSource,
} = await import(
  "../../app/agent-sessions/service/attribution/session-allocation-recompute-drain"
);
const { AllocationProjectionSkip, emptyProjectionTally } = await import(
  "../../app/agent-sessions/service/attribution/session-allocation-projection"
);
const { main } = await import("../allocation-backfill");

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
let argv: string[];
let write: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  argv = process.argv;
  process.argv = ["node", "allocation-backfill.ts", "--org", ORGANIZATION];
  write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  mockGate.mockResolvedValue(undefined);
  mockRunBackfill.mockResolvedValue({
    status: "completed",
    organizations: {},
  });
  mockDrain.mockResolvedValue({
    projected: {
      ...emptyProjectionTally(),
      firstAllocation: 9,
      refreshed: 4,
      skipped: {
        ...emptyProjectionTally().skipped,
        [AllocationProjectionSkip.NotReconciled]: 2,
      },
    },
  });
});

afterEach(() => {
  process.argv = argv;
  write.mockRestore();
});

function metricsNamed(name: string) {
  return mockEmitMetric.mock.calls
    .map(([metric]) => metric)
    .filter((metric) => metric?.metric === name);
}

describe("allocation-backfill", () => {
  it("emits the projection metrics under the backfill script's own source", async () => {
    await main();

    expect(metricsNamed(ALLOCATION_SESSIONS_FIRST_METRIC)).toEqual([
      expect.objectContaining({
        organizationId: ORGANIZATION,
        source: AllocationRunSource.BackfillScript,
        value: 9,
      }),
    ]);
    expect(metricsNamed(ALLOCATION_SESSIONS_REFRESHED_METRIC)).toEqual([
      expect.objectContaining({
        organizationId: ORGANIZATION,
        source: AllocationRunSource.BackfillScript,
        value: 4,
      }),
    ]);
    expect(
      metricsNamed(ALLOCATION_SESSIONS_SKIPPED_METRIC).filter(
        (metric) => metric.value > 0
      )
    ).toEqual([
      expect.objectContaining({
        organizationId: ORGANIZATION,
        reason: AllocationProjectionSkip.NotReconciled,
        source: AllocationRunSource.BackfillScript,
        value: 2,
      }),
    ]);
  });

  it("names the organization each emission belongs to, not just the run", async () => {
    const other = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";
    process.argv = [
      "node",
      "allocation-backfill.ts",
      "--org",
      ORGANIZATION,
      "--org",
      other,
    ];

    await main();

    expect(
      metricsNamed(ALLOCATION_SESSIONS_FIRST_METRIC).map(
        (metric) => metric.organizationId
      )
    ).toEqual([ORGANIZATION, other]);
  });
});
