import { writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import {
  type VibeCorpusTimeMap,
  vibeCorpusTimeMapPath,
} from "@repo/api/src/vibe-seed-corpus-time";
import {
  type StaleSessionSweepResult,
  sweepOrphanedSessions,
} from "../../src/main/database/session-maintenance.js";
import type { SqliteAgentDatabase } from "../../src/main/database/sqlite.js";
import { openSqliteAgentDatabase } from "../../src/main/database/sqlite.js";
import {
  assertBackfillsClean,
  runBootImport,
  runRehearsalBackfills,
  stageCorpusIntoTemp,
} from "../rehearsal-build-store";
import { rewriteStoreCorpus } from "./corpus-rewrite";
import {
  CORPUS_SESSION_SPANS_SQL,
  computeCorpusShiftMs,
  findCorpusIdleGaps,
  NEWEST_CORPUS_INSTANT_SQL,
  shiftEmbeddedSessionInstants,
  shiftStoreTimestamps,
} from "./corpus-time-shift";
import { settleStaleBranches } from "./settle-stale-branches";

export type GoldenStoreBuild = {
  readonly newestCorpusInstant: string;
  readonly corpusShiftMs: number;
  readonly sessionCount: number;
};

const IMPORT_RETENTION_DAYS = 36_500;

export async function buildShiftedGoldenStore(
  storePath: string,
  nowIso: string,
  log: (message: string) => void
): Promise<GoldenStoreBuild> {
  const importStartedAt = new Date().toISOString();
  const stagingDir = stageCorpusIntoTemp();
  const db = await openSqliteAgentDatabase({
    dataDir: storePath,
    detectBillingMode: () => "metered_api",
    retentionDays: IMPORT_RETENTION_DAYS,
    log,
  });
  try {
    await runBootImport(db, stagingDir, log);
    assertBackfillsClean(await runRehearsalBackfills(db, stagingDir, log));
    await db.whenBootMaintenanceSettled();
    const newestCorpusInstant = await readNewestCorpusInstant(db);
    const corpusShiftMs = computeCorpusShiftMs(newestCorpusInstant, nowIso);
    const idleGaps = findCorpusIdleGaps(
      await db.prisma.client.$queryRawUnsafe<
        { startedAt: string; lastActivityAt: string }[]
      >(CORPUS_SESSION_SPANS_SQL)
    );
    const shifted = await shiftStoreTimestamps(
      db.prisma,
      corpusShiftMs,
      importStartedAt,
      idleGaps
    );
    const timeMap: VibeCorpusTimeMap = {
      shiftMs: corpusShiftMs,
      importStartedAt,
      idleGaps,
    };
    writeFileSync(
      vibeCorpusTimeMapPath(storePath),
      `${JSON.stringify(timeMap, null, 2)}\n`
    );
    const embedded = await shiftEmbeddedSessionInstants(
      db.prisma,
      corpusShiftMs,
      importStartedAt,
      idleGaps
    );
    log(`shifted the instants inside ${embedded} session JSON value(s)`);
    log(
      `closed ${idleGaps.length} idle gap(s) in the corpus, ${Math.round(idleGaps.reduce((sum, gap) => sum + gap.closeMs, 0) / 86_400_000)} day(s) in all`
    );
    log(
      `shifted ${shifted.columnsShifted} time columns by ${corpusShiftMs} ms (newest corpus session ${newestCorpusInstant} -> ${nowIso})`
    );
    const rewrite = await rewriteStoreCorpus(db);
    log(
      `rewrote ${rewrite.valuesRewritten} corpus value(s) to Acme work, retitled ${rewrite.sessionsRetitled} session(s)`
    );
    log(
      `settled ${await settleStaleBranches(db, nowIso)} stale branch(es) through the pull request their session opened`
    );
    const closed = await closeIdleSessions(db, nowIso);
    log(
      `closed ${closed.swept} idle session(s) (${closed.heldBack} held back)`
    );
    const sessionIds = await readSessionIds(db);
    const recompute = await db.recomputeAnalyticsRollups(sessionIds);
    if (recompute.failed > 0) {
      throw new Error(
        `analytics recompute failed for ${recompute.failed} of ${recompute.attempted} shifted sessions`
      );
    }
    return {
      newestCorpusInstant,
      corpusShiftMs,
      sessionCount: sessionIds.length,
    };
  } finally {
    await db.close();
    await rm(stagingDir, { recursive: true, force: true });
  }
}

async function readNewestCorpusInstant(
  db: SqliteAgentDatabase
): Promise<string> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { newest: string | null }[]
  >(NEWEST_CORPUS_INSTANT_SQL);
  const newest = rows[0]?.newest;
  if (!newest) {
    throw new Error("the golden corpus imported zero sessions");
  }
  return newest;
}

async function readSessionIds(db: SqliteAgentDatabase): Promise<string[]> {
  const rows = await db.prisma.client.session.findMany({
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

export async function closeIdleSessions(
  db: SqliteAgentDatabase,
  nowIso: string
): Promise<StaleSessionSweepResult> {
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      "UPDATE sessions SET updated_at = last_activity_at WHERE last_activity_at > '2000' AND updated_at > last_activity_at"
    )
  );
  return sweepOrphanedSessions(db.prisma, nowIso);
}
