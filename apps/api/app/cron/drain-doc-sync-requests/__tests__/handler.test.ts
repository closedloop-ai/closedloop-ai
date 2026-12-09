import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  drainDueDocSyncRequests: vi.fn(),
  emitDocSyncRequestGauges: vi.fn(),
}));

vi.mock("@/app/doc-sync/outbox/request-drain", () => ({
  drainDueDocSyncRequests: mocks.drainDueDocSyncRequests,
}));

vi.mock("@/app/doc-sync/outbox/request-gauge", () => ({
  emitDocSyncRequestGauges: mocks.emitDocSyncRequestGauges,
}));

vi.mock("@/lib/route-utils", () => ({
  scheduleLogFlush: vi.fn(),
  logRequestCompleted: vi.fn(),
}));

vi.mock("@repo/observability/log", async () => {
  const { createLogMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createLogMockModule();
});

import { log } from "@repo/observability/log";
import {
  DocSyncDrainOutcome,
  type DocSyncDrainSummary,
} from "@/app/doc-sync/outbox/drain-outcome";
import { DOC_SYNC_REQUEST_DRAINS } from "../drains";
import {
  createDrainDocSyncRequestsCronHandler,
  DRAIN_DOC_SYNC_REQUESTS_DEADLINE_MS,
} from "../handler";
import { GET } from "../route";

const CRON_SECRET = "test-cron-secret";

function request(authorization?: string): Request {
  return new Request("https://api.test/cron/drain-doc-sync-requests", {
    headers: authorization ? { authorization } : {},
  });
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", CRON_SECRET);
  mocks.emitDocSyncRequestGauges.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("GET /cron/drain-doc-sync-requests (PLN-2187 T-4.2, PLN-2245 T-1.3)", () => {
  it.each([
    ["a wrong", "Bearer wrong-secret"],
    ["a missing", undefined],
  ])("rejects %s cron secret and never drains", async (_, header) => {
    const response = await GET(request(header));

    expect(response.status).toBe(401);
    expect(mocks.drainDueDocSyncRequests).not.toHaveBeenCalled();
    expect(mocks.emitDocSyncRequestGauges).not.toHaveBeenCalled();
  });

  it("drains until the deadline, emits the gauges after it, and answers 200 with the summary", async () => {
    const summary: DocSyncDrainSummary = {
      [DocSyncDrainOutcome.Drained]: 2,
      [DocSyncDrainOutcome.Rescheduled]: 1,
      [DocSyncDrainOutcome.Abandoned]: 0,
      [DocSyncDrainOutcome.StaleClaim]: 0,
      truncated: false,
    };
    mocks.drainDueDocSyncRequests.mockResolvedValue(summary);
    const now = () => 1000;

    const response = await createDrainDocSyncRequestsCronHandler({ now })(
      request(`Bearer ${CRON_SECRET}`)
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, summary });
    expect(mocks.drainDueDocSyncRequests).toHaveBeenCalledWith({
      deadline: 1000 + DRAIN_DOC_SYNC_REQUESTS_DEADLINE_MS,
      drains: DOC_SYNC_REQUEST_DRAINS,
      now,
    });
    expect(mocks.emitDocSyncRequestGauges).toHaveBeenCalledOnce();
    expect(
      mocks.drainDueDocSyncRequests.mock.invocationCallOrder[0]
    ).toBeLessThan(
      mocks.emitDocSyncRequestGauges.mock.invocationCallOrder[0] ?? 0
    );
    expect(log.info).toHaveBeenCalledWith(expect.any(String), summary);
    expect(log.debug).not.toHaveBeenCalled();
  });

  it.each(Object.values(DocSyncDrainOutcome))(
    "logs at info when one request ended %s",
    async (outcome) => {
      const summary: DocSyncDrainSummary = {
        ...emptySummary(),
        [outcome]: 1,
      };
      mocks.drainDueDocSyncRequests.mockResolvedValue(summary);

      await GET(request(`Bearer ${CRON_SECRET}`));

      expect(log.info).toHaveBeenCalledWith(expect.any(String), summary);
      expect(log.debug).not.toHaveBeenCalled();
    }
  );

  it("logs at debug when nothing was drained", async () => {
    const summary = emptySummary();
    mocks.drainDueDocSyncRequests.mockResolvedValue(summary);

    const response = await GET(request(`Bearer ${CRON_SECRET}`));

    expect(response.status).toBe(200);
    expect(log.debug).toHaveBeenCalledWith(expect.any(String), summary);
    expect(log.info).not.toHaveBeenCalled();
  });

  it("answers 500 when the drain throws, and still emits the gauges", async () => {
    mocks.drainDueDocSyncRequests.mockRejectedValue(new Error("db down"));

    const response = await GET(request(`Bearer ${CRON_SECRET}`));

    expect(response.status).toBe(500);
    expect(mocks.emitDocSyncRequestGauges).toHaveBeenCalledOnce();
  });

  it("answers 200 when only the gauge read fails", async () => {
    mocks.drainDueDocSyncRequests.mockResolvedValue(emptySummary());
    mocks.emitDocSyncRequestGauges.mockRejectedValue(new Error("db down"));

    const response = await GET(request(`Bearer ${CRON_SECRET}`));

    expect(response.status).toBe(200);
    expect(log.error).toHaveBeenCalledOnce();
  });
});

function emptySummary(): DocSyncDrainSummary {
  return {
    [DocSyncDrainOutcome.Drained]: 0,
    [DocSyncDrainOutcome.Rescheduled]: 0,
    [DocSyncDrainOutcome.Abandoned]: 0,
    [DocSyncDrainOutcome.StaleClaim]: 0,
    truncated: false,
  };
}
