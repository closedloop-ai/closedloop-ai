import type { TransactionClient } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stampIngestSyncWatermark } from "./ingest-sync-stamp";

const NOW = new Date("2026-07-31T12:00:00.000Z");
const COMPUTE_TARGET_ID = "target-stamp-1";

const computeTargetUpdateMany = vi.fn();

function buildTx(): TransactionClient {
  return {
    computeTarget: { updateMany: computeTargetUpdateMany },
  } as unknown as TransactionClient;
}

beforeEach(() => {
  vi.clearAllMocks();
  computeTargetUpdateMany.mockResolvedValue({ count: 1 });
});

describe("stampIngestSyncWatermark", () => {
  it("advances the watermark when at least one session persisted", async () => {
    await stampIngestSyncWatermark(buildTx(), {
      computeTargetId: COMPUTE_TARGET_ID,
      persistedSessionCount: 3,
      syncTimestamp: NOW,
    });

    expect(computeTargetUpdateMany).toHaveBeenCalledTimes(2);
    expect(computeTargetUpdateMany).toHaveBeenNthCalledWith(1, {
      where: {
        id: COMPUTE_TARGET_ID,
        OR: [
          { lastAgentSessionSyncAttemptAt: null },
          { lastAgentSessionSyncAttemptAt: { lt: NOW } },
        ],
      },
      data: { lastAgentSessionSyncAttemptAt: NOW },
    });
    expect(computeTargetUpdateMany).toHaveBeenNthCalledWith(2, {
      where: {
        id: COMPUTE_TARGET_ID,
        OR: [
          { lastAgentSessionSyncAt: null },
          { lastAgentSessionSyncAt: { lt: NOW } },
        ],
      },
      data: { lastAgentSessionSyncAt: NOW },
    });
  });

  it("does NOT advance the LANDED-DATA watermark for an empty batch (persisted count 0)", async () => {
    await stampIngestSyncWatermark(buildTx(), {
      computeTargetId: COMPUTE_TARGET_ID,
      persistedSessionCount: 0,
      syncTimestamp: NOW,
    });

    expect(computeTargetUpdateMany).toHaveBeenCalledTimes(1);
    expect(computeTargetUpdateMany).toHaveBeenCalledWith({
      where: {
        id: COMPUTE_TARGET_ID,
        OR: [
          { lastAgentSessionSyncAttemptAt: null },
          { lastAgentSessionSyncAttemptAt: { lt: NOW } },
        ],
      },
      data: { lastAgentSessionSyncAttemptAt: NOW },
    });
    const [[args]] = computeTargetUpdateMany.mock.calls;
    expect(args.data).not.toHaveProperty("lastAgentSessionSyncAt");
  });

  it("resolves without throwing on an empty batch — the older-Desktop resync contract", async () => {
    await expect(
      stampIngestSyncWatermark(buildTx(), {
        computeTargetId: COMPUTE_TARGET_ID,
        persistedSessionCount: 0,
        syncTimestamp: NOW,
      })
    ).resolves.toBeUndefined();
  });

  it("does NOT advance the LANDED-DATA watermark for a defensively-negative persisted count", async () => {
    await stampIngestSyncWatermark(buildTx(), {
      computeTargetId: COMPUTE_TARGET_ID,
      persistedSessionCount: -1,
      syncTimestamp: NOW,
    });

    expect(computeTargetUpdateMany).toHaveBeenCalledWith({
      where: {
        id: COMPUTE_TARGET_ID,
        OR: [
          { lastAgentSessionSyncAttemptAt: null },
          { lastAgentSessionSyncAttemptAt: { lt: NOW } },
        ],
      },
      data: { lastAgentSessionSyncAttemptAt: NOW },
    });
  });
});
