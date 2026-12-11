/**
 * ISS-14953: the sync improvements gate's construction. Every property here is
 * silent at runtime when wrong: the gate still resolves and still fails closed.
 */

import { beforeAll, describe, expect, it, vi } from "vitest";
import type { MemoizedFeatureFlagGateOptions } from "@/lib/memoized-feature-flag-gate";

const mocks = vi.hoisted(() => {
  const store = { read: vi.fn(), publish: vi.fn() };
  return {
    store,
    createMemoizedFeatureFlagGate: vi.fn(
      (_options: MemoizedFeatureFlagGateOptions) => ({
        resolve: vi.fn(),
        clear: vi.fn(),
      })
    ),
    createFeatureFlagDecisionStore: vi.fn(() => store),
  };
});

vi.mock("@/lib/memoized-feature-flag-gate", () => ({
  createMemoizedFeatureFlagGate: mocks.createMemoizedFeatureFlagGate,
}));

vi.mock("@/lib/feature-flag-decision-store", () => ({
  createFeatureFlagDecisionStore: mocks.createFeatureFlagDecisionStore,
}));

let options: MemoizedFeatureFlagGateOptions | undefined;

describe("sync improvements gate wiring (ISS-14953)", () => {
  beforeAll(async () => {
    await import("../sync-improvements-gate");
    options = mocks.createMemoizedFeatureFlagGate.mock.calls[0]?.[0];
  });

  it("evaluates the sync improvements flag", () => {
    expect(options?.flag.key).toBe("onboarding-sync-improvements");
  });

  it("shares its decision across instances", () => {
    expect(options?.sharedDecisionStore).toBe(mocks.store);
    expect(options?.sharedDecisionTtlMs).toBeGreaterThan(options?.ttlMs ?? 0);
  });
});
