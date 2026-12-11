import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  retryParkedAllocations: vi.fn(),
  scheduleLogFlush: vi.fn(),
  validateCronSecret: vi.fn(),
}));

vi.mock("@/app/cron/retry-parked-allocations/service", () => ({
  retryParkedAllocations: mocks.retryParkedAllocations,
}));
vi.mock("@/lib/auth/cron-secret", () => ({
  validateCronSecret: mocks.validateCronSecret,
}));
vi.mock("@/lib/route-utils", () => ({
  logRequestCompleted: vi.fn(),
  scheduleLogFlush: mocks.scheduleLogFlush,
}));
vi.mock("@repo/observability/log", async () => {
  const { createLogMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createLogMockModule();
});

import { log } from "@repo/observability/log";
import { createRetryParkedAllocationsCronHandler } from "../handler";
import { maxDuration } from "../route";
import type { RetryParkedAllocationsSummary } from "../service";

const NOOP_SUMMARY: RetryParkedAllocationsSummary = {
  claimable: 4,
  parked: 3,
  // Since ISS-14550 AC-1, the only thing that makes this run a no-op is every
  // parked request awaiting a human.
  parkedAwaitingHuman: 3,
  parkedAfter: null,
  recomputeQueue: null,
  unparked: 0,
  unsettledCoverage: null,
};
const CRON_REQUEST = "http://localhost/cron/retry-parked-allocations";
const HTTP_UNAUTHORIZED = 401;
const HTTP_INTERNAL_ERROR = 500;
const SECONDS_PER_MINUTE = 60;

beforeEach(() => {
  mocks.validateCronSecret.mockReturnValue(null);
  mocks.retryParkedAllocations.mockResolvedValue(NOOP_SUMMARY);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createRetryParkedAllocationsCronHandler (ISS-14326 AC-8)", () => {
  it("refuses a request without the cron secret and does no work", async () => {
    mocks.validateCronSecret.mockReturnValue(
      new Response(null, { status: HTTP_UNAUTHORIZED })
    );

    const response = await createRetryParkedAllocationsCronHandler()(
      new Request(CRON_REQUEST)
    );

    expect(response.status).toBe(HTTP_UNAUTHORIZED);
    expect(mocks.retryParkedAllocations).not.toHaveBeenCalled();
  });

  it("answers with the summary and records the run", async () => {
    const response = await createRetryParkedAllocationsCronHandler()(
      new Request(CRON_REQUEST)
    );

    expect(await response.json()).toEqual({
      ok: true,
      summary: NOOP_SUMMARY,
    });
    expect(log.info).toHaveBeenCalledWith(
      "[retry-parked-allocations] retry complete",
      NOOP_SUMMARY
    );
    expect(mocks.scheduleLogFlush).toHaveBeenCalled();
  });

  it("flushes the start event before doing any work", async () => {
    const order: string[] = [];
    vi.mocked(log.flush).mockImplementation(() => {
      order.push("flush");
      return Promise.resolve();
    });
    mocks.retryParkedAllocations.mockImplementation(() => {
      order.push("work");
      return Promise.resolve(NOOP_SUMMARY);
    });

    await createRetryParkedAllocationsCronHandler()(new Request(CRON_REQUEST));

    expect(order).toEqual(["flush", "work"]);
  });

  it("answers 500 and records the failure when the run throws", async () => {
    mocks.retryParkedAllocations.mockRejectedValue(new Error("boom"));

    const response = await createRetryParkedAllocationsCronHandler()(
      new Request(CRON_REQUEST)
    );

    expect(response.status).toBe(HTTP_INTERNAL_ERROR);
    expect(await response.json()).toEqual({ ok: false });

    expect(log.error).toHaveBeenCalled();
    expect(log.info).not.toHaveBeenCalledWith(
      "[retry-parked-allocations] retry complete",
      expect.anything()
    );
  });

  it("gives the route the whole five minutes", () => {
    expect(maxDuration).toBe(5 * SECONDS_PER_MINUTE);
  });
});
