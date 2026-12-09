import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDb } from "@/__tests__/support/compute-targets/service.test-fixtures";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  deleteTranscriptObjects: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  ApiKeySource: {
    DESKTOP_MANAGED: "DESKTOP_MANAGED",
    USER_CREATED: "USER_CREATED",
  },
  withDb: mocks.withDb,
}));

vi.mock("@repo/aws/transcript-storage", () => ({
  deleteTranscriptObjects: mocks.deleteTranscriptObjects,
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, warn: vi.fn(), info: vi.fn() },
}));

import { COMPUTE_TARGET_STALE_MS, computeTargetsService } from "./service";

describe("computeTargetsService findOwnedById", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null when the target is not owned by the caller", async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    installDb(mocks.withDb, {
      computeTarget: { findFirst },
    });

    const result = await computeTargetsService.findOwnedById(
      "target-1",
      "org-1",
      "user-1"
    );

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "target-1", organizationId: "org-1", userId: "user-1" },
      })
    );
    expect(result).toBeNull();
  });
});

describe("computeTargetsService markStaleTargetsOffline", () => {
  const fixedNow = new Date("2026-06-01T12:00:00.000Z");
  const cutoff = new Date(fixedNow.getTime() - COMPUTE_TARGET_STALE_MS);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("scopes the stale sweep to the given organization and user", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 3 });
    installDb(mocks.withDb, { computeTarget: { updateMany } });

    const result = await computeTargetsService.markStaleTargetsOffline({
      organizationId: "org-1",
      userId: "user-1",
    });

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        isOnline: true,
        lastSeenAt: { lt: cutoff },
        organizationId: "org-1",
        userId: "user-1",
      },
      data: { isOnline: false },
    });
    expect(result).toBe(3);
  });

  it("sweeps every organization when no scope is given", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    installDb(mocks.withDb, { computeTarget: { updateMany } });

    await computeTargetsService.markStaleTargetsOffline();

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        isOnline: true,
        lastSeenAt: { lt: cutoff },
      },
      data: { isOnline: false },
    });
  });
});
