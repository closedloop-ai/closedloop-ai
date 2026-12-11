import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockRunBackfill, mockNotifySlack, mockBuildCorrelationId } = vi.hoisted(
  () => ({
    mockRunBackfill: vi.fn(),
    mockNotifySlack: vi.fn(async () => undefined),
    mockBuildCorrelationId: vi.fn(() => "ts=2026-01-01T00:00:00.000Z"),
  })
);

vi.mock("@repo/observability/log", () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    flush: vi.fn(async () => undefined),
  },
}));

vi.mock("@/app/desktop/transcripts/backfill-service", () => ({
  transcriptBackfillService: {
    runBackfill: mockRunBackfill,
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

import { GET } from "@/app/cron/backfill-orphan-transcripts/route";

function makeRequest(token = "test-cron-secret"): Request {
  return new Request("http://localhost/api/cron/backfill-orphan-transcripts", {
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
  });
}

const cleanResult = {
  summary: "Re-linked 3 orphaned transcript(s); 1 awaiting session metadata",
  linked: 3,
  unresolved: 1,
  exitCode: 0 as const,
};

const failedResult = {
  summary: "Orphan transcript backfill failed: boom",
  linked: 0,
  unresolved: 0,
  exitCode: 1 as const,
};

describe("GET /api/cron/backfill-orphan-transcripts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "test-cron-secret";
  });

  afterEach(() => {
    delete process.env.CRON_SECRET;
  });

  it("(a) exitCode 0 returns 200 and does not alert", async () => {
    mockRunBackfill.mockResolvedValue(cleanResult);

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    expect(mockNotifySlack).not.toHaveBeenCalled();
  });

  it("(b) exitCode 1 returns 500 and alerts with the route identifier", async () => {
    mockRunBackfill.mockResolvedValue(failedResult);

    const response = await GET(makeRequest());

    expect(response.status).toBe(500);
    expect(mockNotifySlack).toHaveBeenCalledOnce();
    expect(mockNotifySlack).toHaveBeenCalledWith(
      expect.objectContaining({ route: "backfill-orphan-transcripts:daily" })
    );
  });

  it("(c) a rejecting notifySlack still yields a 500", async () => {
    mockRunBackfill.mockResolvedValue(failedResult);
    mockNotifySlack.mockRejectedValueOnce(new Error("slack down"));

    const response = await GET(makeRequest());

    expect(response.status).toBe(500);
  });

  it("(d) rejects an invalid CRON_SECRET before sweeping", async () => {
    const response = await GET(makeRequest("wrong-secret"));

    expect(response.status).toBe(401);
    expect(mockRunBackfill).not.toHaveBeenCalled();
  });
});
