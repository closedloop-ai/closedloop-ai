import { COMPUTE_TARGET_REGISTRATION_INTERVAL_MS } from "@repo/api/src/types/compute-target-heartbeat";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPUTE_TARGET_STALE_MS, computeTargetsService } from "./service";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@repo/database", () => ({
  ApiKeySource: {
    DESKTOP_MANAGED: "DESKTOP_MANAGED",
    USER_CREATED: "USER_CREATED",
  },
  withDb: mocks.withDb,
}));

vi.mock("@repo/aws/transcript-storage", () => ({
  deleteTranscriptObjects: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const FIXED_NOW = new Date("2026-09-12T00:00:00.000Z");

type StaleUpdateArgs = { where: { lastSeenAt: { lt: Date } } };

describe("COMPUTE_TARGET_STALE_MS", () => {
  it("is three register check-ins", () => {
    expect(COMPUTE_TARGET_STALE_MS).toBe(180_000);
  });

  it("outlasts a missed register check-in", () => {
    expect(COMPUTE_TARGET_STALE_MS).toBeGreaterThan(
      2 * COMPUTE_TARGET_REGISTRATION_INTERVAL_MS
    );
  });
});

describe("markStaleTargetsOffline", () => {
  let capturedArgs: StaleUpdateArgs | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    capturedArgs = undefined;
    mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
      callback({
        computeTarget: {
          updateMany: (args: StaleUpdateArgs) => {
            capturedArgs = args;
            return { count: 0 };
          },
        },
      })
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not select a Desktop that missed one register check-in", async () => {
    await computeTargetsService.markStaleTargetsOffline();

    if (!capturedArgs) {
      throw new Error("markStaleTargetsOffline did not issue an updateMany");
    }
    const cutoff = capturedArgs.where.lastSeenAt.lt;
    expect(FIXED_NOW.getTime() - cutoff.getTime()).toBe(180_000);

    const missedOneRegistration =
      FIXED_NOW.getTime() - 2 * COMPUTE_TARGET_REGISTRATION_INTERVAL_MS;
    expect(missedOneRegistration).toBeGreaterThan(cutoff.getTime());
  });
});
