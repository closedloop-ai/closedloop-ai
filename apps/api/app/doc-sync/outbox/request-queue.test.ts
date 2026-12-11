import { describe, expect, it } from "vitest";
import {
  DOC_SYNC_REQUEST_BASE_BACKOFF_MS,
  DOC_SYNC_REQUEST_MAX_BACKOFF_MS,
  docSyncRequestBackoffMs,
} from "./request-queue";

describe("docSyncRequestBackoffMs (PLN-2187 T-4.1, PLN-2245 AC-012)", () => {
  it.each([
    [5, 32 * DOC_SYNC_REQUEST_BASE_BACKOFF_MS],
    [6, DOC_SYNC_REQUEST_MAX_BACKOFF_MS],
  ])("waits 1 min × 2^%i, capped at 1 h", (attempts, expected) => {
    expect(docSyncRequestBackoffMs(attempts)).toBe(expected);
  });
});
