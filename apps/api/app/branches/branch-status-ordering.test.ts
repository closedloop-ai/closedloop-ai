import {
  BranchStatusOrderingName,
  DEFAULT_BRANCH_STATUS_ORDERING,
  ROOT_FIRST_BRANCH_STATUS_ORDERING,
} from "@repo/api/src/types/branch-status-order";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SERVER_FEATURE_FLAGS } from "@/lib/feature-flags/server-feature-flags";

const mocks = vi.hoisted(() => ({
  evaluate: vi.fn(),
}));

vi.mock("@/lib/feature-flags/server-feature-flag-evaluation", () => ({
  evaluateServerFeatureFlagForDistinctId: mocks.evaluate,
}));

import {
  resetHeldBranchStatusOrderings,
  resolveBranchStatusOrdering,
  resolveServedBranchStatusOrderingName,
} from "./branch-status-ordering";

const IDENTITY = { userId: "user-1", clerkUserId: "clerk-1" };

describe("resolveBranchStatusOrdering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetHeldBranchStatusOrderings();
  });

  it("evaluates the flag through the ISS-7778 registry entry", async () => {
    mocks.evaluate.mockResolvedValue(true);

    await resolveBranchStatusOrdering(IDENTITY);

    expect(mocks.evaluate).toHaveBeenCalledWith(
      SERVER_FEATURE_FLAGS.artifactStatusRootOrder,
      "clerk-1",
      undefined
    );
  });

  it("returns the root-first ordering only for an evaluated true", async () => {
    mocks.evaluate.mockResolvedValue(true);
    await expect(resolveBranchStatusOrdering(IDENTITY)).resolves.toBe(
      ROOT_FIRST_BRANCH_STATUS_ORDERING
    );

    mocks.evaluate.mockResolvedValue(false);
    await expect(resolveBranchStatusOrdering(IDENTITY)).resolves.toBe(
      DEFAULT_BRANCH_STATUS_ORDERING
    );
  });

  it("falls back to today's ordering when PostHog cannot answer", async () => {
    mocks.evaluate.mockResolvedValue(null);

    await expect(resolveBranchStatusOrdering(IDENTITY)).resolves.toBe(
      DEFAULT_BRANCH_STATUS_ORDERING
    );
  });

  it("serves the list on a THROWN evaluation instead of failing the read", async () => {
    mocks.evaluate.mockRejectedValue(new Error("posthog unreachable"));

    await expect(resolveBranchStatusOrdering(IDENTITY)).resolves.toBe(
      DEFAULT_BRANCH_STATUS_ORDERING
    );
  });
});

describe("resolveServedBranchStatusOrderingName", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetHeldBranchStatusOrderings();
  });

  it("states the ordering it evaluated", async () => {
    mocks.evaluate.mockResolvedValue(true);
    await expect(resolveServedBranchStatusOrderingName(IDENTITY)).resolves.toBe(
      BranchStatusOrderingName.RootFirst
    );

    mocks.evaluate.mockResolvedValue(false);
    await expect(resolveServedBranchStatusOrderingName(IDENTITY)).resolves.toBe(
      BranchStatusOrderingName.Vocabulary
    );
  });

  it("states NOTHING when the evaluation is unavailable", async () => {
    mocks.evaluate.mockResolvedValue(null);

    await expect(
      resolveServedBranchStatusOrderingName(IDENTITY)
    ).resolves.toBeUndefined();
  });

  it("states nothing on a thrown evaluation too", async () => {
    mocks.evaluate.mockRejectedValue(new Error("posthog unreachable"));

    await expect(
      resolveServedBranchStatusOrderingName(IDENTITY)
    ).resolves.toBeUndefined();
  });
});

describe("held ordering across a PostHog blip", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetHeldBranchStatusOrderings();
  });

  it("serves the last evaluated ordering when a later read is unavailable", async () => {
    mocks.evaluate.mockResolvedValue(true);
    await expect(resolveBranchStatusOrdering(IDENTITY)).resolves.toBe(
      ROOT_FIRST_BRANCH_STATUS_ORDERING
    );

    mocks.evaluate.mockResolvedValue(null);
    await expect(resolveBranchStatusOrdering(IDENTITY)).resolves.toBe(
      ROOT_FIRST_BRANCH_STATUS_ORDERING
    );
  });

  it("never turns the feature on through a blip", async () => {
    mocks.evaluate.mockResolvedValue(false);
    await resolveBranchStatusOrdering(IDENTITY);

    mocks.evaluate.mockResolvedValue(null);
    await expect(resolveBranchStatusOrdering(IDENTITY)).resolves.toBe(
      DEFAULT_BRANCH_STATUS_ORDERING
    );
  });

  it("does not serve one principal's answer to a different principal", async () => {
    mocks.evaluate.mockResolvedValue(true);
    await resolveBranchStatusOrdering(IDENTITY);

    mocks.evaluate.mockResolvedValue(null);
    await expect(
      resolveBranchStatusOrdering({ userId: "user-2", clerkUserId: "clerk-2" })
    ).resolves.toBe(DEFAULT_BRANCH_STATUS_ORDERING);
  });

  it("states the held ordering on the clock during a blip", async () => {
    mocks.evaluate.mockResolvedValue(true);
    await resolveServedBranchStatusOrderingName(IDENTITY);

    mocks.evaluate.mockResolvedValue(null);
    await expect(resolveServedBranchStatusOrderingName(IDENTITY)).resolves.toBe(
      BranchStatusOrderingName.RootFirst
    );
  });

  it("expires the held answer, returning to today's order", async () => {
    vi.useFakeTimers();
    try {
      mocks.evaluate.mockResolvedValue(true);
      await resolveBranchStatusOrdering(IDENTITY);

      vi.advanceTimersByTime(60_001);
      mocks.evaluate.mockResolvedValue(null);
      await expect(resolveBranchStatusOrdering(IDENTITY)).resolves.toBe(
        DEFAULT_BRANCH_STATUS_ORDERING
      );
      await expect(
        resolveServedBranchStatusOrderingName(IDENTITY)
      ).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets a successful read overwrite the held answer immediately", async () => {
    mocks.evaluate.mockResolvedValue(true);
    await resolveBranchStatusOrdering(IDENTITY);

    mocks.evaluate.mockResolvedValue(false);
    await expect(resolveBranchStatusOrdering(IDENTITY)).resolves.toBe(
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    mocks.evaluate.mockResolvedValue(null);
    await expect(resolveBranchStatusOrdering(IDENTITY)).resolves.toBe(
      DEFAULT_BRANCH_STATUS_ORDERING
    );
  });
});
