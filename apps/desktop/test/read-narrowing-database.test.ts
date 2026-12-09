import assert from "node:assert/strict";
import { AUTONOMY_FORMULA_VERSION } from "@repo/lib/session-trace/autonomy";
import { test } from "vitest";
import { AGENT_SESSION_SYNC_SOURCE_KIND } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  AGENT_SESSION_SYNC_INTEGRITY_VERSION,
  sqliteLoadSyncState,
} from "../src/main/database/sync-cursor-state.js";
import { createTranscriptSyncStore } from "../src/main/database/transcript-sync-store.js";
import { TranscriptArchiveOwedCause } from "../src/main/transcript-sync/transcript-archive-owed.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  TranscriptSyncClass,
  TranscriptSyncStatus,
} from "../src/shared/transcript-sync-status-contract.js";
import {
  type RecordedWrite,
  recordDesktopCalls,
  WIDE_READ_METHODS,
} from "./discarded-write-narrowing-utils.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const NOW = "2026-08-16T00:00:00.000Z";
const LATER = "2026-08-16T01:00:00.000Z";

type OpenedDb = Awaited<ReturnType<typeof openTestPrisma>>["db"];

function seedTranscriptRow(
  db: OpenedDb,
  overrides: Partial<Record<string, unknown>> = {}
): Promise<unknown> {
  const row = {
    external_session_id: "sess-1",
    file_key: "main",
    source_harness: "claude",
    source_path: "/home/u/.claude/projects/p/sess-1.jsonl",
    source_path_hash: "hash-sess-1",
    last_mtime_ms: 1_700_000_000_123,
    last_size: 4096,
    synced_byte_offset: 2048,
    synced_sha256: "sha256-of-the-synced-prefix",
    stored_etag: "etag-abc",
    synced_compute_target_id: "compute-target-1",
    status: TranscriptSyncStatus.Failed,
    sync_class: TranscriptSyncClass.Live,
    retry_count: 4,
    missing_source_count: 2,
    next_attempt_at: LATER,
    last_error: "upload rejected: 503",
    cloud_uploaded_at: NOW,
    cloud_uploaded_compute_target_id: "compute-target-2",
    archive_owed_cause: TranscriptArchiveOwedCause.BehindVerifiedArchive,
    archive_owed_cause_compute_target_id: "compute-target-3",
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
  const columns = Object.keys(row);
  const placeholders = columns.map((_, index) => `$${index + 1}`).join(", ");
  return db.query(
    `INSERT INTO transcript_sync_state (${columns.join(", ")}) VALUES (${placeholders})`,
    Object.values(row)
  );
}

test("ISS-6326: the transcript fingerprint read carries every mapped column off a fully populated row", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedTranscriptRow(db);
    const store = createTranscriptSyncStore(prisma);

    const fingerprint = await store.get("sess-1", "main");

    assert.deepEqual(fingerprint, {
      externalSessionId: "sess-1",
      fileKey: "main",
      sourceHarness: "claude",
      sourcePath: "/home/u/.claude/projects/p/sess-1.jsonl",
      sourcePathHash: "hash-sess-1",
      lastMtimeMs: 1_700_000_000_123,
      lastSize: 4096,
      syncedByteOffset: 2048,
      syncedSha256: "sha256-of-the-synced-prefix",
      storedEtag: "etag-abc",
      syncedComputeTargetId: "compute-target-1",
      status: TranscriptSyncStatus.Failed,
      syncClass: TranscriptSyncClass.Live,
      retryCount: 4,
      missingSourceCount: 2,
      nextAttemptAt: LATER,
      lastError: "upload rejected: 503",
      laneStalledSince: null,
      archiveOwedCause: TranscriptArchiveOwedCause.BehindVerifiedArchive,
      archiveOwedCauseComputeTargetId: "compute-target-3",
    });
  } finally {
    await close();
  }
});

test("ISS-6326: the ready-batch read keeps row identity and class through the backfill pincer", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    const seeds = [
      { id: "sess-live-new", syncClass: TranscriptSyncClass.Live, mtime: 300 },
      { id: "sess-live-old", syncClass: TranscriptSyncClass.Live, mtime: 200 },
      {
        id: "sess-backfill",
        syncClass: TranscriptSyncClass.Backfill,
        mtime: 100,
      },
    ];
    for (const seed of seeds) {
      await seedTranscriptRow(db, {
        external_session_id: seed.id,
        source_path_hash: `hash-${seed.id}`,
        status: TranscriptSyncStatus.Queued,
        sync_class: seed.syncClass,
        next_attempt_at: null,
        last_mtime_ms: 1_700_000_000_000 + seed.mtime,
      });
    }
    const store = createTranscriptSyncStore(prisma);

    const ready = await store.listReady(LATER, 3, null);

    assert.deepEqual(
      ready.map((row) => row.externalSessionId),
      ["sess-live-new", "sess-live-old", "sess-backfill"],
      "each row keeps its own identity rather than deduping onto one key"
    );
    assert.deepEqual(
      ready.map((row) => row.syncClass),
      [
        TranscriptSyncClass.Live,
        TranscriptSyncClass.Live,
        TranscriptSyncClass.Backfill,
      ],
      "sync_class is read, not supplied by the unknown-value fallback"
    );
  } finally {
    await close();
  }
});

test("ISS-6326: an unchanged re-observe carries the existing backoff state forward", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedTranscriptRow(db);
    const store = createTranscriptSyncStore(prisma);

    const observed = await store.observe({
      externalSessionId: "sess-1",
      fileKey: "main",
      sourceHarness: "claude",
      sourcePath: "/home/u/.claude/projects/p/sess-1.jsonl",
      sourcePathHash: "hash-sess-1",
      mtimeMs: 1_700_000_000_123,
      size: 4096,
      syncClass: TranscriptSyncClass.Live,
      now: LATER,
    });

    assert.equal(observed.retryCount, 4, "the retry ladder is not restarted");
    assert.equal(observed.missingSourceCount, 2);
    assert.equal(
      observed.nextAttemptAt,
      LATER,
      "the backoff deadline survives"
    );
    assert.equal(observed.lastError, "upload rejected: 503");
    assert.equal(
      observed.status,
      TranscriptSyncStatus.Failed,
      "an unchanged file keeps its terminal status instead of re-queuing"
    );
  } finally {
    await close();
  }
});

function seedSyncState(
  db: OpenedDb,
  overrides: Partial<Record<string, unknown>> = {}
): Promise<unknown> {
  const row = {
    source_key: `${AGENT_SESSION_SYNC_SOURCE_KIND}:local`,
    observed_top_updated_at: NOW,
    observed_ids_at_top_updated_at: JSON.stringify(["sess-a", "sess-b"]),
    dead_lettered_ids: JSON.stringify(["sess-dead"]),
    data_revision: 7,
    autonomy_formula_version: AUTONOMY_FORMULA_VERSION,
    sync_integrity_version: AGENT_SESSION_SYNC_INTEGRITY_VERSION,
    updated_at: NOW,
    ...overrides,
  };
  const columns = Object.keys(row);
  const placeholders = columns.map((_, index) => `$${index + 1}`).join(", ");
  return db.query(
    `INSERT INTO sync_state (${columns.join(", ")}) VALUES (${placeholders})`,
    Object.values(row)
  );
}

test("ISS-6326: a current-revision cursor loads its watermark instead of declaring a re-walk", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedSyncState(db);
    await db.query(
      `INSERT INTO agent_session_sync_outbox (source_key, external_session_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $4)`,
      [
        `${AGENT_SESSION_SYNC_SOURCE_KIND}:local`,
        "sess-dead",
        OutboxStatus.DeadLettered,
        NOW,
      ]
    );

    const loaded = await sqliteLoadSyncState(
      prisma,
      `${AGENT_SESSION_SYNC_SOURCE_KIND}:local`
    );

    assert.deepEqual(loaded, {
      observedTopUpdatedAt: NOW,
      observedIdsAtTopUpdatedAt: ["sess-a", "sess-b"],
      deadLetteredIds: ["sess-dead"],
    });
  } finally {
    await close();
  }
});

const EXPECTED_FINGERPRINT_COLUMNS = [
  // ISS-14763: the drain reads the recorded cause, so an earlier attempt the
  // cloud asked for bytes still marks the archive behind on a later one.
  "archiveOwedCause",
  // ISS-14763: the target that cause was recorded under, which decides whether
  // it speaks for the attempt's target.
  "archiveOwedCauseComputeTargetId",
  "externalSessionId",
  "fileKey",
  "laneStalledSince",
  "lastError",
  "lastMtimeMs",
  "lastSize",
  "missingSourceCount",
  "nextAttemptAt",
  "retryCount",
  "sourceHarness",
  "sourcePath",
  "sourcePathHash",
  "status",
  "storedEtag",
  "syncClass",
  "syncedByteOffset",
  "syncedComputeTargetId",
  "syncedSha256",
];

const EXPECTED_OBSERVE_COLUMNS = [
  ...EXPECTED_FINGERPRINT_COLUMNS,
  "terminalSkipComputeTargetId",
  "terminalSkipReason",
].sort();

const EXPECTED_SYNC_STATE_COLUMNS = [
  "autonomyFormulaVersion",
  "deadLetterAttempts",
  "deadLetteredIds",
  "laneGaveUpAt",
  "laneGaveUpReason",
  "laneGaveUpSource",
  "laneStalledSince",
  "observedIdsAtTopUpdatedAt",
  "observedTopUpdatedAt",
  "syncIntegrityVersion",
];

function selectedColumns(call: RecordedWrite): string[] {
  const select = call.args.select;
  if (select === undefined || select === null || typeof select !== "object") {
    throw new Error(
      `${call.model}.${call.method} has no \`select\` — it reads every column`
    );
  }
  return Object.keys(select).sort();
}

test("ISS-6326: every transcript fingerprint read asks the store for the projection", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedTranscriptRow(db, {
      status: TranscriptSyncStatus.Queued,
      next_attempt_at: null,
    });
    const recorded = recordDesktopCalls(prisma, WIDE_READ_METHODS);
    const store = createTranscriptSyncStore(recorded.prisma);

    await store.get("sess-1", "main");
    await store.listRecent(10);
    await store.listReady(LATER, 10, null);
    await store.observe({
      externalSessionId: "sess-1",
      fileKey: "main",
      sourceHarness: "claude",
      sourcePath: "/home/u/.claude/projects/p/sess-1.jsonl",
      sourcePathHash: "hash-sess-1",
      mtimeMs: 1_700_000_000_123,
      size: 4096,
      syncClass: TranscriptSyncClass.Live,
      now: LATER,
    });

    const reads = recorded.calls.filter(
      (call) => call.model === "transcriptSyncState"
    );
    assert.equal(
      reads.length,
      6,
      "get + listRecent + listReady (live, newest, oldest) + observe"
    );
    const observeRead = reads.at(-1);
    assert.ok(observeRead, "observe is the last recorded read");
    for (const read of reads.slice(0, -1)) {
      assert.deepEqual(
        selectedColumns(read),
        EXPECTED_FINGERPRINT_COLUMNS,
        `${read.model}.${read.method} must read only the fingerprint projection`
      );
    }
    assert.deepEqual(
      selectedColumns(observeRead),
      EXPECTED_OBSERVE_COLUMNS,
      "observe must read the fingerprint projection plus the terminal-skip pair"
    );
  } finally {
    await close();
  }
});

test("ISS-6326: the cursor load asks the store for the projection", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedSyncState(db);
    const recorded = recordDesktopCalls(prisma, WIDE_READ_METHODS);

    await sqliteLoadSyncState(
      recorded.prisma,
      `${AGENT_SESSION_SYNC_SOURCE_KIND}:local`
    );

    assert.deepEqual(
      selectedColumns(recorded.only("syncState", "findUnique")),
      EXPECTED_SYNC_STATE_COLUMNS
    );
  } finally {
    await close();
  }
});
