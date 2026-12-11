import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import type { TranscriptSyncStore } from "../src/main/database/transcript-sync-store.js";
import { TranscriptArchiveOwedCause } from "../src/main/transcript-sync/transcript-archive-owed.js";
import { createTranscriptSyncExecutor } from "../src/main/transcript-sync/transcript-sync-executor.js";
import type { TranscriptSyncService } from "../src/main/transcript-sync/transcript-sync-service.js";
import {
  TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX,
  TRANSCRIPT_SYNC_MAX_FILE_BYTES,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import { prepareRedactedTranscriptUploadWindow } from "../src/main/transcript-sync/transcript-upload-window.js";
import { TranscriptSyncStatus } from "../src/shared/transcript-sync-status-contract.js";
import {
  answerSkipsUploaded,
  archiveRowFor,
  archivingClient,
  BEFORE_LINE,
  COMPUTE_TARGET,
  type OpenedStore,
  offsetZeroSweepService,
  oversizedLine,
  type SweepOverrides,
  withRestartableStore,
} from "./helpers/iss14763-archive-fixtures.js";
import {
  NOW,
  type RecordingClient,
  withTempTranscript,
} from "./helpers/transcript-sync-executor-fixtures.js";
import { observeInput, T0 } from "./helpers/transcript-sync-store-fixtures.js";

const OVER_FILE_CAP_BYTES = TRANSCRIPT_SYNC_MAX_FILE_BYTES + 1;
/** Lets a row left on the retry ladder be listed by the next automatic pass. */
const BACKOFF_ELAPSED_SQL = `UPDATE transcript_sync_state SET next_attempt_at = '${T0}' WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
const LINE_OVER_CAP_ERROR =
  "redacted transcript line exceeds maximum byte length";

/**
 * `observedSize` is the size the row's last observation recorded; the
 * executor's cap gate always stats {@link OVER_FILE_CAP_BYTES}.
 */
type CappedRowOptions = {
  observedSize?: number;
  overrides?: SweepOverrides;
};

type CappedRow = {
  store: TranscriptSyncStore;
  prisma: DesktopPrisma;
  db: OpenedStore["db"];
  client: RecordingClient;
  service: TranscriptSyncService;
};

describe("ISS-14763 a force-archive of a transcript whose file holds a line over the redaction ceiling", () => {
  test("force-archives a transcript with an oversized line after a whole-file-cap skip", async () => {
    await withRowDeadOnFileCap(async ({ prisma, service, client }) => {
      const result = await service.forceSyncOversized("sess-1", "main");

      assert.deepEqual(result, { kind: "uploaded", caughtUp: true });
      const forced = await archiveRowFor(prisma, "sess-1");
      assert.equal(forced.status, TranscriptSyncStatus.Idle);
      assert.equal(forced.archive_owed_cause, null);
      assert.equal(client.puts.length, 1);
      assert.equal(
        client.puts[0].body.toString("utf8"),
        BEFORE_LINE + oversizedLine()
      );
    });
  });

  test("force-archives an oversized line when the source grew after observation", async () => {
    await withRowDeadOnFileCap(
      async ({ prisma, service }) => {
        assert.deepEqual(await service.forceSyncOversized("sess-1", "main"), {
          kind: "uploaded",
          caughtUp: true,
        });
        assert.equal(
          Number(await lastSizeOf(prisma)),
          TRANSCRIPT_SYNC_MAX_FILE_BYTES
        );
      },
      {
        observedSize: TRANSCRIPT_SYNC_MAX_FILE_BYTES,
        overrides: {
          statFile: () =>
            Promise.resolve({ size: OVER_FILE_CAP_BYTES, mtimeMs: 1000 }),
        },
      }
    );
  });

  test("PLN-2317 AC-4 the automatic pass after a legacy failure keeps line_over_cap on the whole-file cap, and the next click still reaches the row", async () => {
    await withRowDeadOnFileCap(async ({ prisma, db, service, store }) => {
      await seedLegacyLineFailure(store);
      await db.exec(BACKOFF_ELAPSED_SQL);

      await service.drainOnce();

      const afterAutomaticPass = await archiveRowFor(prisma, "sess-1");
      assert.equal(
        afterAutomaticPass.archive_owed_cause,
        TranscriptArchiveOwedCause.LineOverCap,
        "the automatic pass does not settle the row with the cause cleared"
      );
      const afterPass = await service.forceSyncOversized("sess-1", "main");
      assert.equal(
        afterPass.kind,
        "uploaded",
        `a click after the automatic pass reaches the row: ${JSON.stringify(afterPass)}`
      );
    });
  });

  test("PLN-2317 AC-4 an uploaded answer on the automatic pass after a legacy failure settles the row cloudUploaded, since the cloud holds the transcript", async () => {
    await withRowDeadOnFileCap(
      async ({ prisma, db, client, service, store }) => {
        await seedLegacyLineFailure(store);
        answerSkipsUploaded(client);
        await db.exec(BACKOFF_ELAPSED_SQL);

        await service.drainOnce();

        const afterAutomaticPass = await archiveRowFor(prisma, "sess-1");
        assert.equal(afterAutomaticPass.status, TranscriptSyncStatus.Idle);
        assert.equal(afterAutomaticPass.cloud_uploaded_at, NOW);
        assert.equal(afterAutomaticPass.archive_owed_cause, null);
      }
    );
  });

  test("PLN-2317 AC-4 a click does not revive a line_over_cap failure under the whole-file cap or past offset 0", async () => {
    await withRowDeadOnFileCap(async ({ store, prisma, db, service }) => {
      await store.observe(
        observeInput({
          externalSessionId: "under-cap",
          size: TRANSCRIPT_SYNC_MAX_FILE_BYTES,
        })
      );
      await store.observe(
        observeInput({
          externalSessionId: "past-zero",
          size: OVER_FILE_CAP_BYTES,
        })
      );
      for (const externalSessionId of ["under-cap", "past-zero"]) {
        await store.recordFailure({
          externalSessionId,
          fileKey: "main",
          retryCount: 2,
          missingSourceCount: 0,
          dead: false,
          terminalSkipReason: null,
          terminalSkipComputeTargetId: null,
          lastError: LINE_OVER_CAP_ERROR,
          laneStalledSince: null,
          nextAttemptAt: null,
          archiveOwedCause: TranscriptArchiveOwedCause.LineOverCap,
          now: T0,
        });
      }
      await db.exec(
        "UPDATE transcript_sync_state SET synced_byte_offset = 128 WHERE external_session_id = 'past-zero'"
      );

      for (const externalSessionId of ["under-cap", "past-zero"]) {
        const result = await service.forceSyncOversized(
          externalSessionId,
          "main"
        );
        assert.equal(result.kind, "notFound", externalSessionId);
        const left = await store.get(externalSessionId, "main");
        assert.equal(left?.status, TranscriptSyncStatus.Failed);
        assert.equal(
          left?.retryCount,
          2,
          `${externalSessionId} keeps its rung`
        );
      }
      const capped = await archiveRowFor(prisma, "sess-1");
      assert.equal(capped.status, TranscriptSyncStatus.Dead);
    });
  });
});

/**
 * A real store holding `sess-1` dead on the whole-file cap at offset 0, whose
 * file holds a line one byte over the redaction ceiling.
 */
async function withRowDeadOnFileCap(
  run: (row: CappedRow) => Promise<void>,
  { observedSize = OVER_FILE_CAP_BYTES, overrides = {} }: CappedRowOptions = {}
): Promise<void> {
  const content = `${BEFORE_LINE}${oversizedLine()}`;
  await withTempTranscript(
    "force-line-over-cap.jsonl",
    content,
    async (sourcePath) => {
      await withRestartableStore(async (open) => {
        const { store, prisma, db } = await open();
        const client = archivingClient();
        const executor = createTranscriptSyncExecutor({
          store,
          client,
          getComputeTargetId: () => COMPUTE_TARGET,
          now: () => NOW,
          statFile: () =>
            Promise.resolve({ size: OVER_FILE_CAP_BYTES, mtimeMs: 1000 }),
          prepareUploadWindow: (filePath, _size, signal, onStreaming) => {
            return prepareRedactedTranscriptUploadWindow(
              filePath,
              Buffer.byteLength(content),
              signal,
              onStreaming
            );
          },
        });
        const service = offsetZeroSweepService(store, executor, overrides);
        await store.observe(observeInput({ sourcePath, size: observedSize }));

        await service.drainOnce();

        const capped = await store.get("sess-1", "main");
        const deadOnFileCap =
          capped?.status === TranscriptSyncStatus.Dead &&
          capped.lastError?.startsWith(
            TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX
          ) === true &&
          capped.syncedByteOffset === 0;
        if (!deadOnFileCap) {
          throw new Error(
            `precondition: the automatic lane dead-letters the row on the whole-file cap at offset 0, got ${JSON.stringify(capped)}`
          );
        }
        await run({ store, prisma, db, client, service });
      });
    }
  );
}

async function lastSizeOf(prisma: DesktopPrisma): Promise<number | bigint> {
  const [row] = await prisma.client.$queryRawUnsafe<
    { last_size: number | bigint }[]
  >(
    "SELECT last_size FROM transcript_sync_state WHERE external_session_id = 'sess-1' AND file_key = 'main'"
  );
  if (!row) {
    throw new Error("precondition: the sess-1 row exists");
  }
  return row.last_size;
}

function seedLegacyLineFailure(store: TranscriptSyncStore): Promise<void> {
  return store.recordFailure({
    externalSessionId: "sess-1",
    fileKey: "main",
    retryCount: 2,
    missingSourceCount: 0,
    dead: false,
    terminalSkipReason: null,
    terminalSkipComputeTargetId: null,
    lastError: LINE_OVER_CAP_ERROR,
    laneStalledSince: null,
    nextAttemptAt: null,
    archiveOwedCause: TranscriptArchiveOwedCause.LineOverCap,
    now: T0,
  });
}
