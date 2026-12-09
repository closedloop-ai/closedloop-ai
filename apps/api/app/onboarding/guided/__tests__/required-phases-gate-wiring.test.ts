import { beforeAll, describe, expect, it, vi } from "vitest";
import type { MemoizedFeatureFlagGateOptions } from "@/lib/memoized-feature-flag-gate";

const mocks = vi.hoisted(() => ({
  createMemoizedFeatureFlagGate: vi.fn(() => ({
    resolve: vi.fn(),
    clear: vi.fn(),
  })),
  createFeatureFlagDecisionStore: vi.fn(() => STORE_SENTINEL),
}));

vi.mock("@/lib/memoized-feature-flag-gate", () => ({
  createMemoizedFeatureFlagGate: mocks.createMemoizedFeatureFlagGate,
}));

vi.mock("@/lib/feature-flag-decision-store", () => ({
  createFeatureFlagDecisionStore: mocks.createFeatureFlagDecisionStore,
}));

const STORE_SENTINEL = {
  read: vi.fn(),
  publish: vi.fn(),
};

let options: MemoizedFeatureFlagGateOptions;

describe("guided required-phases gate wiring (ISS-11073)", () => {
  beforeAll(async () => {
    await import("../required-phases-gate");
    const call = mocks.createMemoizedFeatureFlagGate.mock.calls[0];
    if (call === undefined) {
      throw new Error(
        "the required-phases gate was never constructed on import"
      );
    }
    options = (call as unknown as [MemoizedFeatureFlagGateOptions])[0];
  });

  it("evaluates the required-phases flag itself", () => {
    expect(options.flag.key).toBe("web-guided-onboarding-required-phases");
  });

  it("publishes and consults the SHARED decision record", () => {
    expect(options.sharedDecisionStore).toBe(STORE_SENTINEL);
  });

  it("honors a shared decision for longer than one page load, and bounds it", () => {
    const shared = options.sharedDecisionTtlMs;
    expect(shared, "an unset window leaves the store inert").toBeTypeOf(
      "number"
    );
    expect(shared as number).toBeGreaterThan(options.ttlMs);
    expect(shared as number).toBeLessThanOrEqual(3_600_000);
  });

  it("bounds the per-viewer memo", () => {
    expect(options.maxEntries).toBeGreaterThan(0);
  });

  it("re-arms an unanswered lookup sooner than an evaluated one", () => {
    expect(options.unavailableBackoffMs).toBeLessThan(options.ttlMs);
  });
});
