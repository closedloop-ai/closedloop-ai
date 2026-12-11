import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@vercel/functions", () => ({
  waitUntil: vi.fn((promise: Promise<unknown>) => promise),
}));
vi.mock("@/app/integrations/github/post-connect-sync-service", () => ({
  runPostConnectObservedSync: vi.fn(),
}));
vi.mock("@/lib/organization-run-gate", () => ({
  claimOrganizationRun: vi.fn(),
  releaseOrganizationRun: vi.fn(),
}));

import { waitUntil } from "@vercel/functions";
import { runPostConnectObservedSync } from "@/app/integrations/github/post-connect-sync-service";
import {
  claimOrganizationRun,
  releaseOrganizationRun,
} from "@/lib/organization-run-gate";
import {
  scheduleUnmeasuredDeliveryResync,
  UNMEASURED_DELIVERY_RESYNC_COOLDOWN_MS,
} from "./unmeasured-delivery-resync";

const ORG = "org-1";

function scheduled(): Promise<unknown> {
  const [promise] = vi.mocked(waitUntil).mock.calls.at(-1) ?? [];
  return promise instanceof Promise ? promise : Promise.resolve();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(claimOrganizationRun).mockResolvedValue({ claimed: true });
  vi.mocked(runPostConnectObservedSync).mockResolvedValue({} as never);
  vi.mocked(releaseOrganizationRun).mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("scheduleUnmeasuredDeliveryResync", () => {
  it("runs the observed-sync chain once it takes the lane", async () => {
    scheduleUnmeasuredDeliveryResync(ORG);
    await scheduled();

    expect(runPostConnectObservedSync).toHaveBeenCalledWith({
      organizationId: ORG,
    });
  });

  it("runs nothing when the lane is already claimed or cooling down", async () => {
    vi.mocked(claimOrganizationRun).mockResolvedValue({
      claimed: false,
      settings: {},
      blockedUntil: Date.now() + 1000,
    });

    scheduleUnmeasuredDeliveryResync(ORG);
    await scheduled();

    expect(runPostConnectObservedSync).not.toHaveBeenCalled();
  });

  it("restarts the cooldown even when the chain throws", async () => {
    vi.mocked(runPostConnectObservedSync).mockRejectedValue(
      new Error("github unreachable")
    );

    scheduleUnmeasuredDeliveryResync(ORG);
    await scheduled();

    expect(releaseOrganizationRun).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({
        cooldownMs: UNMEASURED_DELIVERY_RESYNC_COOLDOWN_MS,
      })
    );
  });

  it("swallows a chain failure rather than rejecting into the read", async () => {
    vi.mocked(runPostConnectObservedSync).mockRejectedValue(
      new Error("github unreachable")
    );

    scheduleUnmeasuredDeliveryResync(ORG);

    await expect(scheduled()).resolves.toBeUndefined();
  });

  it("bounds the read-triggered arm to one pass per org per hour", () => {
    expect(UNMEASURED_DELIVERY_RESYNC_COOLDOWN_MS).toBe(60 * 60 * 1000);
  });
});
