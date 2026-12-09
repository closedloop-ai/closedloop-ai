import { ATTRIBUTION_ENGINE_FLAG_KEY } from "@repo/api/src/types/attribution-engine-flag";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { afterEach, describe, expect, it, vi } from "vitest";
import { replayAttribution } from "../src/main/attribution/attribution-replay.js";
import { createAttributionService } from "../src/main/attribution/attribution-service.js";
import {
  createDesktopMainFeatureFlagAssignmentStore,
  publishDesktopMainFeatureFlagAssignmentStore,
} from "../src/main/auth/desktop-feature-flag-assignment.js";
import { deferred } from "./deferred.js";
import { FakeSyncSource } from "./fake-sync-source.js";

vi.mock("../src/main/attribution/attribution-replay.js", () => ({
  replayAttribution: vi.fn(),
}));

afterEach(() => {
  publishDesktopMainFeatureFlagAssignmentStore(null);
  vi.useRealTimers();
});

describe("Desktop background attribution service", () => {
  it("starts a clean sweep after stop even if the previous sweep has not settled", async () => {
    vi.useFakeTimers();
    const identity = { userId: "test-user", organizationId: "test-org" };
    const store = createDesktopMainFeatureFlagAssignmentStore({
      fetchAssignment: async () => ({
        userId: identity.userId,
        resolved: true,
        organizationEvaluated: [ATTRIBUTION_ENGINE_FLAG_KEY],
        flags: { [ATTRIBUTION_ENGINE_FLAG_KEY]: true },
      }),
    });
    publishDesktopMainFeatureFlagAssignmentStore(store);
    await store.resolveFor(identity.userId);
    const source = new FakeSyncSource([]);
    const service = createAttributionService({
      dataDir: "fixture-data",
      getAccessToken: () => Promise.resolve("test-token"),
      getApiOrigin: () => "http://unit.test",
      getIdentity: () => identity,
      getSource: () => source,
      getTarget: () => "test-target",
      getConsent: () => DataSyncLevel.Metadata,
      maySync: () => true,
      serverSupportsAttribution: () => false,
    });
    const oldSweep = deferred<boolean>();
    const replay = vi.mocked(replayAttribution).mockReset();
    replay
      .mockImplementationOnce(({ state }) => {
        state.lastAttempted = "old-session";
        return oldSweep.promise;
      })
      .mockResolvedValue(false);
    try {
      service.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(replay).toHaveBeenCalledOnce();
      service.stop();
      service.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(replay).toHaveBeenCalledTimes(2);
      expect(replay.mock.calls[1]?.[0].state.lastAttempted).toBeUndefined();
      expect(replay.mock.calls[0]?.[0].stillCurrent()).toBe(false);
      oldSweep.resolve(true);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(replay).toHaveBeenCalledTimes(2);
    } finally {
      oldSweep.resolve(false);
      service.stop();
    }
  });

  it("runs only for a resolved organization-qualified on assignment", async () => {
    vi.useFakeTimers();
    vi.mocked(replayAttribution).mockReset().mockResolvedValue(false);
    const identity = { userId: "test-user", organizationId: "test-org" };
    const orgEvaluation = {
      organizationEvaluated: [ATTRIBUTION_ENGINE_FLAG_KEY],
    };
    const enabled = { flags: { [ATTRIBUTION_ENGINE_FLAG_KEY]: true } };
    const assignment = { userId: identity.userId, resolved: true };
    const source = new FakeSyncSource([]);
    const fetchAssignment = vi
      .fn()
      .mockResolvedValueOnce({ ...assignment, ...enabled })
      .mockResolvedValueOnce({ ...assignment, ...orgEvaluation, flags: {} })
      .mockResolvedValueOnce({ ...assignment, ...orgEvaluation, ...enabled });
    const store = createDesktopMainFeatureFlagAssignmentStore({
      fetchAssignment,
    });
    publishDesktopMainFeatureFlagAssignmentStore(store);
    const service = createAttributionService({
      dataDir: "fixture-data",
      getAccessToken: () => Promise.resolve("test-token"),
      getApiOrigin: () => "http://unit.test",
      getIdentity: () => identity,
      getSource: () => source,
      getTarget: () => "test-target",
      getConsent: () => DataSyncLevel.Metadata,
      maySync: () => true,
      serverSupportsAttribution: () => false,
    });
    try {
      service.start();
      await store.resolveFor(identity.userId);
      await vi.advanceTimersByTimeAsync(0);
      expect(replayAttribution).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(fetchAssignment).toHaveBeenCalledTimes(1);
      await store.refresh();
      await vi.advanceTimersByTimeAsync(0);
      expect(replayAttribution).not.toHaveBeenCalled();
      await store.refresh();
      await vi.advanceTimersByTimeAsync(0);
      expect(replayAttribution).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ identity, source, targetId: "test-target" })
      );
    } finally {
      service.stop();
    }
  });
});
