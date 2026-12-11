import { analytics } from "@repo/analytics/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MEMOIZED_GATE_SAMPLE_FLAG } from "@/__tests__/support/lib/memoized-feature-flag-gate.test-fixtures";
import {
  createMemoizedFeatureFlagGate,
  type MemoizedFeatureFlagGate,
} from "@/lib/memoized-feature-flag-gate";

vi.mock("@repo/analytics/server", () => ({
  analytics: { isFeatureEnabled: undefined },
}));

const FLAG = MEMOIZED_GATE_SAMPLE_FLAG;
const UNAVAILABLE_LOG_KEY = "memoized_gate_decision_test_flag_unavailable";
const TTL_MS = 60_000;
const UNAVAILABLE_BACKOFF_MS = 5000;
const MAX_ENTRIES = 50;
const CLERK_USER_ID = "user_clerk_1";
const T0 = 1_000_000;
const AFTER_TTL = T0 + TTL_MS + 1;

describe("createMemoizedFeatureFlagGate decisions (ISS-4556)", () => {
  let gate: MemoizedFeatureFlagGate;

  beforeEach(() => {
    vi.clearAllMocks();
    Reflect.deleteProperty(analytics, "isFeatureEnabled");
    gate = createMemoizedFeatureFlagGate({
      flag: FLAG,
      unavailableLogKey: UNAVAILABLE_LOG_KEY,
      ttlMs: TTL_MS,
      unavailableBackoffMs: UNAVAILABLE_BACKOFF_MS,
      maxEntries: MAX_ENTRIES,
    });
  });

  it("evaluates the Clerk distinct id, not only the internal user id", async () => {
    const isFeatureEnabled = vi
      .fn()
      .mockImplementation((_flag: string, distinctId: string) =>
        Promise.resolve(distinctId === CLERK_USER_ID)
      );
    vi.mocked(analytics).isFeatureEnabled = isFeatureEnabled;

    const enabled = await gate.resolve({
      userId: "internal-user-1",
      clerkUserId: CLERK_USER_ID,
    });

    expect(enabled).toBe(true);
    expect(isFeatureEnabled).toHaveBeenCalledWith(FLAG.key, CLERK_USER_ID);
  });

  it("evaluates ONCE per viewer rather than once per read", async () => {
    const isFeatureEnabled = vi.fn().mockResolvedValue(true);
    vi.mocked(analytics).isFeatureEnabled = isFeatureEnabled;
    const identity = { userId: "internal-user-1", clerkUserId: CLERK_USER_ID };

    const decisions = [
      await gate.resolve(identity),
      await gate.resolve(identity),
      await gate.resolve(identity),
      await gate.resolve(identity),
    ];

    expect(decisions).toEqual([true, true, true, true]);
    expect(isFeatureEnabled).toHaveBeenCalledTimes(1);
  });

  it("holds the viewer's last decision when an evaluation is unavailable", async () => {
    const isFeatureEnabled = vi.fn().mockResolvedValue(true);
    vi.mocked(analytics).isFeatureEnabled = isFeatureEnabled;
    const identity = { userId: "internal-user-1", clerkUserId: CLERK_USER_ID };

    expect(await gate.resolve(identity, T0)).toBe(true);

    isFeatureEnabled.mockRejectedValue(new Error("posthog unavailable"));

    expect(await gate.resolve(identity, AFTER_TTL)).toBe(true);
    expect(isFeatureEnabled).toHaveBeenCalledTimes(2);
  });

  it("still fails CLOSED when an evaluation is unavailable and nothing was decided before", async () => {
    const isFeatureEnabled = vi
      .fn()
      .mockRejectedValue(new Error("posthog unavailable"));
    vi.mocked(analytics).isFeatureEnabled = isFeatureEnabled;

    expect(
      await gate.resolve({
        userId: "internal-user-cold",
        clerkUserId: "user_clerk_cold",
      })
    ).toBe(false);
  });

  it("treats a RESOLVED-undefined evaluation as unavailable, not as an evaluated OFF", async () => {
    const isFeatureEnabled = vi.fn().mockResolvedValue(true);
    vi.mocked(analytics).isFeatureEnabled = isFeatureEnabled;
    const identity = { userId: "internal-user-1", clerkUserId: CLERK_USER_ID };

    expect(await gate.resolve(identity, T0)).toBe(true);

    isFeatureEnabled.mockResolvedValue(undefined);

    expect(await gate.resolve(identity, AFTER_TTL)).toBe(true);
  });

  it("replaces a held decision with a definite OFF", async () => {
    const isFeatureEnabled = vi.fn().mockResolvedValue(true);
    vi.mocked(analytics).isFeatureEnabled = isFeatureEnabled;
    const identity = { userId: "internal-user-1", clerkUserId: CLERK_USER_ID };

    expect(await gate.resolve(identity, T0)).toBe(true);

    isFeatureEnabled.mockResolvedValue(false);

    expect(await gate.resolve(identity, AFTER_TTL)).toBe(false);
  });

  it("does not let one viewer's successful evaluation destroy another's outage fallback", async () => {
    const isFeatureEnabled = vi.fn().mockResolvedValue(true);
    vi.mocked(analytics).isFeatureEnabled = isFeatureEnabled;
    const viewerA = { userId: "internal-a", clerkUserId: "user_clerk_a" };
    const viewerB = { userId: "internal-b", clerkUserId: "user_clerk_b" };

    expect(await gate.resolve(viewerA, T0)).toBe(true);

    expect(await gate.resolve(viewerB, AFTER_TTL)).toBe(true);

    isFeatureEnabled.mockResolvedValue(undefined);
    expect(await gate.resolve(viewerA, AFTER_TTL)).toBe(true);
  });

  it("backs off instead of re-asking PostHog on every read during an outage", async () => {
    const isFeatureEnabled = vi.fn().mockResolvedValue(undefined);
    vi.mocked(analytics).isFeatureEnabled = isFeatureEnabled;
    const identity = {
      userId: "internal-cold",
      clerkUserId: "user_clerk_cold",
    };

    expect(await gate.resolve(identity, T0)).toBe(false);
    const callsAfterFirstRead = isFeatureEnabled.mock.calls.length;
    expect(callsAfterFirstRead).toBeGreaterThan(0);

    expect(await gate.resolve(identity, T0 + 1)).toBe(false);
    expect(isFeatureEnabled).toHaveBeenCalledTimes(callsAfterFirstRead);

    isFeatureEnabled.mockResolvedValue(true);
    expect(await gate.resolve(identity, T0 + UNAVAILABLE_BACKOFF_MS + 1)).toBe(
      true
    );
  });

  it("keys the memo on the RESOLVED distinct ids, not on the raw identity", async () => {
    const isFeatureEnabled = vi
      .fn()
      .mockImplementation((_flag: string, distinctId: string) =>
        Promise.resolve(distinctId === "a")
      );
    vi.mocked(analytics).isFeatureEnabled = isFeatureEnabled;

    expect(await gate.resolve({ clerkUserId: "a", userId: "b" }, T0)).toBe(
      true
    );

    expect(await gate.resolve({ userId: "b" }, T0)).toBe(false);

    const callsBefore = isFeatureEnabled.mock.calls.length;
    expect(await gate.resolve({ userId: "a" }, T0)).toBe(true);
    expect(isFeatureEnabled).toHaveBeenCalledTimes(callsBefore);
  });

  it("evicts the least-recently-refreshed viewer, not the first one ever seen", async () => {
    const isFeatureEnabled = vi.fn().mockResolvedValue(true);
    vi.mocked(analytics).isFeatureEnabled = isFeatureEnabled;
    const busyViewer = { userId: "internal-busy" };

    expect(await gate.resolve(busyViewer, T0)).toBe(true);
    for (let i = 0; i < MAX_ENTRIES - 1; i++) {
      await gate.resolve({ userId: `internal-filler-${i}` }, T0);
    }
    expect(await gate.resolve(busyViewer, AFTER_TTL)).toBe(true);

    await gate.resolve({ userId: "internal-newcomer" }, AFTER_TTL);
    const callsBefore = isFeatureEnabled.mock.calls.length;
    expect(await gate.resolve(busyViewer, AFTER_TTL)).toBe(true);
    expect(isFeatureEnabled).toHaveBeenCalledTimes(callsBefore);
  });

  it("bounds the decision map on the UNAVAILABLE path too", async () => {
    const strandedViewer = { userId: "internal-stranded" };

    vi.mocked(analytics).isFeatureEnabled = vi.fn().mockResolvedValue(true);
    expect(await gate.resolve(strandedViewer, T0)).toBe(true);

    Reflect.deleteProperty(analytics, "isFeatureEnabled");
    for (let i = 0; i <= MAX_ENTRIES; i++) {
      await gate.resolve({ userId: `internal-outage-${i}` }, T0);
    }

    expect(await gate.resolve(strandedViewer, T0)).toBe(false);
  });
});
