import assert from "node:assert/strict";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import {
  createTranscriptSyncStore,
  type TranscriptSyncStore,
} from "../src/main/database/transcript-sync-store.js";
import { TranscriptSyncStatus } from "../src/shared/transcript-sync-status-contract.js";
import {
  assertNarrowedTo,
  isP2025,
  type RecordedPrisma,
  recordDesktopWrites,
} from "./discarded-write-narrowing-utils.js";
import { observeInput, T0 } from "./helpers/transcript-sync-store-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const SESSION = "sess-1";
const FILE_KEY = "main";
const T1 = "2026-07-09T01:00:00.000Z";
const BY_IDENTITY = { externalSessionId: true, fileKey: true } as const;

type Harness = {
  store: TranscriptSyncStore;
  recorded: RecordedPrisma;
  statusOf: () => Promise<string | undefined>;
  close: () => Promise<void>;
};

async function withSeededStore(): Promise<Harness> {
  const opened = await openTestPrisma();
  const recorded = recordDesktopWrites(opened.prisma);
  const store = createTranscriptSyncStore(recorded.prisma);
  await store.observe(observeInput({ syncClass: "live" }));
  recorded.reset();
  return {
    store,
    recorded,
    statusOf: async () => {
      const result = await opened.db.query<{ status: string }>(
        "SELECT status FROM transcript_sync_state WHERE external_session_id = $1",
        [SESSION]
      );
      return result.rows[0]?.status;
    },
    close: opened.close,
  };
}

async function withEmptyStore(): Promise<{
  store: TranscriptSyncStore;
  close: () => Promise<void>;
}> {
  const opened = await openTestPrisma();
  return {
    store: createTranscriptSyncStore(opened.prisma),
    close: opened.close,
  };
}

const uploadedInput = {
  externalSessionId: SESSION,
  fileKey: FILE_KEY,
  syncedByteOffset: 500,
  syncedSha256: "sha-1",
  storedEtag: "etag-1",
  syncedComputeTargetId: null,
  caughtUp: true,
  now: T1,
};

const failureInput = {
  externalSessionId: SESSION,
  fileKey: FILE_KEY,
  retryCount: 1,
  missingSourceCount: 0,
  dead: false,
  terminalSkipReason: null,
  terminalSkipComputeTargetId: null,
  nextAttemptAt: T1,
  lastError: "boom",
  laneStalledSince: null,
  now: T1,
};

const SETTLES: ReadonlyArray<{
  name: string;
  line: number;
  run: (store: TranscriptSyncStore) => Promise<void>;
  expectStatus: string;
}> = [
  {
    name: "markUploading",
    line: 752,
    run: async (s) => {
      await s.markUploading(SESSION, FILE_KEY, T1, "ct-1");
    },
    expectStatus: TranscriptSyncStatus.Uploading,
  },
  {
    name: "markDead",
    line: 765,
    run: (s) =>
      s.markDead({
        externalSessionId: SESSION,
        fileKey: FILE_KEY,
        reason: "gave up",
        terminalSkipReason: TranscriptSkipReason.TooLarge,
        terminalSkipComputeTargetId: null,
        now: T1,
      }),
    expectStatus: TranscriptSyncStatus.Dead,
  },
  {
    name: "markIdle",
    line: 783,
    run: (s) => s.markIdle(SESSION, FILE_KEY, T1),
    expectStatus: TranscriptSyncStatus.Idle,
  },
  {
    name: "markCloudUploaded",
    line: 801,
    run: (s) => s.markCloudUploaded(SESSION, FILE_KEY, T1, null),
    expectStatus: TranscriptSyncStatus.Idle,
  },
  {
    name: "recordUploaded",
    line: 815,
    run: (s) => s.recordUploaded(uploadedInput),
    expectStatus: TranscriptSyncStatus.Idle,
  },
  {
    name: "recordFailure",
    line: 823,
    run: (s) => s.recordFailure(failureInput),
    expectStatus: TranscriptSyncStatus.Failed,
  },
];

for (const settle of SETTLES) {
  test(`PARITY: ${settle.name} (${settle.line}) settles the observed row`, async () => {
    const { store, statusOf, close } = await withSeededStore();
    try {
      await settle.run(store);
      assert.equal(
        await statusOf(),
        settle.expectStatus,
        `${settle.name} must persist its settled status`
      );
    } finally {
      await close();
    }
  });

  test(`PARITY: ${settle.name} (${settle.line}) still rejects P2025 when the row is absent`, async () => {
    const { store, close } = await withEmptyStore();
    try {
      await assert.rejects(
        () => settle.run(store),
        (error: unknown) => {
          assert.ok(
            isP2025(error),
            `expected P2025, got ${JSON.stringify(error)}`
          );
          return true;
        }
      );
    } finally {
      await close();
    }
  });

  test(`NARROWING: ${settle.name} (${settle.line}) RETURNINGs only the compound identity`, async () => {
    const { store, recorded, close } = await withSeededStore();
    try {
      await settle.run(store);
      assertNarrowedTo(
        recorded.only("transcriptSyncState", "update"),
        BY_IDENTITY,
        settle.name
      );
    } finally {
      await close();
    }
  });
}

test("PARITY: recordBatchSettled stays zero-row-safe while single settles throw", async () => {
  const { store, close } = await withEmptyStore();
  try {
    await store.recordBatchSettled([
      { kind: "idle", externalSessionId: SESSION, fileKey: FILE_KEY, now: T0 },
    ]);
  } finally {
    await close();
  }
});
