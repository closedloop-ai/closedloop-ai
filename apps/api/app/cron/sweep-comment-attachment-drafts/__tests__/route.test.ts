import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  deleteObjects: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: <T>(fn: (db: unknown) => T): T => fn({ $queryRaw: mocks.queryRaw }),
}));

vi.mock("@repo/aws", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  deleteObjects: mocks.deleteObjects,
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

import {
  COMMENT_DRAFT_SWEEP_BATCH_SIZE,
  COMMENT_DRAFT_SWEEP_MAX_BATCHES,
  sweepExpiredCommentDraftAttachments,
} from "@/app/comments/service/comment-draft-attachment-sweep";
import { GET } from "../route";

const CRON_SECRET = "test-cron-secret";
const NOW = "2026-11-29T12:00:00.000Z";
const CUTOFF = "2026-11-28T12:00:00.000Z";
const BUCKET = "files";

function request(authorization?: string): Request {
  return new Request("https://api.test/cron/sweep-comment-attachment-drafts", {
    headers: authorization ? { authorization } : {},
  });
}

function deleted(count: number, organizationId = "org-1") {
  return Array.from({ length: count }, (_, index) => ({
    bucket: BUCKET,
    key: `comment-attachments/${organizationId}/drafts/${index}`,
    organizationId,
  }));
}

function cutoffsBound(): unknown[] {
  return mocks.queryRaw.mock.calls.map(([sql]) =>
    (sql as { values: unknown[] }).values.find((value) => value instanceof Date)
  );
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", CRON_SECRET);
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  mocks.deleteObjects.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("GET /cron/sweep-comment-attachment-drafts", () => {
  it.each([
    ["a wrong", "Bearer wrong-secret"],
    ["a missing", undefined],
  ])("rejects %s cron secret and never deletes", async (_, header) => {
    const response = await GET(request(header));

    expect(response.status).toBe(401);
    expect(mocks.queryRaw).not.toHaveBeenCalled();
  });

  it("deletes drafts created before the 24-hour TTL, then their objects", async () => {
    mocks.queryRaw.mockResolvedValueOnce(deleted(2));

    const response = await GET(request(`Bearer ${CRON_SECRET}`));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(
      `OK: deleted 2 draft(s) created before ${CUTOFF}`
    );
    expect(cutoffsBound()).toEqual([new Date(CUTOFF)]);
    expect(mocks.deleteObjects).toHaveBeenCalledWith(
      deleted(2).map(({ key }) => key),
      BUCKET
    );
  });

  it("moves its cutoff with the clock, one millisecond at a time", async () => {
    mocks.queryRaw.mockResolvedValue([]);
    await GET(request(`Bearer ${CRON_SECRET}`));
    vi.setSystemTime(new Date(Date.parse(NOW) + 1));

    await GET(request(`Bearer ${CRON_SECRET}`));

    expect(cutoffsBound()).toEqual([
      new Date(CUTOFF),
      new Date(Date.parse(CUTOFF) + 1),
    ]);
  });

  it("runs another batch only while a batch comes back full", async () => {
    mocks.queryRaw
      .mockResolvedValueOnce(deleted(COMMENT_DRAFT_SWEEP_BATCH_SIZE))
      .mockResolvedValueOnce(deleted(1));

    const response = await GET(request(`Bearer ${CRON_SECRET}`));

    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
    expect(await response.text()).toBe(
      `OK: deleted ${COMMENT_DRAFT_SWEEP_BATCH_SIZE + 1} draft(s) created before ${CUTOFF}`
    );
  });

  it("stops at its batch cap and reports the run truncated", async () => {
    mocks.queryRaw.mockResolvedValue(deleted(COMMENT_DRAFT_SWEEP_BATCH_SIZE));

    const result = await sweepExpiredCommentDraftAttachments();

    expect(mocks.queryRaw).toHaveBeenCalledTimes(
      COMMENT_DRAFT_SWEEP_MAX_BATCHES
    );
    expect(result).toEqual({
      deleted: COMMENT_DRAFT_SWEEP_BATCH_SIZE * COMMENT_DRAFT_SWEEP_MAX_BATCHES,
      cutoff: CUTOFF,
      truncated: true,
    });
  });

  it("deletes no object when no row was deleted", async () => {
    mocks.queryRaw.mockResolvedValueOnce([]);

    await GET(request(`Bearer ${CRON_SECRET}`));

    expect(mocks.deleteObjects).not.toHaveBeenCalled();
  });

  it("answers 500 when the delete fails, so the cron failure alert fires", async () => {
    mocks.queryRaw.mockRejectedValue(new Error("db down"));

    const response = await GET(request(`Bearer ${CRON_SECRET}`));

    expect(response.status).toBe(500);
  });
});
