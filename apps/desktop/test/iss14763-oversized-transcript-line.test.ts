import assert from "node:assert/strict";
import {
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { describe, test } from "vitest";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import type { TranscriptSyncStore } from "../src/main/database/transcript-sync-store.js";
import { TranscriptArchiveOwedCause } from "../src/main/transcript-sync/transcript-archive-owed.js";
import {
  redactedArchiveCursorTargetId,
  TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX,
  TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import { TranscriptSyncStatus } from "../src/shared/transcript-sync-status-contract.js";
import {
  archiveRowFor,
  archivingClient,
  BEFORE_LINE,
  COMPUTE_TARGET,
  executorFor,
  LATER,
  type OpenedStore,
  OTHER_TARGET,
  offsetZeroSweepService,
  oversizedLine,
  REARM_MIGRATION_SQL,
  uploadedAnswerClient,
  withRestartableStore,
} from "./helpers/iss14763-archive-fixtures.js";
import {
  type RecordingClient,
  withTempTranscript,
} from "./helpers/transcript-sync-executor-fixtures.js";
import {
  failAfterTranscriptPlan,
  fakeExecutor,
  fakeStore,
  makeService,
  fingerprint as serviceFingerprint,
} from "./helpers/transcript-sync-fixtures.js";
import { observeInput, T0 } from "./helpers/transcript-sync-store-fixtures.js";

const AFTER_LINE = `${JSON.stringify({ type: "assistant", marker: "after-oversized-line" })}\n`;
/** The reason desktop builds before this fix wrote (`handleRedactedLineTooLong`). */
const PRE_UPGRADE_LINE_DEAD_REASON =
  "skipped: redacted transcript line exceeds maximum byte length (JSONL transcript line exceeds maximum byte length)";
/** SES-107570's archive in production: the verified offset the cloud holds. */
const CLOUD_ARCHIVED_BYTES = 25_553_760;
/** Ottilie's local rollout, about 42.3 MB. */
const LOCAL_FILE_BYTES = 42_300_000;
const PLAIN_CONTENT = `${BEFORE_LINE}${AFTER_LINE}`;
/** The row one failure short of the end of its retry ladder. */
const LAST_LADDER_ATTEMPT_SQL = `UPDATE transcript_sync_state SET retry_count = ${TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES - 1} WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
/** The row two failures short of the end of its retry ladder. */
const SECOND_TO_LAST_LADDER_ATTEMPT_SQL = `UPDATE transcript_sync_state SET retry_count = ${TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES - 2} WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
/** The failed row's retry backoff has run out. */
const BACKOFF_ELAPSED_SQL = `UPDATE transcript_sync_state SET next_attempt_at = '${T0}' WHERE external_session_id = 'sess-1' AND file_key = 'main'`;

type ArchiveRow = {
  status: string;
  archive_owed_cause: string | null;
  archive_rearm_owed: number | boolean;
  cloud_uploaded_at: string | null;
  retry_count: number;
  next_attempt_at: string | null;
};

describe("Oversized-line upload and archive settle behavior", () => {
  test("uploads an oversized record and continues through the following record", async () => {
    await withTranscriptAndStore(async ({ store, prisma, sourcePath }) => {
      await seedVerifiedPrefix(store, sourcePath);
      const client = archivingClient();

      assert.deepEqual(
        await executorFor(store, client).syncFile(await row(store)),
        {
          kind: "uploaded",
          caughtUp: true,
        }
      );
      assert.equal(client.puts.length, 1);
      assert.equal(client.puts[0].body.toString("utf8"), fileContent());
      assert.deepEqual(client.skipRequests, []);
      const settled = await archiveRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Idle);
      assert.equal(settled.archive_owed_cause, null);
    });
  });

  test("PLN-2317 AC-3 an upload past a verified archive that runs out its retry ladder dead-letters with the cause when the cloud answers uploaded", async () => {
    const executor = fakeExecutor({
      syncFile: failAfterTranscriptPlan(new Error("still failing")),
      skipAck: true,
      skipStatus: TranscriptUploadStatus.Uploaded,
    });
    const store = fakeStore([
      serviceFingerprint({
        retryCount: TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES - 1,
        syncedByteOffset: CLOUD_ARCHIVED_BYTES,
        syncedComputeTargetId: redactedArchiveCursorTargetId(COMPUTE_TARGET),
      }),
    ]);
    const { service } = makeService({
      store,
      executor,
      getComputeTargetId: () => COMPUTE_TARGET,
    });

    await service.drainOnce();

    assert.deepEqual(store.cloudUploadedSettles, []);
    assert.equal(store.failures.length, 1);
    assert.equal(store.failures[0]?.dead, true);
    assert.equal(
      store.failures[0]?.archiveOwedCause,
      TranscriptArchiveOwedCause.BehindVerifiedArchive
    );
    assert.equal(
      store.failures[0]?.terminalSkipComputeTargetId,
      COMPUTE_TARGET
    );
  });

  test("PLN-2317 AC-3 a cursor-0 row whose attempt the cloud asked for bytes dead-letters with the cause at the ladder's end when the cloud answers uploaded", async () => {
    await withPlainTranscriptAndStore(
      async ({ store, prisma, db, sourcePath }) => {
        await store.observe(
          observeInput({ sourcePath, size: Buffer.byteLength(PLAIN_CONTENT) })
        );
        await db.exec(LAST_LADDER_ATTEMPT_SQL);
        const client = uploadedAnswerClient();
        client.uploadPut = () => Promise.reject(new Error("upload failed"));

        await offsetZeroSweepService(
          store,
          executorFor(store, client)
        ).drainOnce();

        assert.equal(
          client.planRequests.length,
          1,
          "precondition: the cloud planned this attempt"
        );
        const settled = await archiveRow(prisma);
        assert.equal(settled.status, TranscriptSyncStatus.Dead);
        assert.equal(settled.cloud_uploaded_at, null);
        assert.equal(
          settled.archive_owed_cause,
          TranscriptArchiveOwedCause.BehindVerifiedArchive
        );
        assert.equal(client.skipRequests.length, 1);
      }
    );
  });

  test("PLN-2317 AC-3 a cursor-0 row whose attempt failed before the cloud asked for bytes is settled uploaded, not dead-lettered, when the cloud answers uploaded", async () => {
    await withPlainTranscriptAndStore(
      async ({ store, prisma, db, sourcePath }) => {
        await store.observe(
          observeInput({ sourcePath, size: Buffer.byteLength(PLAIN_CONTENT) })
        );
        await db.exec(LAST_LADDER_ATTEMPT_SQL);
        const client = uploadedAnswerClient();
        client.syncPlan = (request) => {
          client.planRequests.push(request);
          return Promise.reject(new Error("plan failed"));
        };

        await offsetZeroSweepService(
          store,
          executorFor(store, client)
        ).drainOnce();

        assert.equal(
          client.skipRequests.length,
          1,
          "precondition: the ladder's end asked the cloud"
        );
        const settled = await archiveRow(prisma);
        assert.notEqual(settled.status, TranscriptSyncStatus.Dead);
        assert.notEqual(settled.cloud_uploaded_at, null);
        assert.equal(settled.archive_owed_cause, null);
        assert.deepEqual(client.puts, []);
      }
    );
  });

  test("PLN-2317 AC-3 a cursor-0 row an earlier attempt was asked bytes for dead-letters with the cause when its last attempt fails before the plan", async () => {
    await withPlainTranscriptAndStore(
      async ({ store, prisma, db, sourcePath }) => {
        await store.observe(
          observeInput({ sourcePath, size: Buffer.byteLength(PLAIN_CONTENT) })
        );
        await db.exec(SECOND_TO_LAST_LADDER_ATTEMPT_SQL);
        await askedForBytesThenFailed(store, prisma);
        await db.exec(BACKOFF_ELAPSED_SQL);

        const last = await failsBeforePlan(store);

        assert.equal(last.skipRequests.length, 1, "the ladder's end asked");
        const settled = await archiveRow(prisma);
        assert.equal(settled.status, TranscriptSyncStatus.Dead);
        assert.equal(settled.cloud_uploaded_at, null);
        assert.equal(
          settled.archive_owed_cause,
          TranscriptArchiveOwedCause.BehindVerifiedArchive
        );
      }
    );
  });

  test("PLN-2317 AC-3 the evidence that the cloud was asked for bytes survives a restart before the last attempt", async () => {
    await withTempTranscript(
      "plain.jsonl",
      PLAIN_CONTENT,
      async (sourcePath) => {
        await withRestartableStore(async (open) => {
          const first = await open();
          await first.store.observe(
            observeInput({
              sourcePath,
              size: Buffer.byteLength(PLAIN_CONTENT),
            })
          );
          await first.db.exec(SECOND_TO_LAST_LADDER_ATTEMPT_SQL);
          await askedForBytesThenFailed(first.store, first.prisma);
          await first.db.exec(BACKOFF_ELAPSED_SQL);
          await first.close();

          const second = await open();
          await failsBeforePlan(second.store);

          const settled = await archiveRow(second.prisma);
          assert.equal(settled.status, TranscriptSyncStatus.Dead);
          assert.equal(settled.cloud_uploaded_at, null);
          assert.equal(
            settled.archive_owed_cause,
            TranscriptArchiveOwedCause.BehindVerifiedArchive
          );
        });
      }
    );
  });

  test("PLN-2317 AC-3 an uploaded answer whose verified cursor belongs to another compute target settles the row uploaded", async () => {
    const executor = fakeExecutor({
      syncFile: failAfterTranscriptPlan(new Error("still failing")),
      skipAck: true,
      skipStatus: TranscriptUploadStatus.Uploaded,
    });
    const store = fakeStore([
      serviceFingerprint({
        retryCount: TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES - 1,
        syncedByteOffset: CLOUD_ARCHIVED_BYTES,
        syncedComputeTargetId: redactedArchiveCursorTargetId(OTHER_TARGET),
      }),
    ]);
    const { service } = makeService({
      store,
      executor,
      getComputeTargetId: () => COMPUTE_TARGET,
    });

    await service.drainOnce();

    assert.deepEqual(store.cloudUploadedSettles, ["sess:main"]);
    assert.deepEqual(
      store.failures.filter((failure) => failure.dead),
      []
    );
  });

  test("PLN-2317 AC-3 the owed cause stays on a partial upload window and clears once an upload catches up", async () => {
    await withTranscriptAndStore(async ({ store, prisma, sourcePath }) => {
      await seedVerifiedPrefix(store, sourcePath);
      await store.markDead({
        ...preUpgradeLineDeath(COMPUTE_TARGET),
        archiveOwedCause: TranscriptArchiveOwedCause.LineOverCap,
      });
      await store.requeueOwedArchiveRearms({
        now: LATER,
        computeTargetId: COMPUTE_TARGET,
      });
      assert.equal(
        (await archiveRow(prisma)).archive_owed_cause,
        TranscriptArchiveOwedCause.LineOverCap,
        "precondition: the attempt recorded the cause"
      );

      await store.recordUploaded(uploadedWindow({ caughtUp: false }));
      assert.equal(
        (await archiveRow(prisma)).archive_owed_cause,
        TranscriptArchiveOwedCause.LineOverCap
      );

      await store.recordUploaded(uploadedWindow({ caughtUp: true }));
      assert.equal((await archiveRow(prisma)).archive_owed_cause, null);
    });
  });

  test("PLN-2317 AC-4 a row dead with the cause is queued again once its file changes", async () => {
    await withTranscriptAndStore(async ({ store, prisma, sourcePath }) => {
      await seedVerifiedPrefix(store, sourcePath);
      await store.markDead({
        ...preUpgradeLineDeath(COMPUTE_TARGET),
        archiveOwedCause: TranscriptArchiveOwedCause.LineOverCap,
      });

      await appendFile(sourcePath, AFTER_LINE);
      await store.observe(
        observeInput({
          sourcePath,
          size: fileBytes() + Buffer.byteLength(AFTER_LINE),
          mtimeMs: 2000,
        })
      );

      assert.equal(
        (await archiveRow(prisma)).status,
        TranscriptSyncStatus.Queued
      );
      assert.deepEqual(await readyKeys(store), ["sess-1:main"]);
    });
  });
});

describe("ISS-14763 rows an earlier build left stuck behind their archive re-arm once after the upgrade", () => {
  test("PLN-2317 AC-5 a row dead-lettered for the oversized line at offset 0 is queued again, once, with no file change", async () => {
    await withRestartableStore(async (open) => {
      const { store, prisma, db } = await open();
      await store.observe(observeInput());
      await store.markDead(preUpgradeLineDeath(COMPUTE_TARGET));
      assert.equal(
        (await row(store)).syncedByteOffset,
        0,
        "precondition: no verified archive, the offset-0 shape"
      );

      await db.exec(await readFile(REARM_MIGRATION_SQL, "utf8"));

      assert.equal(
        await store.requeueOwedArchiveRearms({
          now: LATER,
          computeTargetId: COMPUTE_TARGET,
        }),
        1
      );
      assert.deepEqual(await readyKeys(store, COMPUTE_TARGET), ["sess-1:main"]);
      assert.equal(
        (await archiveRow(prisma)).archive_owed_cause,
        TranscriptArchiveOwedCause.LineOverCap
      );
      assert.equal(
        await store.requeueOwedArchiveRearms({
          now: LATER,
          computeTargetId: COMPUTE_TARGET,
        }),
        0,
        "the re-arm is spent"
      );
    });
  });

  test("PLN-2317 AC-5 the production archives possibly behind (SES-107570's shape) are re-queued, while ISS-4815 offset-0 rows, whole-file-cap rows and another target's rows are left alone", async () => {
    await withRestartableStore(async (open) => {
      const { store, db } = await open();
      // Idle on the cloud's "verified archive exists" answer, cursor at the
      // archived size, local file larger: what SES-107570's row holds.
      await seedFrozenArchive(store, "frozen", COMPUTE_TARGET);
      // ISS-4815: a missing source the cloud already holds, cursor at 0.
      await store.observe(observeInput({ externalSessionId: "offset-zero" }));
      await store.markCloudUploaded("offset-zero", "main", T0, COMPUTE_TARGET);
      // The whole-file cap's own dead-letter.
      await store.observe(observeInput({ externalSessionId: "file-cap" }));
      await store.markDead({
        externalSessionId: "file-cap",
        fileKey: "main",
        reason: `${TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX}: 3000000000 bytes exceeds 2147483648-byte cap`,
        terminalSkipReason: TranscriptSkipReason.TooLarge,
        terminalSkipComputeTargetId: COMPUTE_TARGET,
        now: T0,
      });
      // Frozen under another account's compute target.
      await seedFrozenArchive(store, "other-target", OTHER_TARGET);

      await db.exec(await readFile(REARM_MIGRATION_SQL, "utf8"));
      const rearmed = await store.requeueOwedArchiveRearms({
        now: LATER,
        computeTargetId: COMPUTE_TARGET,
      });

      assert.equal(rearmed, 1);
      assert.deepEqual(await readyKeys(store), ["frozen:main"]);
      assert.equal(
        (await store.get("offset-zero", "main"))?.status,
        TranscriptSyncStatus.Idle
      );
      assert.equal(
        (await store.get("file-cap", "main"))?.status,
        TranscriptSyncStatus.Dead
      );
      assert.equal(
        (await store.get("other-target", "main"))?.status,
        TranscriptSyncStatus.Idle
      );
      assert.equal(
        await store.requeueOwedArchiveRearms({
          now: LATER,
          computeTargetId: OTHER_TARGET,
        }),
        1,
        "the other target's row stays owed until that target is current"
      );
    });
  });

  test("PLN-2317 AC-5 the one-shot re-arm survives a restart between the upgrade and the first sweep", async () => {
    await withRestartableStore(async (open) => {
      const first = await open();
      await seedFrozenArchive(first.store, "frozen", COMPUTE_TARGET);
      await first.db.exec(await readFile(REARM_MIGRATION_SQL, "utf8"));
      await first.close();

      const second = await open();
      assert.equal(
        await second.store.requeueOwedArchiveRearms({
          now: LATER,
          computeTargetId: COMPUTE_TARGET,
        }),
        1
      );
      assert.deepEqual(await readyKeys(second.store), ["frozen:main"]);
    });
  });

  test("an unchanged row re-arms only for its owning target and uploads the oversized record", async () => {
    await withTranscriptAndStore(async ({ store, prisma, sourcePath }) => {
      await seedVerifiedPrefix(store, sourcePath);
      await store.markDead(preUpgradeLineDeath(COMPUTE_TARGET));
      assert.equal(
        await store.requeueOwedArchiveRearms({
          now: LATER,
          computeTargetId: OTHER_TARGET,
        }),
        0
      );
      assert.equal(
        await store.requeueOwedArchiveRearms({
          now: LATER,
          computeTargetId: COMPUTE_TARGET,
        }),
        1
      );
      assert.equal(
        (await row(store)).syncedByteOffset,
        Buffer.byteLength(BEFORE_LINE)
      );
      const client = archivingClient();
      assert.deepEqual(
        await executorFor(store, client).syncFile(await row(store)),
        {
          kind: "uploaded",
          caughtUp: true,
        }
      );
      const settled = await archiveRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Idle);
      assert.equal(settled.archive_owed_cause, null);
      assert.equal(
        await store.requeueOwedArchiveRearms({
          now: LATER,
          computeTargetId: COMPUTE_TARGET,
        }),
        0
      );
      assert.deepEqual(await readyKeys(store), []);
    });
  });

  test("PLN-2317 AC-5 an offset-0 row settled cloudUploaded is re-queued once by the sweep when its source file exists and is non-empty, while a missing or empty source (ISS-4815) is left as it was", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss14763-offset0-"));
    try {
      const sources = {
        present: path.join(dir, "present.jsonl"),
        empty: path.join(dir, "empty.jsonl"),
        missing: path.join(dir, "missing.jsonl"),
      };
      await writeFile(sources.present, BEFORE_LINE);
      await writeFile(sources.empty, "");
      await withRestartableStore(async (open) => {
        const { store, prisma, db } = await open();
        for (const [externalSessionId, sourcePath] of Object.entries(sources)) {
          await store.observe(observeInput({ externalSessionId, sourcePath }));
          await store.markCloudUploaded(
            externalSessionId,
            "main",
            T0,
            COMPUTE_TARGET
          );
        }
        await db.exec(await readFile(REARM_MIGRATION_SQL, "utf8"));
        for (const key of Object.keys(sources)) {
          const seeded = await archiveRowFor(prisma, key);
          assert.equal(Number(seeded.synced_byte_offset), 0, `${key} offset`);
          assert.equal(seeded.status, TranscriptSyncStatus.Idle);
          assert.notEqual(seeded.cloud_uploaded_at, null);
        }
        const synced: string[] = [];
        const service = offsetZeroSweepService(
          store,
          fakeExecutor({
            syncFile: (fp) => {
              synced.push(fp.externalSessionId);
              return Promise.resolve({ kind: "noop" as const });
            },
          })
        );

        await service.sweepOnce();
        await service.sweepOnce();

        assert.deepEqual([...new Set(synced)], ["present"]);
        const present = await archiveRowFor(prisma, "present");
        assert.equal(present.cloud_uploaded_at, null);
        assert.equal(Number(present.archive_rearm_owed), 0);
        for (const key of ["empty", "missing"]) {
          const untouched = await archiveRowFor(prisma, key);
          assert.equal(untouched.status, TranscriptSyncStatus.Idle, key);
          assert.equal(untouched.cloud_uploaded_at, T0, key);
          assert.equal(Number(untouched.synced_byte_offset), 0, key);
          assert.equal(untouched.archive_owed_cause, null, key);
          assert.equal(
            Number(untouched.archive_rearm_owed),
            0,
            `${key}: the one-shot is spent, not retried every sweep`
          );
        }
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("PLN-2317 AC-5 an offset-0 row whose source stat fails with an error other than ENOENT keeps its re-arm for the next sweep", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss14763-offset0-"));
    const locked = path.join(dir, "locked");
    const sourcePath = path.join(locked, "unreadable.jsonl");
    try {
      await mkdir(locked);
      await writeFile(sourcePath, BEFORE_LINE);
      await withRestartableStore(async (open) => {
        const { store, prisma, db } = await open();
        await store.observe(
          observeInput({ externalSessionId: "unreadable", sourcePath })
        );
        await store.markCloudUploaded("unreadable", "main", T0, COMPUTE_TARGET);
        await db.exec(await readFile(REARM_MIGRATION_SQL, "utf8"));
        const synced: string[] = [];
        const service = offsetZeroSweepService(
          store,
          fakeExecutor({
            syncFile: (fp) => {
              synced.push(fp.externalSessionId);
              return Promise.resolve({ kind: "noop" as const });
            },
          })
        );
        await chmod(locked, 0o000);
        try {
          await assert.rejects(
            stat(sourcePath),
            { code: "EACCES" },
            "precondition: the stat fails, and not with ENOENT"
          );
          await service.sweepOnce();
        } finally {
          await chmod(locked, 0o700);
        }

        const kept = await archiveRowFor(prisma, "unreadable");
        assert.equal(Number(kept.archive_rearm_owed), 1);
        assert.equal(kept.cloud_uploaded_at, T0);
        assert.deepEqual(synced, []);

        await service.sweepOnce();
        assert.deepEqual([...new Set(synced)], ["unreadable"]);
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/** A verified upload window for the seeded row, past its prefix. */
function uploadedWindow({ caughtUp }: { caughtUp: boolean }) {
  return {
    externalSessionId: "sess-1",
    fileKey: "main",
    syncedByteOffset: Buffer.byteLength(BEFORE_LINE) + 1,
    syncedSha256: "sha-window",
    storedEtag: "etag-window",
    syncedComputeTargetId: redactedArchiveCursorTargetId(COMPUTE_TARGET),
    caughtUp,
    now: T0,
  };
}

/** A transcript with no line over the ceiling. */
async function withPlainTranscriptAndStore(
  run: (input: OpenedStore & { sourcePath: string }) => Promise<void>
): Promise<void> {
  await withTempTranscript("plain.jsonl", PLAIN_CONTENT, async (sourcePath) => {
    await withRestartableStore(async (open) => {
      await run({ ...(await open()), sourcePath });
    });
  });
}

async function withTranscriptAndStore(
  run: (input: OpenedStore & { sourcePath: string }) => Promise<void>
): Promise<void> {
  await withTempTranscript(
    "oversized-line.jsonl",
    fileContent(),
    async (sourcePath) => {
      await withRestartableStore(async (open) => {
        await run({ ...(await open()), sourcePath });
      });
    }
  );
}

/** The row as the cloud left it: the prefix before the oversized line verified. */
async function seedVerifiedPrefix(
  store: TranscriptSyncStore,
  sourcePath: string
): Promise<void> {
  await store.observe(observeInput({ sourcePath, size: fileBytes() }));
  await store.recordUploaded({
    externalSessionId: "sess-1",
    fileKey: "main",
    syncedByteOffset: Buffer.byteLength(BEFORE_LINE),
    syncedSha256: "sha-prefix",
    storedEtag: "etag-prefix",
    syncedComputeTargetId: redactedArchiveCursorTargetId(COMPUTE_TARGET),
    caughtUp: false,
    now: T0,
  });
}

/** An idle row settled on the cloud's uploaded answer, behind its local file. */
async function seedFrozenArchive(
  store: TranscriptSyncStore,
  externalSessionId: string,
  computeTargetId: string
): Promise<void> {
  await store.observe(
    observeInput({ externalSessionId, size: LOCAL_FILE_BYTES })
  );
  await store.recordUploaded({
    externalSessionId,
    fileKey: "main",
    syncedByteOffset: CLOUD_ARCHIVED_BYTES,
    syncedSha256: "sha-archived",
    storedEtag: "etag-archived",
    syncedComputeTargetId: redactedArchiveCursorTargetId(computeTargetId),
    caughtUp: false,
    now: T0,
  });
  await store.markCloudUploaded(externalSessionId, "main", T0, computeTargetId);
}

function preUpgradeLineDeath(computeTargetId: string) {
  return {
    externalSessionId: "sess-1",
    fileKey: "main",
    reason: PRE_UPGRADE_LINE_DEAD_REASON,
    terminalSkipReason: TranscriptSkipReason.TooLarge,
    terminalSkipComputeTargetId: computeTargetId,
    now: T0,
  };
}

async function row(store: TranscriptSyncStore) {
  const fp = await store.get("sess-1", "main");
  if (!fp) {
    throw new Error("precondition: the transcript row exists");
  }
  return fp;
}

async function archiveRow(prisma: DesktopPrisma): Promise<ArchiveRow> {
  const [found] = await prisma.client.$queryRawUnsafe<ArchiveRow[]>(
    "SELECT status, archive_owed_cause, archive_rearm_owed, cloud_uploaded_at, retry_count, next_attempt_at FROM transcript_sync_state WHERE external_session_id = $1 AND file_key = $2",
    "sess-1",
    "main"
  );
  if (!found) {
    throw new Error("precondition: the transcript row exists");
  }
  return found;
}

async function readyKeys(
  store: TranscriptSyncStore,
  computeTargetId: string | null = null
): Promise<string[]> {
  return (await store.listReady(LATER, 10, computeTargetId))
    .map((ready) => `${ready.externalSessionId}:${ready.fileKey}`)
    .sort();
}

function fileContent(): string {
  return `${BEFORE_LINE}${oversizedLine()}${AFTER_LINE}`;
}

function fileBytes(): number {
  return Buffer.byteLength(fileContent());
}

/**
 * One drain attempt whose plan asked for bytes and whose upload then failed,
 * one short of the ladder's end; the row stays on the ladder.
 */
async function askedForBytesThenFailed(
  store: TranscriptSyncStore,
  prisma: DesktopPrisma
): Promise<void> {
  const client = uploadedAnswerClient();
  client.uploadPut = () => Promise.reject(new Error("upload failed"));
  await offsetZeroSweepService(store, executorFor(store, client)).drainOnce();
  if (
    client.planRequests.length !== 1 ||
    (await archiveRow(prisma)).status !== TranscriptSyncStatus.Failed
  ) {
    throw new Error("precondition: a planned attempt failed on the ladder");
  }
}

/** The ladder's last attempt, failing before the cloud plans it. */
async function failsBeforePlan(
  store: TranscriptSyncStore
): Promise<RecordingClient> {
  const client = uploadedAnswerClient();
  client.syncPlan = (request) => {
    client.planRequests.push(request);
    return Promise.reject(new Error("plan failed"));
  };
  await offsetZeroSweepService(store, executorFor(store, client)).drainOnce();
  return client;
}

/** A cloud that cannot be reached for the terminal skip: it is never acknowledged. */
