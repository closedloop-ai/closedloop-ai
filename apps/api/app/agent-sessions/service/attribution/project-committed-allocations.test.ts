import { beforeEach, describe, expect, it, vi } from "vitest";

const persistSessionAllocationProjection = vi.hoisted(() => vi.fn());
vi.mock("./session-allocation-projection", () => ({
  persistSessionAllocationProjection,
}));
const isAttributionEvidenceEnabledForOrganization = vi.hoisted(() => vi.fn());
vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceEnabledForOrganization,
}));
const readIdentitySharingSiblingIds = vi.hoisted(() => vi.fn());
vi.mock("./session-allocation-owned-usage", () => ({
  readIdentitySharingSiblingIds,
}));

import {
  type AllocationInvalidationWork,
  takeRecordedAllocationInvalidations,
  withSessionAllocationInvalidation,
} from "./allocation-invalidation-sink";
import { projectCommittedAllocations } from "./project-committed-allocations";

const ORGANIZATION = "org-1";

beforeEach(() => {
  vi.clearAllMocks();
  isAttributionEvidenceEnabledForOrganization.mockResolvedValue(true);
  readIdentitySharingSiblingIds.mockResolvedValue([]);
  persistSessionAllocationProjection.mockResolvedValue({
    stored: true,
    shareRows: 0,
    recipientCount: 0,
  });
});

async function recordedBy(
  sessionIds: readonly string[],
  implementationPendingSessionIds: readonly string[]
): Promise<AllocationInvalidationWork> {
  let work: AllocationInvalidationWork = new Map();
  await withSessionAllocationInvalidation(async () => {
    await projectCommittedAllocations(
      ORGANIZATION,
      sessionIds,
      implementationPendingSessionIds
    );
    work = takeRecordedAllocationInvalidations();
    return Promise.resolve();
  });
  return work;
}

describe("projectCommittedAllocations", () => {
  it("records every committed session once, however many slices named it", async () => {
    const work = await recordedBy(["s1", "s2", "s1"], []);

    expect([...(work.get(ORGANIZATION)?.sessionIds ?? [])].sort()).toEqual([
      "s1",
      "s2",
    ]);
  });

  it("carries the sessions whose implementation evidence is still to derive", async () => {
    const work = await recordedBy(["s1", "s2"], ["s2"]);

    expect([
      ...(work.get(ORGANIZATION)?.implementationPendingSessionIds ?? []),
    ]).toEqual(["s2"]);
  });

  it("records nothing for a batch that committed no session", async () => {
    const work = await recordedBy([], []);

    expect(work.size).toBe(0);
  });

  it("projects nothing, whatever it was given (ISS-13517)", async () => {
    await recordedBy(["s1", "s2"], ["s2"]);

    expect(persistSessionAllocationProjection).not.toHaveBeenCalled();
  });

  it("reads no sibling, so a sync cannot pay the fan-out that took the database down", async () => {
    await recordedBy(["s1", "s2"], []);

    expect(readIdentitySharingSiblingIds).not.toHaveBeenCalled();
  });

  it("consults no feature flag, because it decides nothing the flag gates", async () => {
    await recordedBy(["s1", "s2"], []);

    expect(isAttributionEvidenceEnabledForOrganization).not.toHaveBeenCalled();
  });
});
