import assert from "node:assert/strict";
import { afterEach, describe, it } from "vitest";
import { SENTINEL_REVISION_BACKOFF_MS } from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import {
  everyRevisionSealed,
  pumpUntil,
  recordSends,
  type SentSession,
  sealSession,
  sentIds,
  startService,
  stopRunningServices,
  TARGET_A,
  withRevision,
} from "./agent-session-startup-catch-up-fixtures.js";
import { runWithMockedNow } from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const HOT_UPDATED_AT = "2026-11-16T10:01:00.000Z";

afterEach(() => {
  stopRunningServices();
});

class SealDuringReadSource extends FakeSyncSource {
  onRead: (() => void) | null = null;

  override loadSyncedSessions(ids: string[]) {
    const read = super.loadSyncedSessions(ids);
    const hook = this.onRead;
    if (hook !== null && ids.includes("hot")) {
      this.onRead = null;
      hook();
    }
    return read;
  }
}

describe("ISS-14255 stale-read guard, through the real service", () => {
  it("a defer from a pass admitted no later than the seal release is lifted and not counted as ongoing", async () => {
    await runWithMockedNow(async (clock) => {
      const source = new SealDuringReadSource([
        makeSyncedSession("quiet", "2026-11-16T10:00:00.000Z"),
        withRevision(
          makeSyncedSession("hot", HOT_UPDATED_AT),
          DATA_REVISION_IMPORT_PENDING
        ),
      ]);
      const sent: SentSession[] = [];
      const service = startService(source, () => TARGET_A, recordSends(sent));
      await pumpUntil(
        () => service.getSyncProgress().startupCatchUp?.deliveredSessions === 1,
        "the quiet session delivers while the hot one is parked"
      );

      let releasedDuringRead = false;
      source.onRead = () => {
        sealSession(source, "hot", HOT_UPDATED_AT);
        service.noteSessionSealed("hot");
        releasedDuringRead = true;
      };
      clock.advance(SENTINEL_REVISION_BACKOFF_MS + 1);
      service.notifyLocalSessionActivity();
      await pumpUntil(
        () => sentIds(sent).includes("hot"),
        "the follow-up pass reads the sealed row and delivers it"
      );
      assert.ok(releasedDuringRead, "the seal landed during the stale read");

      await pumpUntil(
        () => service.getSyncProgress().startupCatchUp?.complete === true,
        "the startup unit completes"
      );
      assert.deepEqual(service.getSyncProgress().startupCatchUp, {
        totalSessions: 2,
        deliveredSessions: 2,
        complete: true,
      });
      assert.ok(everyRevisionSealed(sent), "no payload carried a sentinel");
    });
  });
});
