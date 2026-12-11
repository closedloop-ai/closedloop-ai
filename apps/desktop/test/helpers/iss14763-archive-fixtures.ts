/**
 * @file iss14763-archive-fixtures.ts
 * @description Shared setup for the ISS-14763 suites: a real transcript store on
 * one database file that can be closed and opened again, the one-shot re-arm
 * migration, and the production discovery sweep over that store.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  type TranscriptCompleteResponse,
  type TranscriptSyncPlanResponse,
  TranscriptUploadStatus,
} from "@repo/api/src/types/desktop-transcripts";
import { REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES } from "@repo/lib/security/redacted-jsonl-transcript";
import {
  createDesktopPrisma,
  type DesktopPrisma,
} from "../../src/main/database/prisma-client.js";
import {
  createTranscriptSyncStore,
  type TranscriptSyncStore,
} from "../../src/main/database/transcript-sync-store.js";
import { createWriteQueue } from "../../src/main/database/write-queue.js";
import {
  createTranscriptSyncExecutor,
  statTranscriptFile,
  type TranscriptSyncExecutor,
} from "../../src/main/transcript-sync/transcript-sync-executor.js";
import { TranscriptSyncService } from "../../src/main/transcript-sync/transcript-sync-service.js";
import type { TranscriptFileStat } from "../../src/main/transcript-sync/transcript-sync-types.js";
import { TranscriptEgressGate } from "../../src/shared/transcript-sync-status-contract.js";
import { openMigratedTestDatabase } from "./open-migrated-test-database.js";
import {
  NOW,
  type RecordingClient,
  recordingClient,
} from "./transcript-sync-executor-fixtures.js";

export const COMPUTE_TARGET = "ct-1";
export const OTHER_TARGET = "ct-other";
export const LATER = "2026-07-09T01:00:00.000Z";
export const BEFORE_LINE = `${JSON.stringify({ type: "user", marker: "verified-prefix" })}\n`;
export const REARM_MIGRATION_SQL = new URL(
  "../../prisma/migrations/20261126000520_iss14763_rearm_frozen_archives/migration.sql",
  import.meta.url
);

export type OpenedStore = {
  store: TranscriptSyncStore;
  prisma: DesktopPrisma;
  db: Awaited<ReturnType<typeof openMigratedTestDatabase>>["db"];
  close: () => Promise<void>;
};

/** A store on one database file that can be closed and opened again. */
export async function withRestartableStore(
  run: (open: () => Promise<OpenedStore>) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss14763-"));
  const databasePath = path.join(dir, "agent-dashboard.sqlite");
  const opened: OpenedStore[] = [];
  const open = async (): Promise<OpenedStore> => {
    const { db, config } = await openMigratedTestDatabase(databasePath);
    const prisma = await createDesktopPrisma(config, createWriteQueue());
    let closed = false;
    const handle: OpenedStore = {
      store: createTranscriptSyncStore(prisma),
      prisma,
      db,
      close: async () => {
        if (closed) {
          return;
        }
        closed = true;
        await prisma.disconnect();
        await db.close();
      },
    };
    opened.push(handle);
    return handle;
  };
  try {
    await run(open);
  } finally {
    for (const handle of opened) {
      await handle.close();
    }
    await rm(dir, { recursive: true, force: true });
  }
}

export type SweepOverrides = {
  tierGate?: () => TranscriptEgressGate;
  computeTargetId?: () => string | null;
  resolveTrustedTranscriptPath?: (candidate: string) => string | null;
  statFile?: (filePath: string) => Promise<TranscriptFileStat | null>;
};

/** The production sweep over a real store, with real file stats. */
export function offsetZeroSweepService(
  store: TranscriptSyncStore,
  executor: TranscriptSyncExecutor,
  overrides: SweepOverrides = {}
): TranscriptSyncService {
  return new TranscriptSyncService({
    getStore: () => store,
    buildExecutor: () => executor,
    discover: () => [],
    isEnabled: () => true,
    isOnline: () => true,
    getCloudSyncTierGate:
      overrides.tierGate ?? (() => TranscriptEgressGate.Allowed),
    getComputeTargetId: overrides.computeTargetId ?? (() => COMPUTE_TARGET),
    resolveTrustedTranscriptPath:
      overrides.resolveTrustedTranscriptPath ?? ((candidate) => candidate),
    statFile: overrides.statFile ?? statTranscriptFile,
    now: () => LATER,
    concurrency: 2,
  });
}

type OffsetZeroArchiveRow = {
  status: string;
  cloud_uploaded_at: string | null;
  synced_byte_offset: number | bigint;
  archive_owed_cause: string | null;
  archive_rearm_owed: number | boolean;
};

export async function archiveRowFor(
  prisma: DesktopPrisma,
  externalSessionId: string
): Promise<OffsetZeroArchiveRow> {
  const [found] = await prisma.client.$queryRawUnsafe<OffsetZeroArchiveRow[]>(
    "SELECT status, cloud_uploaded_at, synced_byte_offset, archive_owed_cause, archive_rearm_owed FROM transcript_sync_state WHERE external_session_id = $1 AND file_key = 'main'",
    externalSessionId
  );
  if (!found) {
    throw new Error(`precondition: the ${externalSessionId} row exists`);
  }
  return found;
}

/** The production executor over a real store and a recording client. */
export function executorFor(
  store: TranscriptSyncStore,
  client: RecordingClient,
  overrides: Pick<
    Parameters<typeof createTranscriptSyncExecutor>[0],
    "prepareUploadWindow"
  > = {}
) {
  return createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => COMPUTE_TARGET,
    now: () => NOW,
    ...overrides,
  });
}

/** A cloud holding a verified archive: a skip is answered `uploaded`. */
export function uploadedAnswerClient(): RecordingClient {
  const client = archivingClient();
  answerSkipsUploaded(client);
  return client;
}

/**
 * A client whose plan and complete echo the window the executor prepared, so
 * an upload never depends on how the file is encoded; a skip is recorded.
 */
export function archivingClient(): RecordingClient {
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  client.syncPlan = (request) => {
    client.planRequests.push(request);
    const plan: TranscriptSyncPlanResponse = {
      mode: "fullPut",
      url: "https://s3/put",
      planEndOffset: request.planEndOffset,
      syncedByteOffset: 0,
      storedEtag: null,
    };
    return Promise.resolve(plan);
  };
  client.complete = (request) => {
    client.completeRequests.push(request);
    const completed: TranscriptCompleteResponse = {
      status: TranscriptUploadStatus.Uploaded,
      syncedByteOffset: request.planEndOffset,
      storedEtag: "etag-final",
      sessionDetailId: null,
    };
    return Promise.resolve(completed);
  };
  return client;
}

/** One complete JSONL line exactly one byte over the per-line ceiling. */
export function oversizedLine(): string {
  const prefix = '{"type":"tool_result","content":"';
  const suffix = '"}\n';
  const fill =
    REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES +
    1 -
    Buffer.byteLength(prefix) -
    Buffer.byteLength(suffix);
  return `${prefix}${"x".repeat(fill)}${suffix}`;
}

/** From now on, this client answers a skip `uploaded`: a verified archive. */
export function answerSkipsUploaded(client: RecordingClient): void {
  client.skip = (request: unknown) => {
    client.skipRequests.push(request);
    return Promise.resolve({
      status: TranscriptUploadStatus.Uploaded,
      permanentFailureReason: null,
      sessionDetailId: null,
    });
  };
}
