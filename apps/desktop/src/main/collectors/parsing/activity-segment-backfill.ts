import { statSync } from "node:fs";
import { upsertActivityMetricsRollup } from "../../database/activity-metrics.js";
import type { Prisma } from "../../database/generated/client.js";
import type { DesktopPrisma } from "../../database/prisma-client.js";
import { stampSegmentWorkItemRefs } from "../../database/segment-work-item-stamp.js";
import {
  advanceSessionSyncWatermark,
  createSyncWatermarkClock,
} from "../../database/session-sync-watermark.js";
import { persistActivitySegments } from "../../database/write-core-import-phases-usage.js";
import { sessionIdFromTranscriptPath as claudeSessionId } from "../claude/claude-home.js";
import { parseSessionFile as parseClaudeSession } from "../claude/claude-parser.js";
import { Harness, type NormalizedSession } from "../types.js";
import {
  ACTIVITY_CLASSIFIER_VERSION,
  classifyActivitySegments,
} from "./activity-segment-classifier.js";
import { loadExistingSessionIds } from "./backfill-existing-sessions.js";
import {
  type BackfillTranscriptEntry,
  BUILTIN_TRANSCRIPT_SOURCES,
  collectTranscriptEntries,
  type TranscriptSource,
} from "./transcript-sources.js";
import { extractWorkItemOccurrences } from "./work-item-occurrences.js";

const ACTIVITY_BACKFILL_WRITE_PAUSE_MS = 50;

export type ActivitySegmentBackfillResult = {
  scanned: number;
  captured: number;
  skipped: number;
  errors: number;
};

type RetilePublishInput = {
  sessionId: string;
  filePath: string;
  mtimeMs: number;
  syncWatermark: string;
};

async function publishRetiledSession(
  prisma: DesktopPrisma,
  input: RetilePublishInput,
  log: (message: string) => void
): Promise<RetilePublishOutcome> {
  let advertised = false;
  try {
    await prisma.write((client) =>
      client.$transaction(async (tx) => {
        await markActivitySegmentSeen(
          tx,
          input.sessionId,
          input.filePath,
          input.mtimeMs
        );
        advertised = await advanceSessionSyncWatermark(
          tx,
          input.sessionId,
          input.syncWatermark
        );
      })
    );
  } catch {
    log(`activity-segment backfill: publish failed for ${input.sessionId}`);
    return RetilePublishOutcome.Failed;
  }
  if (!advertised) {
    log(
      `activity-segment backfill: ${input.sessionId} re-tiled and rolled up, but its updated_at has no orderable successor, so the sync lane cannot be told until another write repairs that column`
    );
    return RetilePublishOutcome.Unadvertisable;
  }
  return RetilePublishOutcome.Published;
}

export function backfillChangedActivitySegmentProjection(
  summary: Pick<ActivitySegmentBackfillResult, "captured">
): boolean {
  return summary.captured > 0;
}

type ActivitySegmentSeen = {
  fileMtimeMs: number | null;
  classifierVersion: number;
};

async function loadActivitySegmentSeen(
  prisma: DesktopPrisma
): Promise<Map<string, ActivitySegmentSeen>> {
  const rows = await prisma.client.activitySegmentBackfillSeen.findMany({
    select: { sessionId: true, fileMtimeMs: true, classifierVersion: true },
  });
  const map = new Map<string, ActivitySegmentSeen>();
  for (const row of rows) {
    map.set(row.sessionId, {
      fileMtimeMs: row.fileMtimeMs == null ? null : Number(row.fileMtimeMs),
      classifierVersion: row.classifierVersion,
    });
  }
  return map;
}

async function markActivitySegmentSeen(
  tx: Prisma.TransactionClient,
  sessionId: string,
  filePath: string,
  mtimeMs: number
): Promise<void> {
  const fields = {
    filePath,
    fileMtimeMs: BigInt(mtimeMs),
    classifierVersion: ACTIVITY_CLASSIFIER_VERSION,
    scannedAt: new Date().toISOString(),
  };
  await tx.activitySegmentBackfillSeen.upsert({
    where: { sessionId },
    create: { sessionId, ...fields },
    update: fields,
    select: { sessionId: true },
  });
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: transcript scanning + mtime/version HWM guard + atomic re-tile is inherently branchy (mirrors artifact-link-backfill)
export async function backfillActivitySegmentsFromTranscripts(
  prisma: DesktopPrisma,
  options?: {
    log?: (msg: string) => void;
    listTranscriptFiles?: () => string[];
    sessionIdFromPath?: (filePath: string) => string;
    harness?: Harness;
    parseSessionFile?: (filePath: string) => Promise<NormalizedSession | null>;
    cooperativeDelay?: (ms: number) => Promise<void>;
    shouldContinue?: () => boolean;
    transcriptSources?: TranscriptSource[];
  }
): Promise<ActivitySegmentBackfillResult> {
  const log = options?.log ?? (() => {});
  const pauseAfterWrite = () =>
    options?.cooperativeDelay?.(ACTIVITY_BACKFILL_WRITE_PAUSE_MS) ??
    Promise.resolve();
  const shouldContinue = options?.shouldContinue ?? (() => true);
  const result: ActivitySegmentBackfillResult = {
    scanned: 0,
    captured: 0,
    skipped: 0,
    errors: 0,
  };
  const now = new Date().toISOString();

  let transcriptEntries: BackfillTranscriptEntry[];
  if (options?.listTranscriptFiles) {
    const parseTranscript = options.parseSessionFile ?? parseClaudeSession;
    const sessionIdFromPath = options.sessionIdFromPath ?? claudeSessionId;
    const injectedHarness = options.harness ?? Harness.Claude;
    transcriptEntries = options.listTranscriptFiles().map((filePath) => ({
      filePath,
      sessionId: sessionIdFromPath(filePath),
      harness: injectedHarness,
      parse: parseTranscript,
    }));
  } else {
    const listedSources =
      options?.transcriptSources ?? BUILTIN_TRANSCRIPT_SOURCES;
    const sources = options?.parseSessionFile
      ? listedSources.map((s) => ({
          ...s,
          parse: options.parseSessionFile!,
        }))
      : listedSources;
    transcriptEntries = collectTranscriptEntries(sources, {
      log,
      logPrefix: "activity-segment backfill",
      onError: () => {
        result.errors++;
      },
    });
  }

  if (transcriptEntries.length === 0) {
    return result;
  }

  const existingSessionIds = await loadExistingSessionIds(prisma);

  let seenBySession: Map<string, ActivitySegmentSeen>;
  try {
    seenBySession = await loadActivitySegmentSeen(prisma);
  } catch {
    seenBySession = new Map();
  }

  const nextSyncWatermark = createSyncWatermarkClock();

  for (const {
    filePath,
    sessionId,
    harness,
    parse: parseTranscript,
  } of transcriptEntries) {
    if (!shouldContinue()) {
      return result;
    }

    if (existingSessionIds && !existingSessionIds.has(sessionId)) {
      result.skipped++;
      continue;
    }

    let mtimeMs: number;
    try {
      mtimeMs = Math.floor(statSync(filePath).mtimeMs);
    } catch {
      continue;
    }

    const seen = seenBySession.get(sessionId);
    if (
      seen &&
      seen.fileMtimeMs === mtimeMs &&
      seen.classifierVersion >= ACTIVITY_CLASSIFIER_VERSION
    ) {
      result.skipped++;
      continue;
    }

    result.scanned++;

    let session: NormalizedSession | null;
    try {
      session = await parseTranscript(filePath);
    } catch {
      log(`activity-segment backfill: parse error for ${sessionId}`);
      result.errors++;
      continue;
    }

    if (!session) {
      if (!shouldContinue()) {
        return result;
      }
      try {
        await prisma.write((client) =>
          client.$transaction((tx) =>
            markActivitySegmentSeen(tx, sessionId, filePath, mtimeMs)
          )
        );
      } catch {
        result.errors++;
      }
      await pauseAfterWrite();
      continue;
    }

    const segments = classifyActivitySegments(session, harness);
    if (!shouldContinue()) {
      return result;
    }

    try {
      await prisma.write((client) =>
        client.$transaction(async (tx) => {
          await persistActivitySegments(tx, sessionId, segments, now);
          await stampSegmentWorkItemRefs(
            tx,
            sessionId,
            extractWorkItemOccurrences(session)
          );
          await upsertActivityMetricsRollup(tx, sessionId, now);
        })
      );
      result.captured += 1;
      const published = await publishRetiledSession(
        prisma,
        { sessionId, filePath, mtimeMs, syncWatermark: nextSyncWatermark() },
        log
      );
      if (published !== RetilePublishOutcome.Published) {
        result.errors += 1;
      }
    } catch {
      log(`activity-segment backfill: persist failed for ${sessionId}`);
      result.errors++;
    }
    await pauseAfterWrite();
  }

  log(
    `activity-segment backfill complete: scanned=${result.scanned} captured=${result.captured} skipped=${result.skipped} errors=${result.errors}`
  );
  return result;
}

export const RetilePublishOutcome = {
  Published: "published",
  Unadvertisable: "unadvertisable",
  Failed: "failed",
} as const;
export type RetilePublishOutcome =
  (typeof RetilePublishOutcome)[keyof typeof RetilePublishOutcome];
