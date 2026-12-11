import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  loadDetailUsageGroups: vi.fn(),
  resolveComponentIdentity: vi.fn(),
  resolveDetailIdentityScope: vi.fn(),
  loadSessionLocCost: vi.fn(),
  computeCohortPerformance: vi.fn(),
}));

vi.mock("@repo/database", async () => ({
  ...(await vi.importActual("@repo/database")),
  withDb: mocks.withDb,
}));
vi.mock("../service/detail-usage-identity", () => ({
  aggregateDetailUsage: (groups: { agentSessionId: string }[]) => ({
    totalInvocations: 0,
    sessionIdSet: new Set(groups.map((g) => g.agentSessionId)),
  }),
  loadDetailUsageGroups: mocks.loadDetailUsageGroups,
}));
vi.mock("../service/version-usage-identity", () => ({
  resolveComponentIdentity: mocks.resolveComponentIdentity,
}));
vi.mock("../content-hash-identity", () => ({
  resolveDetailIdentityScope: mocks.resolveDetailIdentityScope,
}));
vi.mock("../loc-per-dollar", () => ({
  loadSessionLocCost: mocks.loadSessionLocCost,
  locPerDollarForKind: () => null,
}));
vi.mock("../cohort-performance", () => ({
  computeCohortPerformance: mocks.computeCohortPerformance,
}));

import {
  type CohortDeliveryMetrics,
  EMPTY_COHORT_DELIVERY_METRICS,
} from "@repo/api/src/types/analytics";
import { loadVersionUsageForOrg } from "../service/detail-version-usage";

const ORG = "org-iss-10467-bounded";
const KIND = "skill";
const REV = "a".repeat(64);
const SLUG = `${KIND}::${REV}`;
const SAMPLE_SESSIONS = ["pop-0", "pop-1"];
const POPULATION_SESSIONS = 900;
const POPULATION_INVOCATIONS = 12_400;

function boundedLane() {
  return {
    usageGroups: [],
    orphanUsages: SAMPLE_SESSIONS.map((agentSessionId) => ({
      agentSessionId,
      invocationCount: 1,
      componentVersionHash: REV,
      definitionVersionId: null,
    })),
    orphanTotals: {
      invocations: POPULATION_INVOCATIONS,
      sessionIds: new Set(
        Array.from({ length: POPULATION_SESSIONS }, (_, i) => `pop-${i}`)
      ),
    },
    orphanTruncated: true,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.withDb.mockImplementation((cb: (db: unknown) => unknown) => cb({}));
  mocks.resolveDetailIdentityScope.mockResolvedValue({
    key: KIND,
    keys: [KIND],
    inventoryWhere: {},
  });
  mocks.resolveComponentIdentity.mockResolvedValue({
    liveInventoryWhere: {},
    usageIdentity: { kind: KIND, key: KIND, keys: [KIND], inventoryRows: [] },
    knownContentHashes: new Set([REV]),
    definitionHashByContentHash: new Map<string, string>(),
    usageScopeHashByContentHash: new Map<string, string>(),
  });
  mocks.loadDetailUsageGroups.mockResolvedValue(boundedLane());
  mocks.loadSessionLocCost.mockResolvedValue(new Map());
  mocks.computeCohortPerformance.mockResolvedValue(
    EMPTY_COHORT_DELIVERY_METRICS satisfies CohortDeliveryMetrics
  );
});

describe("version-usage over a BOUNDED orphan lane (ISS-10467)", () => {
  it("publishes the POPULATION session count, not the bounded sample's", async () => {
    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV]);

    const entry = result?.entries[0];
    expect(entry?.invocations).toBe(POPULATION_INVOCATIONS);
    expect(entry?.sessions).toBe(POPULATION_SESSIONS);
    expect(entry?.sessions).not.toBe(SAMPLE_SESSIONS.length);
  });

  it("still fans the LOC/cost and cohort reads out over the SAMPLE only", async () => {
    await loadVersionUsageForOrg(ORG, SLUG, [REV]);

    expect(mocks.loadSessionLocCost).toHaveBeenCalledWith(
      expect.anything(),
      ORG,
      SAMPLE_SESSIONS
    );
    const cohortIds = mocks.computeCohortPerformance.mock.calls[0]?.[2];
    expect(cohortIds).toEqual(SAMPLE_SESSIONS);
  });

  it("does NOT mark the counts as floors when the population aggregate answered", async () => {
    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV]);

    expect(result?.entries[0]?.truncated).toBe(false);
  });

  it("DOES mark them as floors when the aggregate could not stand in", async () => {
    mocks.loadDetailUsageGroups.mockResolvedValue({
      ...boundedLane(),
      orphanTotals: null,
    });

    const result = await loadVersionUsageForOrg(ORG, SLUG, [REV]);

    const entry = result?.entries[0];
    expect(entry?.truncated).toBe(true);
    expect(entry?.sessions).toBe(SAMPLE_SESSIONS.length);
  });
});
