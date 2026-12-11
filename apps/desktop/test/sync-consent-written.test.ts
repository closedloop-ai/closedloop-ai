import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { afterSyncConsentWritten } from "../src/main/ipc/sync-consent-written.js";
import type { TranscriptSyncService } from "../src/main/transcript-sync/transcript-sync-service.js";

describe("after a consent write", () => {
  it("wakes the write lanes and the transcript sweep", () => {
    const calls: string[] = [];
    const transcriptSync = {
      noteLaneRecoverySignal: () => {
        calls.push("recovery");
      },
      sweepOnce: () => {
        calls.push("sweep");
        return Promise.resolve();
      },
    } as unknown as TranscriptSyncService;

    afterSyncConsentWritten({
      transcriptSync,
      refreshSyncWriteLanes: () => {
        calls.push("lanes");
      },
    });

    assert.deepEqual(calls, ["recovery", "sweep", "lanes"]);
  });

  it("still wakes the write lanes when no transcript lane exists", () => {
    let refreshed = 0;
    afterSyncConsentWritten({
      transcriptSync: null,
      refreshSyncWriteLanes: () => {
        refreshed += 1;
      },
    });
    assert.equal(refreshed, 1);
  });
});
