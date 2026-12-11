/**
 * @file iss14763-archive-rearm-scope.test.ts
 * @description ISS-14763, PLN-2317 AC-5: where the one-shot upgrade re-arm does NOT spend
 * its flag, and which rows it covers. The flag is the row's own persisted latch
 * (migration `20261126000520_iss14763_rearm_frozen_archives`), so a sweep that
 * cannot act (closed consent tier, no compute target, a source it cannot
 * judge) leaves it for a later sweep; the re-arm is scoped to the compute
 * target the stuck state belongs to; files over the 2 GiB whole-file cap are
 * never flagged; and the offset-0 walk covers more than one page. Runs through
 * the real store, migration and discovery sweep with real file stats; only the
 * upload executor is a fake.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { describe, test } from "vitest";
import type { TranscriptSyncStore } from "../src/main/database/transcript-sync-store.js";
import { TranscriptArchiveOwedCause } from "../src/main/transcript-sync/transcript-archive-owed.js";
import { redactedArchiveCursorTargetId } from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  TranscriptEgressGate,
  TranscriptSyncStatus,
} from "../src/shared/transcript-sync-status-contract.js";
import {
  archiveRowFor,
  BEFORE_LINE,
  COMPUTE_TARGET,
  LATER,
  type OpenedStore,
  OTHER_TARGET,
  offsetZeroSweepService,
  REARM_MIGRATION_SQL,
  type SweepOverrides,
  withRestartableStore,
} from "./helpers/iss14763-archive-fixtures.js";
import { fakeExecutor } from "./helpers/transcript-sync-fixtures.js";
import { observeInput, T0 } from "./helpers/transcript-sync-store-fixtures.js";

/** The reason desktop builds before this fix wrote (`handleRedactedLineTooLong`). */
const PRE_UPGRADE_LINE_DEAD_REASON =
  "skipped: redacted transcript line exceeds maximum byte length (JSONL transcript line exceeds maximum byte length)";
/** One byte past the 2 GiB whole-file cap the migration excludes. */
const OVER_FILE_CAP_BYTES = 2_147_483_649;
/** A verified cursor past zero, behind the local file. */
const ARCHIVED_BYTES = 25_553_760;
const LOCAL_FILE_BYTES = 42_300_000;
/** One more full page of offset-0 candidates than the store reads at once (50). */
const PAGED_ROWS = 55;

describe("ISS-14763 the one-shot re-arm keeps its flag when the sweep cannot act on it", () => {
  test("PLN-2317 AC-5 a closed consent tier leaves an offset-0 row's re-arm unspent until the tier opens", async () => {
    await withOffsetZeroRows(["owed"], async ({ store, prisma, synced }) => {
      let gate: TranscriptEgressGate = TranscriptEgressGate.Denied;
      const service = sweep(store, synced, { tierGate: () => gate });

      await service.sweepOnce();
      const kept = await archiveRowFor(prisma, "owed");
      assert.equal(Number(kept.archive_rearm_owed), 1);
      assert.equal(kept.cloud_uploaded_at, T0);
      assert.deepEqual(synced, []);

      gate = TranscriptEgressGate.Allowed;
      await service.sweepOnce();
      const rearmed = await archiveRowFor(prisma, "owed");
      assert.equal(Number(rearmed.archive_rearm_owed), 0);
      assert.equal(rearmed.cloud_uploaded_at, null);
      assert.deepEqual([...new Set(synced)], ["owed"]);
    });
  });

  test("PLN-2317 AC-5 with no compute target the sweep reads and writes no re-arm, and the flag waits for a known target", async () => {
    await withOffsetZeroRows(["owed"], async ({ store, prisma, synced }) => {
      const rearmCalls: string[] = [];
      const spied: TranscriptSyncStore = {
        ...store,
        requeueOwedArchiveRearms: (input) => {
          rearmCalls.push("requeueOwedArchiveRearms");
          return store.requeueOwedArchiveRearms(input);
        },
        listOffsetZeroRearmCandidates: (computeTargetId, after) => {
          rearmCalls.push("listOffsetZeroRearmCandidates");
          return store.listOffsetZeroRearmCandidates(computeTargetId, after);
        },
      };
      let target: string | null = null;
      const service = sweep(spied, synced, { computeTargetId: () => target });

      await service.sweepOnce();
      assert.equal(rearmCalls.length, 0, rearmCalls.join(", "));
      const kept = await archiveRowFor(prisma, "owed");
      assert.equal(Number(kept.archive_rearm_owed), 1);
      assert.equal(kept.cloud_uploaded_at, T0);

      target = COMPUTE_TARGET;
      await service.sweepOnce();
      assert.ok(
        rearmCalls.includes("listOffsetZeroRearmCandidates"),
        "positive signal: the same sweep runs the re-arm once a target is known"
      );
      assert.equal(
        Number((await archiveRowFor(prisma, "owed")).archive_rearm_owed),
        0
      );
      assert.deepEqual([...new Set(synced)], ["owed"]);
    });
  });

  test("PLN-2317 AC-5 an offset-0 row whose source path is not trusted keeps its re-arm, and is re-queued once the path resolves", async () => {
    await withOffsetZeroRows(
      ["untrusted"],
      async ({ store, prisma, synced }) => {
        let trusted = false;
        const service = sweep(store, synced, {
          resolveTrustedTranscriptPath: (candidate) =>
            trusted ? candidate : null,
        });

        await service.sweepOnce();
        const kept = await archiveRowFor(prisma, "untrusted");
        assert.equal(Number(kept.archive_rearm_owed), 1);
        assert.equal(kept.cloud_uploaded_at, T0);
        assert.deepEqual(synced, []);

        trusted = true;
        await service.sweepOnce();
        assert.equal(
          (await archiveRowFor(prisma, "untrusted")).cloud_uploaded_at,
          null
        );
        assert.deepEqual([...new Set(synced)], ["untrusted"]);
      }
    );
  });

  test("PLN-2317 AC-5 the offset-0 walk re-queues every owed row when there are more than one page of them", async () => {
    const keys = Array.from(
      { length: PAGED_ROWS },
      (_, index) => `paged-${String(index).padStart(2, "0")}`
    );
    await withOffsetZeroRows(keys, async ({ store, prisma, synced }) => {
      await sweep(store, synced).sweepOnce();

      const stillOwed: string[] = [];
      for (const key of keys) {
        const settled = await archiveRowFor(prisma, key);
        if (
          Number(settled.archive_rearm_owed) !== 0 ||
          settled.cloud_uploaded_at !== null
        ) {
          stillOwed.push(key);
        }
      }
      assert.deepEqual(stillOwed, []);
    });
  });
});

describe("ISS-14763 rows the sweep cannot judge do not hide the rows behind them", () => {
  test("PLN-2317 AC-5 more than a page of offset-0 rows with untrusted paths, ahead of a recoverable row, still lets that row re-queue in the same sweep", async () => {
    const unjudged = Array.from(
      { length: PAGED_ROWS },
      (_, index) => `a-unjudged-${String(index).padStart(2, "0")}`
    );
    const recoverable = "z-recoverable";
    await withOffsetZeroRows(
      [...unjudged, recoverable],
      async ({ store, prisma, synced }) => {
        const service = sweep(store, synced, {
          resolveTrustedTranscriptPath: (candidate) =>
            path.basename(candidate).startsWith("a-unjudged-")
              ? null
              : candidate,
        });

        await service.sweepOnce();

        const rearmed = await archiveRowFor(prisma, recoverable);
        assert.equal(rearmed.cloud_uploaded_at, null);
        assert.equal(Number(rearmed.archive_rearm_owed), 0);
        const lostFlag: string[] = [];
        for (const key of unjudged) {
          const kept = await archiveRowFor(prisma, key);
          if (
            Number(kept.archive_rearm_owed) !== 1 ||
            kept.cloud_uploaded_at !== T0
          ) {
            lostFlag.push(key);
          }
        }
        assert.deepEqual(lostFlag, [], "the unjudged rows keep their flag");
      }
    );
  });
});

describe("ISS-14763 the one-shot re-arm is scoped to the compute target its stuck state belongs to", () => {
  test("PLN-2317 AC-5 another target's offset-0 row is not listed or settled under the current target, and is under its own", async () => {
    await withOffsetZeroRows(
      ["mine", "theirs"],
      async ({ store, prisma }) => {
        assert.deepEqual(
          (await store.listOffsetZeroRearmCandidates(COMPUTE_TARGET, null)).map(
            (candidate) => candidate.externalSessionId
          ),
          ["mine"]
        );
        assert.deepEqual(
          await store.settleOffsetZeroRearms({
            now: LATER,
            computeTargetId: COMPUTE_TARGET,
            present: [{ externalSessionId: "theirs", fileKey: "main" }],
            absent: [],
          }),
          { requeued: 0, cleared: 0 }
        );
        assert.equal(
          Number((await archiveRowFor(prisma, "theirs")).archive_rearm_owed),
          1
        );

        assert.deepEqual(
          (await store.listOffsetZeroRearmCandidates(OTHER_TARGET, null)).map(
            (candidate) => candidate.externalSessionId
          ),
          ["theirs"]
        );
        assert.deepEqual(
          await store.settleOffsetZeroRearms({
            now: LATER,
            computeTargetId: OTHER_TARGET,
            present: [{ externalSessionId: "theirs", fileKey: "main" }],
            absent: [],
          }),
          { requeued: 1, cleared: 0 }
        );
      },
      { theirs: OTHER_TARGET }
    );
  });

  test("PLN-2317 AC-5 rows with no recorded target re-arm under whichever target is current", async () => {
    await withRestartableStore(async (open) => {
      const { store, prisma, db } = await open();
      await store.observe(observeInput({ externalSessionId: "dead-unscoped" }));
      await store.markDead({
        externalSessionId: "dead-unscoped",
        fileKey: "main",
        reason: PRE_UPGRADE_LINE_DEAD_REASON,
        terminalSkipReason: TranscriptSkipReason.TooLarge,
        terminalSkipComputeTargetId: null,
        now: T0,
      });
      await seedFrozen(store, "idle-unscoped", LOCAL_FILE_BYTES, null);
      await db.exec(await readFile(REARM_MIGRATION_SQL, "utf8"));

      assert.equal(
        await store.requeueOwedArchiveRearms({
          now: LATER,
          computeTargetId: COMPUTE_TARGET,
        }),
        2
      );
      for (const key of ["dead-unscoped", "idle-unscoped"]) {
        const rearmed = await archiveRowFor(prisma, key);
        assert.equal(rearmed.status, TranscriptSyncStatus.Queued, key);
        assert.equal(Number(rearmed.archive_rearm_owed), 0, key);
      }
    });
  });
});

describe("ISS-14763 a settle that ends the frozen state spends the re-arm a sweep could not reach", () => {
  test("PLN-2317 AC-5 a flagged row another path re-queued, then caught up, is not re-armed on the flag", async () => {
    await withStrandedFrozenRow(async ({ store, prisma }) => {
      await store.recordUploaded({
        externalSessionId: "caught",
        fileKey: "main",
        syncedByteOffset: LOCAL_FILE_BYTES,
        syncedSha256: "sha-full",
        storedEtag: "etag-full",
        syncedComputeTargetId: redactedArchiveCursorTargetId(OTHER_TARGET),
        caughtUp: true,
        now: LATER,
      });

      assert.equal(
        Number((await archiveRowFor(prisma, "caught")).archive_rearm_owed),
        0
      );
      assert.equal(
        await store.requeueOwedArchiveRearms({
          now: LATER,
          computeTargetId: OTHER_TARGET,
        }),
        0
      );
      assert.equal(
        (await archiveRowFor(prisma, "caught")).status,
        TranscriptSyncStatus.Idle
      );
    });
  });

  test("PLN-2317 AC-5 a flagged row another path re-queued, then dead-lettered for another reason, is not revived on the flag", async () => {
    await withStrandedFrozenRow(async ({ store, prisma }) => {
      await store.markDead({
        externalSessionId: "caught",
        fileKey: "main",
        reason: "source gone",
        terminalSkipReason: TranscriptSkipReason.TooLarge,
        terminalSkipComputeTargetId: OTHER_TARGET,
        now: LATER,
      });

      assert.equal(
        Number((await archiveRowFor(prisma, "caught")).archive_rearm_owed),
        0
      );
      assert.equal(
        await store.requeueOwedArchiveRearms({
          now: LATER,
          computeTargetId: OTHER_TARGET,
        }),
        0
      );
      assert.equal(
        (await archiveRowFor(prisma, "caught")).status,
        TranscriptSyncStatus.Dead
      );
    });
  });

  test("PLN-2317 AC-5 a partial window leaves the re-arm owed", async () => {
    await withStrandedFrozenRow(async ({ store, prisma }) => {
      await store.recordUploaded({
        externalSessionId: "caught",
        fileKey: "main",
        syncedByteOffset: ARCHIVED_BYTES + 1,
        syncedSha256: "sha-partial",
        storedEtag: "etag-partial",
        syncedComputeTargetId: redactedArchiveCursorTargetId(OTHER_TARGET),
        caughtUp: false,
        now: LATER,
      });

      assert.equal(
        Number((await archiveRowFor(prisma, "caught")).archive_rearm_owed),
        1
      );
    });
  });
});

describe("ISS-14763 files over the whole-file cap stay under that cap's own rule", () => {
  test("PLN-2317 AC-5 idle rows over 2 GiB are never flagged, at offset 0 or past it, while the same rows under the cap are", async () => {
    await withRestartableStore(async (open) => {
      const { store, prisma, db } = await open();
      await seedFrozen(store, "over-cap", OVER_FILE_CAP_BYTES, COMPUTE_TARGET);
      await seedOffsetZero(store, "over-cap-zero", OVER_FILE_CAP_BYTES);
      await seedFrozen(store, "under-cap", LOCAL_FILE_BYTES, COMPUTE_TARGET);
      await seedOffsetZero(store, "under-cap-zero", LOCAL_FILE_BYTES);

      await db.exec(await readFile(REARM_MIGRATION_SQL, "utf8"));

      const underCap = await archiveRowFor(prisma, "under-cap");
      assert.equal(Number(underCap.archive_rearm_owed), 1);
      assert.equal(
        underCap.archive_owed_cause,
        TranscriptArchiveOwedCause.BehindVerifiedArchive
      );
      assert.equal(
        Number(
          (await archiveRowFor(prisma, "under-cap-zero")).archive_rearm_owed
        ),
        1
      );
      for (const key of ["over-cap", "over-cap-zero"]) {
        const untouched = await archiveRowFor(prisma, key);
        assert.equal(Number(untouched.archive_rearm_owed), 0, key);
        assert.equal(untouched.archive_owed_cause, null, key);
      }
    });
  });
});

describe("ISS-14763 the re-arm migration records each cause under the target it speaks for", () => {
  test("PLN-2317 AC-5 clause 2 records behind_verified_archive under the target whose cloud answered; clause 1 records line_over_cap under none", async () => {
    await withRestartableStore(async (open) => {
      const { store, db } = await open();
      await seedFrozen(store, "frozen-here", LOCAL_FILE_BYTES, COMPUTE_TARGET);
      await seedFrozen(store, "frozen-there", LOCAL_FILE_BYTES, OTHER_TARGET);
      await seedFrozen(store, "frozen-unknown", LOCAL_FILE_BYTES, null);
      await store.observe(observeInput({ externalSessionId: "line-dead" }));
      await store.markDead({
        externalSessionId: "line-dead",
        fileKey: "main",
        reason: PRE_UPGRADE_LINE_DEAD_REASON,
        terminalSkipReason: TranscriptSkipReason.TooLarge,
        terminalSkipComputeTargetId: COMPUTE_TARGET,
        now: T0,
      });

      await db.exec(await readFile(REARM_MIGRATION_SQL, "utf8"));

      const expected: Record<string, [string, string | null]> = {
        "frozen-here": [
          TranscriptArchiveOwedCause.BehindVerifiedArchive,
          COMPUTE_TARGET,
        ],
        "frozen-there": [
          TranscriptArchiveOwedCause.BehindVerifiedArchive,
          OTHER_TARGET,
        ],
        "frozen-unknown": [
          TranscriptArchiveOwedCause.BehindVerifiedArchive,
          null,
        ],
        "line-dead": [TranscriptArchiveOwedCause.LineOverCap, null],
      };
      for (const [key, [cause, target]] of Object.entries(expected)) {
        const read = await store.get(key, "main");
        assert.equal(read?.archiveOwedCause, cause, key);
        assert.equal(
          read?.archiveOwedCauseComputeTargetId ?? null,
          target,
          key
        );
      }
    });
  });
});

type OffsetZeroRun = OpenedStore & { synced: string[] };

/**
 * Offset-0 rows the cloud acknowledged as uploaded, each with a real non-empty
 * source file, flagged by the re-arm migration. Each row's acknowledging target
 * is COMPUTE_TARGET unless `targets` names another.
 */
async function withOffsetZeroRows(
  keys: readonly string[],
  run: (input: OffsetZeroRun) => Promise<void>,
  targets: Readonly<Record<string, string>> = {}
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss14763-rearm-"));
  try {
    await withRestartableStore(async (open) => {
      const opened = await open();
      for (const externalSessionId of keys) {
        const sourcePath = path.join(dir, `${externalSessionId}.jsonl`);
        await writeFile(sourcePath, BEFORE_LINE);
        await opened.store.observe(
          observeInput({ externalSessionId, sourcePath })
        );
        await opened.store.markCloudUploaded(
          externalSessionId,
          "main",
          T0,
          targets[externalSessionId] ?? COMPUTE_TARGET
        );
      }
      await opened.db.exec(await readFile(REARM_MIGRATION_SQL, "utf8"));
      for (const externalSessionId of keys) {
        const seeded = await archiveRowFor(opened.prisma, externalSessionId);
        if (Number(seeded.archive_rearm_owed) !== 1) {
          throw new Error(
            `precondition: ${externalSessionId} is owed the re-arm`
          );
        }
      }
      await run({ ...opened, synced: [] });
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The production sweep whose upload executor records each row it is handed. */
function sweep(
  store: TranscriptSyncStore,
  synced: string[],
  overrides: SweepOverrides = {}
) {
  return offsetZeroSweepService(
    store,
    fakeExecutor({
      syncFile: (fp) => {
        synced.push(fp.externalSessionId);
        return Promise.resolve({ kind: "noop" as const });
      },
    }),
    overrides
  );
}

/** An idle row settled on the cloud's uploaded answer, its cursor past zero. */
async function seedFrozen(
  store: TranscriptSyncStore,
  externalSessionId: string,
  size: number,
  computeTargetId: string | null
): Promise<void> {
  await store.observe(observeInput({ externalSessionId, size }));
  await store.recordUploaded({
    externalSessionId,
    fileKey: "main",
    syncedByteOffset: ARCHIVED_BYTES,
    syncedSha256: "sha-archived",
    storedEtag: "etag-archived",
    syncedComputeTargetId: redactedArchiveCursorTargetId(COMPUTE_TARGET),
    caughtUp: false,
    now: T0,
  });
  await store.markCloudUploaded(externalSessionId, "main", T0, computeTargetId);
}

/** An idle row settled on the cloud's uploaded answer at offset 0. */
async function seedOffsetZero(
  store: TranscriptSyncStore,
  externalSessionId: string,
  size: number
): Promise<void> {
  await store.observe(observeInput({ externalSessionId, size }));
  await store.markCloudUploaded(externalSessionId, "main", T0, COMPUTE_TARGET);
}

/**
 * A frozen row flagged by the re-arm migration that the stranded-blob recovery
 * re-queued under OTHER_TARGET before the re-arm reached it: the sweep runs
 * that recovery first, and its revive leaves the flag set.
 */
async function withStrandedFrozenRow(
  run: (input: OpenedStore) => Promise<void>
): Promise<void> {
  await withRestartableStore(async (open) => {
    const opened = await open();
    await seedFrozen(opened.store, "caught", LOCAL_FILE_BYTES, COMPUTE_TARGET);
    await opened.db.exec(await readFile(REARM_MIGRATION_SQL, "utf8"));
    if (
      Number(
        (await archiveRowFor(opened.prisma, "caught")).archive_rearm_owed
      ) !== 1
    ) {
      throw new Error("precondition: the frozen row is owed the re-arm");
    }
    const requeued = await opened.store.requeueStrandedMissingBlobs({
      now: LATER,
      computeTargetId: OTHER_TARGET,
    });
    const stranded = await archiveRowFor(opened.prisma, "caught");
    if (
      requeued !== 1 ||
      stranded.status !== TranscriptSyncStatus.Queued ||
      Number(stranded.archive_rearm_owed) !== 1
    ) {
      throw new Error(
        "precondition: the stranded recovery re-queued the row with its flag kept"
      );
    }
    await run(opened);
  });
}
