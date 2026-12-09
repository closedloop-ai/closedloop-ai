import { describe, expect, it, vi } from "vitest";
import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";

const persistSessionAllocationProjection = vi.hoisted(() => vi.fn());
vi.mock("./session-allocation-projection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./session-allocation-projection")>()),
  persistSessionAllocationProjection,
}));

vi.mock("./session-allocation-owned-usage", () => ({
  readIdentitySharingSiblingIds: vi.fn(() => Promise.resolve([])),
}));

vi.mock("./session-allocation-recompute-queue", () => ({
  enqueueSessionAllocationRecomputes: vi.fn(),
}));

vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  evaluateAttributionEvidenceForOrganization: vi.fn(),
  isAttributionEvidenceEnabledForOrganization: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: { warn: vi.fn(), info: vi.fn() },
}));

const { recomputeSessionsWithSiblings, SIBLING_EXPANSION_MAX_TARGETS } =
  await import("./invalidate-session-allocations");

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const WIDTH = DB_FANOUT_MAX_CONCURRENCY + SIBLING_EXPANSION_MAX_TARGETS;

describe("recomputeSessionsWithSiblings fan-out (ISS-14102 AC-3)", () => {
  it("never has more projections in flight than the fan-out limiter admits", async () => {
    const state = { inFlight: 0, peak: 0 };
    persistSessionAllocationProjection.mockImplementation(async () => {
      state.inFlight += 1;
      state.peak = Math.max(state.peak, state.inFlight);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      state.inFlight -= 1;
      return { stored: true, shareRows: 0, recipientCount: 0 };
    });
    const sessionIds = Array.from(
      { length: WIDTH },
      (_, index) =>
        `cccccccc-cccc-7ccc-8ccc-${index.toString().padStart(12, "0")}`
    );

    await recomputeSessionsWithSiblings({
      organizationId: ORGANIZATION,
      sessionIds: new Set(sessionIds),
      implementationPendingSessionIds: new Set(),
    });

    expect(
      persistSessionAllocationProjection.mock.calls.map(
        ([input]) => input.agentSessionId
      )
    ).toEqual(sessionIds);
    expect(state.peak).toBeLessThanOrEqual(DB_FANOUT_MAX_CONCURRENCY);
    expect(state.peak).toBeGreaterThan(1);
  });
});
