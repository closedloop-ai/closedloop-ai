import { beforeEach, describe, expect, it, vi } from "vitest";
import { MEMOIZED_GATE_SAMPLE_FLAG } from "@/__tests__/support/lib/memoized-feature-flag-gate.test-fixtures";
import type { FeatureFlagIdentity } from "@/lib/feature-flag-identity";
import {
  createMemoizedFeatureFlagGate,
  type MemoizedFeatureFlagGate,
} from "@/lib/memoized-feature-flag-gate";

const mocks = vi.hoisted(() => ({
  evaluateFeatureFlagForAnyIdentity: vi.fn(),
}));

vi.mock("@/lib/feature-flag-identity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/feature-flag-identity")>()),
  evaluateFeatureFlagForAnyIdentity: mocks.evaluateFeatureFlagForAnyIdentity,
}));

const FLAG = MEMOIZED_GATE_SAMPLE_FLAG;
const UNAVAILABLE_LOG_KEY = "memoized_gate_test_flag_unavailable";
const TTL_MS = 60_000;
const UNAVAILABLE_BACKOFF_MS = 5000;
const MAX_ENTRIES = 100;
const VIEWER: FeatureFlagIdentity = {
  userId: "user_alpha",
  clerkUserId: "clerk_alpha",
};
const OTHER_VIEWER: FeatureFlagIdentity = {
  userId: "user_beta",
  clerkUserId: "clerk_beta",
};
const T0 = 1_000_000;
const AFTER_TTL = T0 + TTL_MS + 1;

describe("createMemoizedFeatureFlagGate concurrency (ISS-7860)", () => {
  let gate: MemoizedFeatureFlagGate;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.evaluateFeatureFlagForAnyIdentity.mockReset();
    gate = createMemoizedFeatureFlagGate({
      flag: FLAG,
      unavailableLogKey: UNAVAILABLE_LOG_KEY,
      ttlMs: TTL_MS,
      unavailableBackoffMs: UNAVAILABLE_BACKOFF_MS,
      maxEntries: MAX_ENTRIES,
    });
  });

  it("does not answer a concurrent read from a fallback that raced a real evaluation", async () => {
    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(true);
    expect(await gate.resolve(VIEWER, T0)).toBe(true);

    const answered = createDeferred<boolean | null>();
    const unavailable = createDeferred<boolean | null>();
    mocks.evaluateFeatureFlagForAnyIdentity
      .mockReturnValueOnce(answered.promise)
      .mockReturnValueOnce(unavailable.promise);

    const first = gate.resolve(VIEWER, AFTER_TTL);
    const second = gate.resolve(VIEWER, AFTER_TTL);
    answered.resolve(false);
    unavailable.resolve(null);

    expect(await first).toBe(false);
    expect(await second).toBe(false);

    expect(await gate.resolve(VIEWER, AFTER_TTL + 1)).toBe(false);
  });

  it("issues ONE evaluation for concurrent reads of an expired decision", async () => {
    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(true);
    await gate.resolve(VIEWER, T0);
    expect(mocks.evaluateFeatureFlagForAnyIdentity).toHaveBeenCalledTimes(1);

    const answered = createDeferred<boolean | null>();
    mocks.evaluateFeatureFlagForAnyIdentity.mockReturnValue(answered.promise);
    const reads = [
      gate.resolve(VIEWER, AFTER_TTL),
      gate.resolve(VIEWER, AFTER_TTL),
      gate.resolve(VIEWER, AFTER_TTL),
    ];
    answered.resolve(true);
    await Promise.all(reads);

    expect(mocks.evaluateFeatureFlagForAnyIdentity).toHaveBeenCalledTimes(2);
  });

  it("keys the in-flight resolution per viewer", async () => {
    const viewerAnswer = createDeferred<boolean | null>();
    const otherAnswer = createDeferred<boolean | null>();
    mocks.evaluateFeatureFlagForAnyIdentity
      .mockReturnValueOnce(viewerAnswer.promise)
      .mockReturnValueOnce(otherAnswer.promise);

    const viewerRead = gate.resolve(VIEWER, T0);
    const otherRead = gate.resolve(OTHER_VIEWER, T0);
    viewerAnswer.resolve(true);
    otherAnswer.resolve(false);

    expect(await viewerRead).toBe(true);
    expect(await otherRead).toBe(false);
    expect(mocks.evaluateFeatureFlagForAnyIdentity).toHaveBeenCalledTimes(2);
  });

  it("releases the in-flight slot once a resolution settles", async () => {
    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(true);
    expect(await gate.resolve(VIEWER, T0)).toBe(true);

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(false);
    expect(await gate.resolve(VIEWER, AFTER_TTL)).toBe(false);
  });
});

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function createDeferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((resolveFn) => {
    resolve = resolveFn;
  });
  return { promise, resolve };
}
