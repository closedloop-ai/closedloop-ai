import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDocSyncHeldToken,
  type DocSyncHeldTokenOptions,
} from "../client/doc-sync-held-token";

const NOW = 1_000_000;
const LIFETIME_MS = 10_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createDocSyncHeldToken", () => {
  it("schedules no renewal when nothing is held", async () => {
    const options = heldTokenOptions();
    const held = createDocSyncHeldToken(options);

    held.startRenewal();
    await vi.advanceTimersByTimeAsync(LIFETIME_MS * 2);

    expect(options.fetchToken).not.toHaveBeenCalled();
    expect(held.take()).toBeUndefined();
  });

  it("retries a failed renewal at once when the backoff is not positive", async () => {
    const fetchToken = vi
      .fn<DocSyncHeldTokenOptions["fetchToken"]>()
      .mockResolvedValueOnce({ token: "" })
      .mockResolvedValueOnce({ token: "renewed", expiresAt: NOW + 50_000 });
    const retryDelayMs = vi.fn(() => 0);
    const options = heldTokenOptions({ fetchToken, retryDelayMs });
    const held = createDocSyncHeldToken(options);
    held.hold(
      { token: "first", expiresAt: NOW + LIFETIME_MS },
      { fresh: false }
    );

    held.startRenewal();
    await vi.advanceTimersByTimeAsync(LIFETIME_MS * 0.8);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(retryDelayMs).toHaveBeenCalledWith(0);
    expect(options.onRenewalFailed).toHaveBeenCalledTimes(1);
    expect(held.take()).toEqual({ token: "renewed", fresh: false });
    held.stopRenewal();
  });
});

function heldTokenOptions(
  overrides: Partial<DocSyncHeldTokenOptions> = {}
): DocSyncHeldTokenOptions {
  return {
    now: () => Date.now(),
    random: () => 0,
    fetchToken: vi.fn<DocSyncHeldTokenOptions["fetchToken"]>(),
    isConnected: () => true,
    onRenewalFailed: vi.fn(() => true),
    retryDelayMs: () => 1000,
    ...overrides,
  };
}
