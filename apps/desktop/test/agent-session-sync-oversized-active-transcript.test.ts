import assert from "node:assert/strict";
import { afterEach, describe, it } from "vitest";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import {
  pumpUntil,
  type SentSession,
  startService,
  stopRunningServices,
  TARGET_A,
  withRevision,
} from "./agent-session-startup-catch-up-fixtures.js";
import {
  makeOversizedSession,
  pumpSyncDrainTurn,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource } from "./fake-sync-source.js";

const FIRST_REVISION_AT = "2026-11-16T10:00:00.000Z";
const SECOND_REVISION_AT = "2026-11-16T10:01:00.000Z";

afterEach(() => {
  stopRunningServices();
});

describe("ISS-14255: an oversized active transcript changing during import and chunked sync", () => {
  it("settles the startup unit on the final chunk, re-queues on the re-stamp, delivers the later sealed revision, and never sends a sentinel", async () => {
    const source = new FakeSyncSource([
      oversized(FIRST_REVISION_AT, DATA_REVISION_IMPORT_PENDING),
    ]);
    const sent: SentSession[] = [];
    let restampedMidChunks = false;
    const service = startService(
      source,
      () => TARGET_A,
      (batch) => {
        sent.push(...batch.sessions);
        if (!restampedMidChunks) {
          restampedMidChunks = true;
          source.upsert(
            oversized(SECOND_REVISION_AT, DATA_REVISION_IMPORT_PENDING)
          );
        }
        return Promise.resolve({ accepted: true });
      }
    );

    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp !== undefined,
      "the first pass takes the startup unit"
    );
    assert.equal(sent.length, 0, "the mid-import row is held");

    source.upsert(oversized(FIRST_REVISION_AT, effectiveDataRevision()));
    service.noteSessionSealed("big");
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "the final chunk's ack settles the startup unit"
    );
    const firstSet = chunksAt(sent, FIRST_REVISION_AT);
    assert.ok(firstSet.length >= 2, "the session shipped as a chunk set");
    assert.equal(
      sent.length,
      firstSet.length,
      "only the sealed snapshot shipped"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 1,
      deliveredSessions: 1,
      complete: true,
    });

    service.notifyLocalSessionActivity();
    await pumpUntil(
      () => service.getSyncProgress().caughtUp === false,
      "the re-stamp re-queues the session"
    );
    await settleTurns();
    assert.equal(chunksAt(sent, SECOND_REVISION_AT).length, 0);
    assert.equal(service.getSyncProgress().startupCatchUp?.complete, true);

    source.upsert(oversized(SECOND_REVISION_AT, effectiveDataRevision()));
    service.noteSessionSealed("big");
    await pumpUntil(
      () =>
        chunksAt(sent, SECOND_REVISION_AT).length === firstSet.length &&
        service.getSyncProgress().caughtUp,
      "the later sealed revision is delivered"
    );
    assert.equal(service.getSyncProgress().startupCatchUp?.complete, true);

    for (const chunk of sent) {
      assert.equal(chunk.externalSessionId, "big");
      assert.ok(
        typeof chunk.dataRevision === "number" && chunk.dataRevision >= 1,
        `chunk at ${chunk.updatedAt} carried revision ${chunk.dataRevision}`
      );
    }
  });
});

function oversized(updatedAt: string, dataRevision: number) {
  return withRevision(
    { ...makeOversizedSession("big"), updatedAt },
    dataRevision
  );
}

function chunksAt(sent: readonly SentSession[], updatedAt: string) {
  return sent.filter((chunk) => chunk.updatedAt === updatedAt);
}

async function settleTurns(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await pumpSyncDrainTurn();
  }
}
