import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockRunDailySweep, mockNotifySlack, mockBuildCorrelationId } =
  vi.hoisted(() => ({
    mockRunDailySweep: vi.fn(),
    mockNotifySlack: vi.fn(async () => undefined),
    mockBuildCorrelationId: vi.fn(() => "ts=2026-01-01T00:00:00.000Z"),
  }));

vi.mock("@repo/observability/log", () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    flush: vi.fn(async () => undefined),
  },
}));

vi.mock("@/app/preview-schemas/service", () => ({
  previewSchemaCleanupService: {
    runDailySweep: mockRunDailySweep,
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

import type { CategoryCounters } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { makeCounters as makeZeroedCounters } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { GET } from "@/app/cron/cleanup-preview-schemas/route";

function makeRequest(token = "test-cron-secret"): Request {
  return new Request("http://localhost/api/cron/cleanup-preview-schemas", {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });
}

function makeCounters(
  overrides: Partial<CategoryCounters> = {}
): CategoryCounters {
  return { ...makeZeroedCounters(), ...overrides };
}

describe("GET /api/cron/cleanup-preview-schemas — alert integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "test-cron-secret";
  });

  afterEach(() => {
    delete process.env.CRON_SECRET;
  });

  it("(a) exitCode: 1 triggers notifySlack with route 'cleanup-preview-schemas:daily' and forwards counters", async () => {
    const counters = makeCounters({
      "ttl-expired": { kept: 0, dropped: 0, errored: 1 },
    });
    mockRunDailySweep.mockResolvedValue({
      summary: "ttl-expired[dropped=0 kept=0 errored=1]",
      counters,
      exitCode: 1,
    });

    const response = await GET(makeRequest());

    expect(response.status).toBe(500);
    expect(mockNotifySlack).toHaveBeenCalledOnce();
    expect(mockNotifySlack).toHaveBeenCalledWith(
      expect.objectContaining({
        route: "cleanup-preview-schemas:daily",
        counters,
      })
    );
  });

  it("(b) a registry-read failure (exitCode: 1) triggers notifySlack", async () => {
    const counters = makeCounters({ registryReadErrored: 2 });
    mockRunDailySweep.mockResolvedValue({
      summary: "registry-read[errored=2]",
      counters,
      exitCode: 1,
    });

    const response = await GET(makeRequest());

    expect(response.status).toBe(500);
    expect(mockNotifySlack).toHaveBeenCalledOnce();
    expect(mockNotifySlack).toHaveBeenCalledWith(
      expect.objectContaining({
        route: "cleanup-preview-schemas:daily",
        counters,
      })
    );
  });

  it("(c) exitCode: 0 (clean sweep) does NOT trigger notifySlack", async () => {
    mockRunDailySweep.mockResolvedValue({
      summary:
        "ttl-expired[dropped=2 kept=3 errored=0] orphan[dropped=1 kept=0 errored=0]",
      counters: makeCounters({
        "ttl-expired": { kept: 3, dropped: 2, errored: 0 },
        orphan: { kept: 0, dropped: 1, errored: 0 },
      }),
      exitCode: 0,
    });

    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    expect(mockNotifySlack).not.toHaveBeenCalled();
  });

  it("(d) Slack-never-throws guarantee: notifySlack rejecting does not prevent 500 response on exitCode 1", async () => {
    mockRunDailySweep.mockResolvedValue({
      summary: "sweep failed",
      counters: makeCounters({
        "ttl-expired": { kept: 0, dropped: 0, errored: 1 },
      }),
      exitCode: 1,
    });
    mockNotifySlack.mockRejectedValue(new Error("Slack network error"));

    const response = await GET(makeRequest());

    expect(mockNotifySlack).toHaveBeenCalledOnce();
    expect(response.status).toBe(500);
  });
});
