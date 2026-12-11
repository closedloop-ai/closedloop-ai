import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type VibeCorpusTimeMap,
  vibeCorpusTimeMapPath,
  vibeCorpusTimeMapSchema,
} from "@repo/api/src/vibe-seed-corpus-time";
import {
  pickVibeCorpusMainTranscript,
  vibeCorpusTranscriptText,
} from "@repo/api/src/vibe-seed-corpus-transcript";
import { sessionIdFromTranscriptPath } from "../../src/main/collectors/claude/claude-home.js";
import { sessionIdFromRolloutPath } from "../../src/main/collectors/codex/codex-home.js";
import { createCatchupCache } from "../../src/main/collectors/engine/catchup-cache.js";
import type { IngestStorePort } from "../../src/main/collectors/engine/ingest-store-port.js";
import { ACTIVITY_CLASSIFIER_VERSION } from "../../src/main/collectors/parsing/activity-segment-classifier.js";
import { EXTRACTOR_VERSION } from "../../src/main/collectors/parsing/artifact-ref-extractor-version.js";
import { resolveIngestStoreProvider } from "../../src/main/dashboard/ingest-store-provider.js";
import {
  openSqliteAgentDatabase,
  type SqliteAgentDatabase,
} from "../../src/main/database/sqlite.js";
import {
  TRANSCRIPT_MAIN_FILE_KEY,
  TranscriptSourceHarness,
} from "../../src/main/transcript-sync/transcript-sync-types.js";

export const VIBE_GOLDEN_CORPUS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "packages",
  "golden-sessions"
);

export type WrittenTranscripts = {
  readonly written: number;
  readonly dropped: number;
};

export async function writeSeededTranscripts(
  storePath: string,
  corpusDir: string,
  log: (message: string) => void
): Promise<WrittenTranscripts> {
  const timeMap = readTimeMap(storePath);
  const db = await openSqliteAgentDatabase({
    dataDir: storePath,
    detectBillingMode: () => "metered_api",
    log,
  });
  try {
    const rows = await db.prisma.client.transcriptSyncState.findMany({
      where: { fileKey: TRANSCRIPT_MAIN_FILE_KEY },
      select: {
        externalSessionId: true,
        sourceHarness: true,
        sourcePath: true,
      },
      orderBy: { externalSessionId: "asc" },
    });
    const unsourced: string[] = [];
    const written: WrittenFile[] = [];
    for (const row of rows) {
      const source = mainTranscriptSource(corpusDir, row.externalSessionId);
      if (source === null) {
        unsourced.push(row.externalSessionId);
        continue;
      }
      mkdirSync(path.dirname(row.sourcePath), { recursive: true });
      writeFileSync(
        row.sourcePath,
        vibeCorpusTranscriptText(readFileSync(source, "utf8"), timeMap)
      );
      written.push({ harness: row.sourceHarness, filePath: row.sourcePath });
    }
    await recordInCatchupCaches(db, written, log);
    await markWrittenFilesSeen(db, written);
    if (unsourced.length > 0) {
      await db.prisma.write((client) =>
        client.transcriptSyncState.deleteMany({
          where: {
            fileKey: TRANSCRIPT_MAIN_FILE_KEY,
            externalSessionId: { in: unsourced },
          },
        })
      );
    }
    return { written: written.length, dropped: unsourced.length };
  } finally {
    await db.close();
  }
}

function mainTranscriptSource(
  corpusDir: string,
  externalSessionId: string
): string | null {
  const rawDir = path.join(corpusDir, externalSessionId, "raw");
  if (!existsSync(rawDir)) {
    return null;
  }
  const match = pickVibeCorpusMainTranscript(
    readdirSync(rawDir),
    externalSessionId
  );
  return match === null ? null : path.join(rawDir, match);
}

function readTimeMap(storePath: string): VibeCorpusTimeMap {
  return vibeCorpusTimeMapSchema.parse(
    JSON.parse(readFileSync(vibeCorpusTimeMapPath(storePath), "utf8"))
  );
}

async function recordInCatchupCaches(
  db: SqliteAgentDatabase,
  written: readonly WrittenFile[],
  log: (message: string) => void
): Promise<void> {
  const provider = await resolveIngestStoreProvider({ database: db, log });
  for (const harness of SESSION_ID_FROM_PATH.keys()) {
    const paths = written
      .filter((file) => file.harness === harness)
      .map((file) => file.filePath);
    if (paths.length === 0) {
      continue;
    }
    const port = provider.catchupCache(harness);
    let saved: Promise<boolean> = Promise.resolve(true);
    const recording: IngestStorePort = {
      get hydrated() {
        return port.hydrated;
      },
      save: (snapshot) => {
        saved = port.save(snapshot);
        return saved;
      },
    };
    const cache = createCatchupCache({ store: recording });
    for (const filePath of paths) {
      cache.markSeen(filePath);
    }
    cache.flush();
    if (!(await saved)) {
      throw new Error(`could not record the ${harness} catchup cache`);
    }
  }
}

async function markWrittenFilesSeen(
  db: SqliteAgentDatabase,
  written: readonly WrittenFile[]
): Promise<void> {
  const markers = written.flatMap(({ harness, filePath }) => {
    const sessionIdFromPath = SESSION_ID_FROM_PATH.get(harness);
    return sessionIdFromPath === undefined
      ? []
      : [
          {
            sessionId: sessionIdFromPath(filePath),
            filePath,
            fileMtimeMs: BigInt(Math.floor(statSync(filePath).mtimeMs)),
          },
        ];
  });
  const imported = new Set(
    (
      await db.prisma.client.session.findMany({
        where: { id: { in: markers.map((marker) => marker.sessionId) } },
        select: { id: true },
      })
    ).map((session) => session.id)
  );
  const scannedAt = new Date().toISOString();
  for (const { sessionId, ...seen } of markers) {
    if (!imported.has(sessionId)) {
      continue;
    }
    const select = { sessionId: true };
    await db.prisma.write((client) =>
      client.$transaction([
        client.artifactLinkBackfillSeen.upsert({
          where: { sessionId },
          create: {
            sessionId,
            ...seen,
            extractorVersion: EXTRACTOR_VERSION,
            scannedAt,
          },
          update: seen,
          select,
        }),
        client.activitySegmentBackfillSeen.upsert({
          where: { sessionId },
          create: {
            sessionId,
            ...seen,
            classifierVersion: ACTIVITY_CLASSIFIER_VERSION,
            scannedAt,
          },
          update: seen,
          select,
        }),
      ])
    );
  }
}

type WrittenFile = {
  readonly harness: string;
  readonly filePath: string;
};

const SESSION_ID_FROM_PATH: ReadonlyMap<string, (filePath: string) => string> =
  new Map([
    [TranscriptSourceHarness.Claude, sessionIdFromTranscriptPath],
    [TranscriptSourceHarness.Codex, sessionIdFromRolloutPath],
  ]);
