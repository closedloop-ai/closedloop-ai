import { statSync } from "node:fs";
import { ArtifactRefMethod } from "@repo/api/src/types/session-artifact-link";
import { parseJsonObjectText } from "../../agent-sync/agent-sync-json-text.js";
import {
  buildRepoResolver,
  persistArtifactLinks,
  type RepoResolver,
} from "../../database/artifact-link-persistence.js";
import type { Prisma } from "../../database/generated/client.js";
import { NORMALIZED_PR_LINK_METHOD } from "../../database/pr-link-maintenance.js";
import type { DesktopPrisma } from "../../database/prisma-client.js";
import { stampSegmentWorkItemRefs } from "../../database/segment-work-item-stamp.js";
import {
  bumpSessionsUpdatedAt,
  chunkWatermark,
} from "../../database/session-sync-watermark.js";
import {
  MONITORED_ACTIVITY_ONLY_METADATA_KEY,
  monitoredActivityOnlyMetadata,
} from "../../database/synced-monitored-session-activity.js";
import {
  sessionIdFromTranscriptPath as claudeSessionId,
  getProjectsDir,
  listAllTranscriptFiles as listClaudeTranscripts,
} from "../claude/claude-home.js";
import { parseSessionFile as parseClaudeSession } from "../claude/claude-parser.js";
import {
  sessionIdFromRolloutPath as codexSessionId,
  getCodexArchivedDir,
  getCodexSessionsDir,
  listAllRolloutFiles as listCodexTranscripts,
} from "../codex/codex-home.js";
import { parseRolloutFile as parseCodexSession } from "../codex/codex-parser.js";
import {
  sessionIdFromTranscriptPath as cursorSessionId,
  getCursorProjectsDir,
  listAllTranscriptFiles as listCursorTranscripts,
} from "../cursor/cursor-home.js";
import { parseTranscriptFile as parseCursorSession } from "../cursor/cursor-parser.js";
import { isImportableSourcePath } from "../engine/source-admission.js";
import type { NormalizedSession } from "../types.js";
import { extractArtifactRefs } from "./artifact-ref-extractor.js";
import { EXTRACTOR_VERSION } from "./artifact-ref-extractor-version.js";
import { extractWorkItemOccurrences } from "./work-item-occurrences.js";

type TranscriptSource = {
  listFiles: () => string[];
  sessionIdFromPath: (filePath: string) => string;
  parse: (filePath: string) => Promise<NormalizedSession | null>;
  sourceRoots: () => string[];
};

const BUILTIN_TRANSCRIPT_SOURCES: TranscriptSource[] = [
  {
    listFiles: listClaudeTranscripts,
    sessionIdFromPath: claudeSessionId,
    parse: parseClaudeSession,
    sourceRoots: () => [getProjectsDir()],
  },
  {
    listFiles: listCodexTranscripts,
    sessionIdFromPath: codexSessionId,
    parse: parseCodexSession,
    sourceRoots: () => [getCodexSessionsDir(), getCodexArchivedDir()],
  },
  {
    listFiles: listCursorTranscripts,
    sessionIdFromPath: cursorSessionId,
    parse: parseCursorSession,
    sourceRoots: () => [getCursorProjectsDir()],
  },
];

export type BackfillResult = {
  captured: number;
  deduped: number;
  scanned: number;
  skipped: number;
  errors: number;
  touchedForMarkers: number;
  touchedForMarkerSessionIds: string[];
};

const NON_REDERIVED_LINK_METHODS = [
  ArtifactRefMethod.LaunchMetadata,
  NORMALIZED_PR_LINK_METHOD,
  "pull_requests_fold",
  "branch_pr_association",
] as const;

const NON_REDERIVED_LINK_METHODS_PLACEHOLDERS = NON_REDERIVED_LINK_METHODS.map(
  (_, index) => `$${index + 2}`
).join(", ");

type BackfillSeenRow = {
  file_mtime_ms: number;
  extractor_version: number;
};

type RawBackfillSeenRow = {
  file_mtime_ms: number | bigint | null;
  extractor_version: number | bigint | null;
};

function normalizeBackfillSeenRow(row: RawBackfillSeenRow): BackfillSeenRow {
  return {
    file_mtime_ms: Number(row.file_mtime_ms ?? 0),
    extractor_version: Number(row.extractor_version ?? 0),
  };
}

async function getBackfillSeen(
  prisma: DesktopPrisma,
  sessionId: string
): Promise<BackfillSeenRow | null> {
  const rows = await prisma.client.$queryRawUnsafe<RawBackfillSeenRow[]>(
    "SELECT file_mtime_ms, extractor_version FROM artifact_link_backfill_seen WHERE session_id = $1",
    sessionId
  );
  const row = rows[0];
  return row ? normalizeBackfillSeenRow(row) : null;
}

async function markBackfillSeen(
  tx: Prisma.TransactionClient,
  sessionId: string,
  filePath: string,
  mtimeMs: number
): Promise<void> {
  await tx.$executeRawUnsafe(
    `INSERT INTO artifact_link_backfill_seen
       (session_id, file_path, file_mtime_ms, extractor_version, scanned_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT(session_id) DO UPDATE SET
       file_path = EXCLUDED.file_path,
       file_mtime_ms = EXCLUDED.file_mtime_ms,
       extractor_version = EXCLUDED.extractor_version,
       scanned_at = EXCLUDED.scanned_at`,
    sessionId,
    filePath,
    mtimeMs,
    EXTRACTOR_VERSION,
    new Date().toISOString()
  );
}

type BackfillTranscriptEntry = {
  filePath: string;
  sessionId: string;
  parse: (filePath: string) => Promise<NormalizedSession | null>;
};

async function collectAllTranscriptEntries(
  sources: TranscriptSource[],
  log: (msg: string) => void,
  result: BackfillResult,
  cooperativeDelay?: (ms: number) => Promise<void>
): Promise<BackfillTranscriptEntry[]> {
  const entries: BackfillTranscriptEntry[] = [];
  for (const source of sources) {
    let files: string[];
    try {
      files = source.listFiles();
    } catch (e) {
      log(
        `artifact-link backfill: failed to list files for source (${source.sourceRoots()[0] ?? "unknown"}): ${e instanceof Error ? e.message : String(e)}`
      );
      result.errors++;
      continue;
    }
    const roots = source.sourceRoots();
    const beforeCount = entries.length;
    for (const filePath of files) {
      if (!isImportableSourcePath(filePath, roots)) {
        continue;
      }
      entries.push({
        filePath,
        sessionId: source.sessionIdFromPath(filePath),
        parse: source.parse,
      });
    }
    if (files.length > 0) {
      log(
        `artifact-link backfill: discovered ${files.length} transcripts (${entries.length - beforeCount} importable) from ${roots[0] ?? "unknown"}`
      );
    }
    await cooperativeDelay?.(ARTIFACT_BACKFILL_WRITE_PAUSE_MS);
  }
  return entries;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: transcript scanning + mtime guard + batch persist is inherently branchy
export async function backfillArtifactLinksFromTranscripts(
  prisma: DesktopPrisma,
  options?: {
    log?: (msg: string) => void;
    listTranscriptFiles?: () => string[];
    sessionIdFromPath?: (filePath: string) => string;
    parseSessionFile?: (filePath: string) => Promise<NormalizedSession | null>;
    cooperativeDelay?: (ms: number) => Promise<void>;
    shouldContinue?: () => boolean;
    transcriptSources?: TranscriptSource[];
  }
): Promise<BackfillResult> {
  const log = options?.log ?? (() => {});
  const pauseAfterWrite = () =>
    options?.cooperativeDelay?.(ARTIFACT_BACKFILL_WRITE_PAUSE_MS) ??
    Promise.resolve();
  const shouldContinue = options?.shouldContinue ?? (() => true);
  const result: BackfillResult = {
    captured: 0,
    deduped: 0,
    scanned: 0,
    skipped: 0,
    errors: 0,
    touchedForMarkers: 0,
    touchedForMarkerSessionIds: [],
  };
  const now = new Date().toISOString();

  let transcriptEntries: BackfillTranscriptEntry[];
  if (options?.listTranscriptFiles) {
    const parseTranscript = options.parseSessionFile ?? parseClaudeSession;
    const sessionIdFromPath = options.sessionIdFromPath ?? claudeSessionId;
    transcriptEntries = options.listTranscriptFiles().map((filePath) => ({
      filePath,
      sessionId: sessionIdFromPath(filePath),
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
    transcriptEntries = await collectAllTranscriptEntries(
      sources,
      log,
      result,
      options?.cooperativeDelay
    );
  }

  if (transcriptEntries.length === 0) {
    await runMarkerTouchMaintenance(prisma, result, shouldContinue, now, {
      cooperativeDelay: options?.cooperativeDelay,
    });
    return result;
  }

  let existingSessionIds: Set<string> | null = null;
  try {
    const rows = await prisma.client.$queryRawUnsafe<{ id: string }[]>(
      "SELECT id FROM sessions"
    );
    existingSessionIds = new Set(rows.map((row) => row.id));
  } catch {
    existingSessionIds = null;
  }

  let seenBySessionId: Map<string, BackfillSeenRow> | null = null;
  try {
    const rows = await prisma.client.$queryRawUnsafe<
      ({ session_id: string } & RawBackfillSeenRow)[]
    >(
      "SELECT session_id, file_mtime_ms, extractor_version FROM artifact_link_backfill_seen"
    );
    seenBySessionId = new Map(
      rows.map((row) => [row.session_id, normalizeBackfillSeenRow(row)])
    );
  } catch {
    seenBySessionId = null;
  }

  let repoResolver = await tryBuildRepoResolver(prisma);

  let transcriptsSinceYield = 0;
  let syncBumpIndex = 0;
  for (const {
    filePath,
    sessionId,
    parse: parseTranscript,
  } of transcriptEntries) {
    if (!shouldContinue()) {
      return result;
    }

    if (++transcriptsSinceYield >= ARTIFACT_BACKFILL_YIELD_EVERY_TRANSCRIPTS) {
      transcriptsSinceYield = 0;
      await pauseAfterWrite();
      const refreshed = await tryBuildRepoResolver(prisma);
      if (refreshed) {
        repoResolver = refreshed;
      }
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

    try {
      const seen = seenBySessionId
        ? (seenBySessionId.get(sessionId) ?? null)
        : await getBackfillSeen(prisma, sessionId);
      if (!shouldContinue()) {
        return result;
      }
      if (
        seen &&
        seen.file_mtime_ms === mtimeMs &&
        seen.extractor_version >= EXTRACTOR_VERSION
      ) {
        result.skipped++;
        continue;
      }
    } catch {
      result.errors++;
      continue;
    }

    result.scanned++;

    let session: NormalizedSession | null;
    try {
      session = await parseTranscript(filePath);
    } catch {
      log(`artifact-link backfill: parse error for ${sessionId}`);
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
            markBackfillSeen(tx, sessionId, filePath, mtimeMs)
          )
        );
      } catch {
        result.errors++;
      }
      await pauseAfterWrite();
      continue;
    }

    const refs = extractArtifactRefs(session, now);
    const regularRefs = refs.filter((ref) => !ref.monitoredActivityOnly);
    if (!shouldContinue()) {
      return result;
    }

    try {
      await prisma.write((client) =>
        client.$transaction(async (tx) => {
          const projectionsBefore = await readRederivedLinkProjections(
            tx,
            sessionId
          );
          await tx.$executeRawUnsafe(
            `DELETE FROM session_artifact_links
           WHERE session_id = $1
             AND method NOT IN (${NON_REDERIVED_LINK_METHODS_PLACEHOLDERS})`,
            sessionId,
            ...NON_REDERIVED_LINK_METHODS
          );
          const { captured, droppedUnresolvedBareRepo, droppedPastWireBound } =
            regularRefs.length === 0
              ? {
                  captured: 0,
                  droppedUnresolvedBareRepo: false,
                  droppedPastWireBound: 0,
                }
              : await persistArtifactLinks(
                  tx,
                  sessionId,
                  regularRefs,
                  now,
                  log,
                  repoResolver
                );
          if (captured !== regularRefs.length - droppedPastWireBound) {
            throw new Error("partial artifact-link persistence");
          }
          const activityOnlyMetadataChanged =
            await replaceMonitoredActivityOnlyMetadata(tx, sessionId, refs);
          if (!droppedUnresolvedBareRepo) {
            await markBackfillSeen(tx, sessionId, filePath, mtimeMs);
          }
          const changedRefs = await stampSegmentWorkItemRefs(
            tx,
            sessionId,
            extractWorkItemOccurrences(session)
          );
          const projectionsAfter = await readRederivedLinkProjections(
            tx,
            sessionId
          );
          const linkProjectionsChanged = !areLinkProjectionsEqual(
            projectionsBefore,
            projectionsAfter
          );
          if (
            changedRefs > 0 ||
            linkProjectionsChanged ||
            activityOnlyMetadataChanged
          ) {
            await bumpSessionsUpdatedAt(
              tx,
              [sessionId],
              chunkWatermark(now, syncBumpIndex)
            );
            syncBumpIndex += 1;
          }
          result.captured += captured;
          result.deduped += regularRefs.length - captured;
        })
      );
    } catch {
      log(`artifact-link backfill: persist failed for ${sessionId}`);
      result.errors++;
    }
    await pauseAfterWrite();
  }

  await runMarkerTouchMaintenance(prisma, result, shouldContinue, now, {
    cooperativeDelay: options?.cooperativeDelay,
  });
  log(
    `artifact-link backfill complete: scanned=${result.scanned} captured=${result.captured} deduped=${result.deduped} skipped=${result.skipped} errors=${result.errors} touchedForMarkers=${result.touchedForMarkers}`
  );
  return result;
}

const ARTIFACT_BACKFILL_WRITE_PAUSE_MS = 50;
const ARTIFACT_BACKFILL_YIELD_EVERY_TRANSCRIPTS = 50;
const SESSION_ARTIFACT_MARKER_TOUCH_REVISION = 2;
const SESSION_ARTIFACT_MARKER_TOUCH_SOURCE_PREFIX = `desktop_session_artifact_markers:v${SESSION_ARTIFACT_MARKER_TOUCH_REVISION}:`;
const SESSION_ARTIFACT_MARKER_TOUCH_BATCH_SIZE = 100;
const SESSION_ARTIFACT_MARKER_TOUCH_MAX_PER_RUN = 500;

type MarkerTouchCandidateRow = {
  session_id: string;
  marker_state: string;
};

export function backfillChangedSessionProjection(
  summary: Pick<BackfillResult, "captured"> & Partial<BackfillResult>
): boolean {
  return summary.captured > 0 || (summary.touchedForMarkers ?? 0) > 0;
}

export async function touchSessionsWithArtifactMarkerLinks(
  prisma: DesktopPrisma,
  now: string,
  options?: {
    cooperativeDelay?: (ms: number) => Promise<void>;
    shouldContinue?: () => boolean;
  }
): Promise<string[]> {
  const shouldContinue = options?.shouldContinue ?? (() => true);
  const pauseAfterBatch = () =>
    options?.cooperativeDelay?.(ARTIFACT_BACKFILL_WRITE_PAUSE_MS) ??
    Promise.resolve();
  const touchedSessionIds: string[] = [];

  while (
    shouldContinue() &&
    touchedSessionIds.length < SESSION_ARTIFACT_MARKER_TOUCH_MAX_PER_RUN
  ) {
    const remainingLimit =
      SESSION_ARTIFACT_MARKER_TOUCH_MAX_PER_RUN - touchedSessionIds.length;
    const batchLimit = Math.min(
      SESSION_ARTIFACT_MARKER_TOUCH_BATCH_SIZE,
      remainingLimit
    );
    const candidates = await prisma.client.$queryRawUnsafe<
      MarkerTouchCandidateRow[]
    >(
      `
        SELECT projected.session_id, projected.marker_state
        FROM (
          SELECT marker_rows.session_id, GROUP_CONCAT(marker_rows.marker_key, char(10) ORDER BY marker_rows.marker_key ASC) AS marker_state
          FROM (
            SELECT
              s.id AS session_id,
              a.kind
                || '|relation=' || COALESCE(sal.relation, '')
                || '|repo=' || COALESCE(a.repo_full_name, '')
                || '|pr=' || COALESCE(a.pr_number, '')
                || '|sha=' || COALESCE(a.sha, '')
                || '|title=' || COALESCE(a.title, '')
                || '|linkObserved=' || COALESCE(sal.observed_at, '')
                || '|committed=' || COALESCE(a.committed_at, '')
                || '|artifactObserved=' || COALESCE(a.observed_at, '')
                || '|lastSeen=' || COALESCE(a.last_seen_at, '') AS marker_key
            FROM sessions s
            JOIN session_artifact_links sal ON sal.session_id = s.id
            JOIN artifacts a ON a.id = sal.artifact_id
            WHERE (
              (a.kind = 'commit' AND sal.relation = 'created' AND a.sha IS NOT NULL AND a.sha <> '')
              OR (
                a.kind = 'pull_request'
                AND sal.relation IN ('created', 'workspace')
                AND a.repo_full_name IS NOT NULL
                AND a.repo_full_name <> ''
                AND a.pr_number IS NOT NULL
              )
            )
          ) marker_rows
          GROUP BY marker_rows.session_id
        ) projected
        LEFT JOIN sync_state marker_seen
          ON marker_seen.source_key = $1 || projected.session_id || ':' || projected.marker_state
        WHERE marker_seen.source_key IS NULL
        ORDER BY projected.session_id ASC
        LIMIT $2
      `,
      SESSION_ARTIFACT_MARKER_TOUCH_SOURCE_PREFIX,
      batchLimit
    );
    const batchSessionIds = candidates.map((row) => row.session_id);
    if (batchSessionIds.length === 0) {
      break;
    }
    if (!shouldContinue()) {
      break;
    }

    await prisma.write((client) =>
      client.$transaction(async (tx) => {
        const updatePlaceholders = batchSessionIds
          .map((_, index) => `$${index + 2}`)
          .join(", ");
        await tx.$executeRawUnsafe(
          `UPDATE sessions SET updated_at = $1 WHERE id IN (${updatePlaceholders})`,
          now,
          ...batchSessionIds
        );
        for (const row of candidates) {
          await tx.$executeRawUnsafe(
            `INSERT OR IGNORE INTO sync_state
             (source_key, observed_top_updated_at, observed_ids_at_top_updated_at, data_revision, updated_at)
           VALUES ($1, $2, $3, $4, $5)`,
            `${SESSION_ARTIFACT_MARKER_TOUCH_SOURCE_PREFIX}${row.session_id}:${row.marker_state}`,
            now,
            "[]",
            SESSION_ARTIFACT_MARKER_TOUCH_REVISION,
            now
          );
        }
      })
    );
    touchedSessionIds.push(...batchSessionIds);
    await pauseAfterBatch();
  }

  return touchedSessionIds;
}

async function runMarkerTouchMaintenance(
  prisma: DesktopPrisma,
  result: BackfillResult,
  shouldContinue: () => boolean,
  now: string,
  options?: {
    cooperativeDelay?: (ms: number) => Promise<void>;
  }
): Promise<void> {
  if (!shouldContinue()) {
    return;
  }
  try {
    const touchedSessionIds = await touchSessionsWithArtifactMarkerLinks(
      prisma,
      now,
      {
        cooperativeDelay: options?.cooperativeDelay,
        shouldContinue,
      }
    );
    result.touchedForMarkers = touchedSessionIds.length;
    result.touchedForMarkerSessionIds = touchedSessionIds;
  } catch {
    result.errors++;
  }
}

async function tryBuildRepoResolver(
  prisma: DesktopPrisma
): Promise<RepoResolver | undefined> {
  try {
    return await buildRepoResolver(prisma.client);
  } catch {
    return undefined;
  }
}

async function readRederivedLinkProjections(
  tx: Prisma.TransactionClient,
  sessionId: string
): Promise<Map<string, string>> {
  const rows = await tx.$queryRawUnsafe<
    {
      artifact_id: string;
      relation: string;
      method: string;
      is_primary: number | bigint | boolean | null;
      status: string | null;
      observed_at: string | null;
      monitored_activity: string | null;
      base_ref: string | null;
    }[]
  >(
    `SELECT l.artifact_id, l.relation, l.method, l.is_primary, l.status,
            l.observed_at, a.base_ref,
            CASE
              WHEN json_valid(l.evidence)
                THEN json_extract(l.evidence, '$.monitoredSessionActivity')
              ELSE NULL
            END AS monitored_activity
       FROM session_artifact_links l
       JOIN artifacts a ON a.id = l.artifact_id
      WHERE l.session_id = $1
        AND l.method NOT IN (${NON_REDERIVED_LINK_METHODS_PLACEHOLDERS})`,
    sessionId,
    ...NON_REDERIVED_LINK_METHODS
  );
  const projectionByLink = new Map<string, string>();
  for (const row of rows) {
    projectionByLink.set(
      JSON.stringify([row.artifact_id, row.relation]),
      JSON.stringify([
        row.method,
        Boolean(row.is_primary),
        row.status,
        row.observed_at,
        row.monitored_activity,
        row.base_ref,
      ])
    );
  }
  return projectionByLink;
}

async function replaceMonitoredActivityOnlyMetadata(
  tx: Prisma.TransactionClient,
  sessionId: string,
  refs: Parameters<typeof monitoredActivityOnlyMetadata>[0]
): Promise<boolean> {
  const [row] = await tx.$queryRawUnsafe<{ metadata: string | null }[]>(
    "SELECT metadata FROM sessions WHERE id = $1",
    sessionId
  );
  const current = parseJsonObjectText(row?.metadata ?? null) ?? {};
  const next = { ...current };
  Reflect.deleteProperty(next, MONITORED_ACTIVITY_ONLY_METADATA_KEY);
  Object.assign(next, monitoredActivityOnlyMetadata(refs));
  const currentText = JSON.stringify(current);
  const nextText = JSON.stringify(next);
  if (currentText === nextText) {
    return false;
  }
  await tx.$executeRawUnsafe(
    "UPDATE sessions SET metadata = $1 WHERE id = $2",
    nextText,
    sessionId
  );
  return true;
}

function areLinkProjectionsEqual(
  before: Map<string, string>,
  after: Map<string, string>
): boolean {
  if (before.size !== after.size) {
    return false;
  }
  for (const [key, projection] of before) {
    if (after.get(key) !== projection) {
      return false;
    }
  }
  return true;
}
