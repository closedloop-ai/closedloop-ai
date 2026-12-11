import { beforeEach, describe, expect, it, vi } from "vitest";
import { MEMOIZED_GATE_SAMPLE_FLAG } from "@/__tests__/support/lib/memoized-feature-flag-gate.test-fixtures";
import type {
  SharedFlagDecision,
  SharedFlagDecisionStore,
} from "@/lib/feature-flag-decision-store";
import type { FeatureFlagIdentity } from "@/lib/feature-flag-identity";
import {
  createMemoizedFeatureFlagGate,
  type MemoizedFeatureFlagGate,
  type MemoizedFeatureFlagGateOptions,
} from "@/lib/memoized-feature-flag-gate";

const mocks = vi.hoisted(() => ({
  evaluateFeatureFlagForAnyIdentity: vi.fn(),
}));

vi.mock("@/lib/feature-flag-identity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/feature-flag-identity")>()),
  evaluateFeatureFlagForAnyIdentity: mocks.evaluateFeatureFlagForAnyIdentity,
}));

const FLAG = MEMOIZED_GATE_SAMPLE_FLAG;
const FLAG_KEY = FLAG.key;
const UNAVAILABLE_LOG_KEY = "cross_instance_test_flag_unavailable";
const TTL_MS = 60_000;
const UNAVAILABLE_BACKOFF_MS = 5000;
const MAX_ENTRIES = 100;
const SHARED_TTL_MS = 3_600_000;

const VIEWER: FeatureFlagIdentity = {
  userId: "user_alpha",
  clerkUserId: "clerk_alpha",
};

const VIEWER_GATE_KEY = JSON.stringify(["clerk_alpha"]);

const T0 = 1_000_000;

function createFakeStore(): SharedFlagDecisionStore & {
  rows: Map<string, SharedFlagDecision>;
  reads: string[];
} {
  const rows = new Map<string, SharedFlagDecision>();
  const reads: string[] = [];
  return {
    rows,
    reads,
    read(flagKey, viewerKey) {
      reads.push(`${flagKey}:${viewerKey}`);
      return Promise.resolve(rows.get(`${flagKey}:${viewerKey}`) ?? null);
    },
    publish(flagKey, viewerKey, decision) {
      const key = `${flagKey}:${viewerKey}`;
      const existing = rows.get(key);
      if (!existing || existing.decidedAt <= decision.decidedAt) {
        rows.set(key, decision);
      }
      return Promise.resolve();
    },
  };
}

function createGate(
  overrides: Partial<MemoizedFeatureFlagGateOptions> = {}
): MemoizedFeatureFlagGate {
  return createMemoizedFeatureFlagGate({
    flag: FLAG,
    unavailableLogKey: UNAVAILABLE_LOG_KEY,
    ttlMs: TTL_MS,
    unavailableBackoffMs: UNAVAILABLE_BACKOFF_MS,
    maxEntries: MAX_ENTRIES,
    ...overrides,
  });
}

describe("createMemoizedFeatureFlagGate across instances (ISS-8126)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.evaluateFeatureFlagForAnyIdentity.mockReset();
  });

  it("gives a cold instance the decision another instance already evaluated", async () => {
    const store = createFakeStore();
    const instanceA = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });
    const instanceB = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(true);
    const first = await instanceA.resolve(VIEWER, T0);

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    const second = await instanceB.resolve(VIEWER, T0 + TTL_MS + 1);

    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(mocks.evaluateFeatureFlagForAnyIdentity).toHaveBeenCalledTimes(2);
  });

  it("without a shared store, the same two instances disagree", async () => {
    const instanceA = createGate();
    const instanceB = createGate();

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(true);
    const first = await instanceA.resolve(VIEWER, T0);

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    const second = await instanceB.resolve(VIEWER, T0 + TTL_MS + 1);

    expect(first).toBe(true);
    expect(second).toBe(false);
  });

  it("still fails closed when no instance has ever evaluated this viewer", async () => {
    const store = createFakeStore();
    const instanceB = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    const resolved = await instanceB.resolve(VIEWER, T0);

    expect(resolved).toBe(false);
    expect(store.reads).toHaveLength(1);
  });

  it("honors a stored decision at the edge of the stability window and not past it", async () => {
    const store = createFakeStore();
    const instanceA = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(true);
    await instanceA.resolve(VIEWER, T0);

    const atEdge = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });
    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    expect(await atEdge.resolve(VIEWER, T0 + SHARED_TTL_MS)).toBe(true);

    const pastEdge = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });
    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    expect(await pastEdge.resolve(VIEWER, T0 + SHARED_TTL_MS + 1)).toBe(false);
  });

  it("prefers a newer stored decision over its own stale local one", async () => {
    const store = createFakeStore();
    const instanceA = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(true);
    expect(await instanceA.resolve(VIEWER, T0)).toBe(true);

    const instanceB = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });
    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(false);
    expect(await instanceB.resolve(VIEWER, T0 + 1000)).toBe(false);

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    expect(await instanceA.resolve(VIEWER, T0 + TTL_MS + 1)).toBe(false);
  });

  it("leaves an evaluated answer alone rather than reading the store for it", async () => {
    const store = createFakeStore();
    const gate = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });

    await store.publish(FLAG_KEY, VIEWER_GATE_KEY, {
      value: true,
      decidedAt: T0,
    });

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(false);
    const resolved = await gate.resolve(VIEWER, T0 + 1000);

    expect(resolved).toBe(false);
    expect(store.reads).toHaveLength(0);
  });

  it("publishes an evaluated decision so the next cold instance can inherit it", async () => {
    const store = createFakeStore();
    const gate = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(true);
    await gate.resolve(VIEWER, T0);

    expect([...store.rows.entries()]).toEqual([
      [`${FLAG_KEY}:${VIEWER_GATE_KEY}`, { value: true, decidedAt: T0 }],
    ]);
  });

  it("stops honoring a decision it ADOPTED once that decision's own window ends", async () => {
    const store = createFakeStore();
    const publisher = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });
    const recipient = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(true);
    expect(await publisher.resolve(VIEWER, T0)).toBe(true);

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    expect(await recipient.resolve(VIEWER, T0 + TTL_MS + 1)).toBe(true);

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    expect(await recipient.resolve(VIEWER, T0 + SHARED_TTL_MS)).toBe(true);

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    expect(await recipient.resolve(VIEWER, T0 + SHARED_TTL_MS + 1)).toBe(false);

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    expect(
      await recipient.resolve(
        VIEWER,
        T0 + SHARED_TTL_MS + UNAVAILABLE_BACKOFF_MS + 2
      )
    ).toBe(false);
  });

  it("breaks an equal-timestamp tie toward the stored verdict, so both instances agree", async () => {
    const store = createFakeStore();
    const instanceA = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(true);
    expect(await instanceA.resolve(VIEWER, T0)).toBe(true);

    await store.publish(FLAG_KEY, VIEWER_GATE_KEY, {
      value: false,
      decidedAt: T0,
    });

    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    const fromWarmInstance = await instanceA.resolve(VIEWER, T0 + TTL_MS + 1);

    const instanceC = createGate({
      sharedDecisionStore: store,
      sharedDecisionTtlMs: SHARED_TTL_MS,
    });
    mocks.evaluateFeatureFlagForAnyIdentity.mockResolvedValueOnce(null);
    const fromColdInstance = await instanceC.resolve(VIEWER, T0 + TTL_MS + 1);

    expect(fromWarmInstance).toBe(false);
    expect(fromWarmInstance).toBe(fromColdInstance);
  });
});
