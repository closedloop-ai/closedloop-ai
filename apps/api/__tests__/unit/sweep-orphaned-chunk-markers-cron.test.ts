import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockRunPendingChunkSweep,
  mockNotifySlack,
  mockBuildCorrelationId,
  mockLogInfo,
} = vi.hoisted(() => ({
  mockRunPendingChunkSweep: vi.fn(),
  mockNotifySlack: vi.fn().mockResolvedValue(undefined),
  mockBuildCorrelationId: vi
    .fn()
    .mockReturnValue("ts=2026-01-01T00:00:00.000Z"),
  mockLogInfo: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    info: mockLogInfo,
    warn: vi.fn(),
    error: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("@/app/agent-sessions/pending-chunk-sweep-service", () => ({
  pendingChunkSweepService: {
    runPendingChunkSweep: mockRunPendingChunkSweep,
  },
}));

vi.mock("@/lib/slack-notifier", () => ({
  notifySlack: mockNotifySlack,
  buildCorrelationId: mockBuildCorrelationId,
}));

vi.mock("@/lib/route-utils", () => ({
  scheduleLogFlush: vi.fn(),
  scheduleLogFlushAfter: vi.fn(),
}));

import { GET } from "@/app/cron/sweep-orphaned-chunk-markers/route";

const CRON_SECRET = "test-cron-secret";
const ROUTE_ALERT_ID = "sweep-orphaned-chunk-markers:daily";

function makeRequest(token = CRON_SECRET): Request {
  return new Request("http://localhost/api/cron/sweep-orphaned-chunk-markers", {
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
  });
}

const cleanResult = {
  summary: "Cleared 3 orphaned pending-chunk marker(s) idle > 72h",
  cutoff: "2026-07-07T12:00:00.000Z",
  ttlHours: 72,
  cleared: 3,
  skippedUnconfirmedAck: 4,
  exitCode: 0 as const,
};

const failedResult = {
  ...cleanResult,
  summary: "Pending chunk marker sweep failed after clearing 1 marker(s): boom",
  cleared: 1,
  exitCode: 1 as const,
};

describe("the declined-marker count", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    mockRunPendingChunkSweep.mockReset().mockResolvedValue(cleanResult);
    mockNotifySlack.mockReset().mockResolvedValue(undefined);
    mockLogInfo.mockReset();
  });

  it("reaches the route's log line beside the repair count", async () => {
    await GET(makeRequest());

    expect(mockLogInfo).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ cleared: 3, skippedUnconfirmedAck: 4 })
    );
  });

  it("carries an unmeasured count through as null, not zero", async () => {
    mockRunPendingChunkSweep.mockResolvedValue({
      ...cleanResult,
      skippedUnconfirmedAck: null,
    });

    await GET(makeRequest());

    expect(mockLogInfo).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ skippedUnconfirmedAck: null })
    );
  });
});

describe("GET /api/cron/sweep-orphaned-chunk-markers", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    mockRunPendingChunkSweep.mockReset().mockResolvedValue(cleanResult);
    mockNotifySlack.mockReset().mockResolvedValue(undefined);
    mockLogInfo.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 200 and logs the repair count on a clean sweep", async () => {
    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    expect(await response.text()).toContain(cleanResult.summary);
    expect(mockLogInfo).toHaveBeenCalledWith(
      expect.stringContaining(cleanResult.summary),
      expect.objectContaining({ cleared: 3, ttlHours: 72 })
    );
    expect(mockNotifySlack).not.toHaveBeenCalled();
  });

  it("returns 500 and alerts when the sweep errors", async () => {
    mockRunPendingChunkSweep.mockResolvedValue(failedResult);

    const response = await GET(makeRequest());

    expect(response.status).toBe(500);
    expect(mockNotifySlack).toHaveBeenCalledWith(
      expect.objectContaining({
        route: ROUTE_ALERT_ID,
        message: failedResult.summary,
      })
    );
  });

  it("still returns 500 when the Slack alert itself rejects", async () => {
    mockRunPendingChunkSweep.mockResolvedValue(failedResult);
    mockNotifySlack.mockRejectedValue(new Error("slack down"));

    const response = await GET(makeRequest());

    expect(response.status).toBe(500);
  });

  it("refuses an invalid bearer before running the sweep", async () => {
    const response = await GET(makeRequest("wrong-secret"));

    expect(response.status).toBe(401);
    expect(mockRunPendingChunkSweep).not.toHaveBeenCalled();
  });
});
