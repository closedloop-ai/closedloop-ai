import type { DesktopPrisma } from "../../database/prisma-client.js";
import { sessionDefinitionWritesText } from "../../database/session-definition-writes.js";
import {
  advanceSessionSyncWatermark,
  createSyncWatermarkClock,
} from "../../database/session-sync-watermark.js";
import type { NormalizedSession } from "../types.js";
import {
  type BackfillTranscriptEntry,
  BUILTIN_TRANSCRIPT_SOURCES,
  collectTranscriptEntries,
  type TranscriptSource,
} from "./transcript-sources.js";

export type DefinitionWriteBackfillResult = {
  owed: number;
  walked: number;
  updated: number;
  cleared: number;
  errors: number;
};

type DefinitionWriteBackfillOptions = {
  log?: (message: string) => void;
  listTranscriptEntries?: () => BackfillTranscriptEntry[];
  cooperativeDelay?: (ms: number) => Promise<void>;
  shouldContinue?: () => boolean;
  transcriptSources?: TranscriptSource[];
};

const DEFINITION_WRITE_BACKFILL_WRITE_PAUSE_MS = 50;

export async function backfillDefinitionWriteHashes(
  prisma: DesktopPrisma,
  options: DefinitionWriteBackfillOptions = {}
): Promise<DefinitionWriteBackfillResult> {
  const { transcriptSources = BUILTIN_TRANSCRIPT_SOURCES } = options;
  const log = options.log ?? (() => {});
  const shouldContinue = options.shouldContinue ?? (() => true);
  const pauseAfterWrite = () =>
    options.cooperativeDelay?.(DEFINITION_WRITE_BACKFILL_WRITE_PAUSE_MS) ??
    Promise.resolve();
  const result: DefinitionWriteBackfillResult = {
    owed: 0,
    walked: 0,
    updated: 0,
    cleared: 0,
    errors: 0,
  };
  const owedRows = await prisma.client.definitionWriteBackfillOwed.findMany({
    select: {
      sessionId: true,
      session: { select: { definitionWriteHashes: true } },
    },
  });
  result.owed = owedRows.length;
  if (owedRows.length === 0) {
    return result;
  }
  const refilled = owedRows
    .filter((row) => row.session.definitionWriteHashes !== null)
    .map((row) => row.sessionId);
  result.cleared = await clearOwed(prisma, refilled);
  const owed = new Set(
    owedRows
      .filter((row) => row.session.definitionWriteHashes === null)
      .map((row) => row.sessionId)
  );
  if (owed.size === 0) {
    return result;
  }
  let listingFailed = false;
  const entries = (
    options.listTranscriptEntries?.() ??
    collectTranscriptEntries(transcriptSources, {
      log,
      logPrefix: "definition-write backfill",
      onError: () => {
        listingFailed = true;
        result.errors++;
      },
    })
  ).filter((entry) => owed.has(entry.sessionId));
  const nextSyncWatermark = createSyncWatermarkClock();
  for (const entry of entries) {
    if (!shouldContinue()) {
      return result;
    }
    if (!owed.delete(entry.sessionId)) {
      continue;
    }
    const hashes = await walkedHashes(entry, log);
    if (!shouldContinue()) {
      return result;
    }
    result.walked++;
    try {
      const changed = await publishWalkedHashes(prisma, {
        sessionId: entry.sessionId,
        hashes: hashes.text,
        syncWatermark: nextSyncWatermark(),
      });
      result.updated += changed ? 1 : 0;
      result.errors += hashes.failed ? 1 : 0;
    } catch {
      log(`definition-write backfill: write failed for ${entry.sessionId}`);
      result.errors++;
    }
    await pauseAfterWrite();
  }
  if (!shouldContinue() || listingFailed) {
    return result;
  }
  result.cleared += await clearOwed(prisma, [...owed]);
  log(
    `definition-write backfill complete: owed=${result.owed} walked=${result.walked} updated=${result.updated} cleared=${result.cleared} errors=${result.errors}`
  );
  return result;
}

const OWED_CLEAR_CHUNK_SIZE = 500;

async function walkedHashes(
  entry: BackfillTranscriptEntry,
  log: (message: string) => void
): Promise<{ text: string | null | undefined; failed: boolean }> {
  let session: NormalizedSession | null;
  try {
    session = await entry.parse(entry.filePath);
  } catch {
    log(`definition-write backfill: parse error for ${entry.sessionId}`);
    return { text: undefined, failed: true };
  }
  return {
    text: session ? sessionDefinitionWritesText(session) : undefined,
    failed: false,
  };
}

async function publishWalkedHashes(
  prisma: DesktopPrisma,
  input: {
    sessionId: string;
    hashes: string | null | undefined;
    syncWatermark: string;
  }
): Promise<boolean> {
  let changed = false;
  await prisma.write((client) =>
    client.$transaction(async (tx) => {
      const stored = await tx.session.findUnique({
        where: { id: input.sessionId },
        select: { definitionWriteHashes: true },
      });
      if (
        stored?.definitionWriteHashes === null &&
        typeof input.hashes === "string"
      ) {
        await tx.session.update({
          where: { id: input.sessionId },
          data: { definitionWriteHashes: input.hashes },
          select: { id: true },
        });
        await advanceSessionSyncWatermark(
          tx,
          input.sessionId,
          input.syncWatermark
        );
        changed = true;
      }
      await tx.definitionWriteBackfillOwed.deleteMany({
        where: { sessionId: input.sessionId },
      });
    })
  );
  return changed;
}

async function clearOwed(
  prisma: DesktopPrisma,
  sessionIds: readonly string[]
): Promise<number> {
  let cleared = 0;
  for (
    let start = 0;
    start < sessionIds.length;
    start += OWED_CLEAR_CHUNK_SIZE
  ) {
    const chunk = sessionIds.slice(start, start + OWED_CLEAR_CHUNK_SIZE);
    cleared += await prisma.write((client) =>
      client.definitionWriteBackfillOwed
        .deleteMany({ where: { sessionId: { in: chunk } } })
        .then((deleted) => deleted.count)
    );
  }
  return cleared;
}
