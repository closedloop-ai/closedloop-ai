import { mkdtempSync, readdirSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Harness, type NormalizedSession } from "@repo/lib/harness/types";
import { sessionIdFromRolloutPath } from "../src/main/collectors/codex/codex-home.js";
import { parseRolloutFile } from "../src/main/collectors/codex/codex-parser.js";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import {
  classifyRawFiles,
  listDossierDirs,
} from "../src/main/collectors/golden/corpus-layout.js";
import {
  createGoldenCollectors,
  stageGoldenCorpus,
} from "../src/main/collectors/golden/golden-collectors.js";
import { backfillActivitySegmentsFromTranscripts } from "../src/main/collectors/parsing/activity-segment-backfill.js";
import { backfillArtifactLinksFromTranscripts } from "../src/main/collectors/parsing/artifact-link-backfill.js";
import {
  BRANCH_WRITE_METHOD_VALUES,
  DESKTOP_AGENT_STATUS,
  sqlStringList,
} from "../src/main/database/db-constants.js";
import type { ProjectionTarget as CanonicalProjectionTarget } from "../src/main/database/derived-projection-revision.js";
import type { SessionIdentity } from "../src/main/database/session-owner-identity.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

export const REHEARSAL_NOW_ISO = "2027-01-01T00:00:00.000Z";

export const REHEARSAL_STORE_FILE = "agent-dashboard.sqlite";

export const REHEARSAL_MANIFEST_FILE = "manifest.json";

export const REHEARSAL_PROJECTION_TARGET = {
  Sessions: "sessions",
  Branches: "branches",
  Owner: "owner",
  Aggregate: "aggregate",
} as const;

export type RehearsalProjectionTarget =
  (typeof REHEARSAL_PROJECTION_TARGET)[keyof typeof REHEARSAL_PROJECTION_TARGET];

export type RehearsalProjectionCounts = Record<
  CanonicalProjectionTarget,
  number
>;

export type RehearsalSessionState = {
  id: string;
  dataRevision: number;
  projections: RehearsalProjectionCounts;
  ownerIdentity: SessionIdentity;
};

const MISSING_SOURCE_FIXTURE_SESSION_ID = "iss5466-missing-source-fixture";

const MISSING_SOURCE_FIXTURE_ORPHAN_AGENT_ID = `${MISSING_SOURCE_FIXTURE_SESSION_ID}-sub-toolu_iss5466_retired_twin`;

const MISSING_SOURCE_FIXTURE_RESOLVED_AGENT_ID = `${MISSING_SOURCE_FIXTURE_SESSION_ID}-agent-resolvable`;

const MISSING_SOURCE_FIXTURE_AT = "2026-07-05T15:00:00.000Z";

const MISSING_SOURCE_FIXTURE_STALE_REVISION = 1;

const INVOCATION_TABLE = "agent_component_invocations";

const BRANCH_LINK_TABLE = "session_artifact_links";
const ARTIFACT_TABLE = "artifacts";

const BRANCH_WRITE_METHOD_SQL = sqlStringList(BRANCH_WRITE_METHOD_VALUES);

const PROJECTION_TABLE_PROBE_SQL = `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('${INVOCATION_TABLE}', '${BRANCH_LINK_TABLE}', '${ARTIFACT_TABLE}')`;

export function openRehearsalDb(outDir: string): Promise<SqliteAgentDatabase> {
  return openSqliteAgentDatabase({
    dataDir: path.join(outDir, REHEARSAL_STORE_FILE),
    detectBillingMode: () => "metered_api",
    now: () => REHEARSAL_NOW_ISO,
    retentionDays: 36_500,
  });
}

export function listStagedClaudeMains(stagingDir: string): string[] {
  const mains: string[] = [];
  for (const { sessionId, dir } of listDossierDirs(stagingDir)) {
    const classification = classifyRawFiles(readdirSync(dir), sessionId);
    if (classification.kind === "claude") {
      mains.push(path.join(dir, classification.main));
    } else if (
      classification.kind === "opencode" ||
      classification.kind === "codex"
    ) {
    } else {
      const _exhaustive: never = classification;
      throw new Error(
        `unrecognised raw-file classification kind: ${(_exhaustive as { kind: string }).kind}`
      );
    }
  }
  return mains;
}

export function listStagedCodexRollouts(stagingDir: string): string[] {
  const rollouts: string[] = [];
  for (const { sessionId, dir } of listDossierDirs(stagingDir)) {
    const classification = classifyRawFiles(readdirSync(dir), sessionId);
    if (classification.kind === "codex") {
      for (const rollout of classification.rollouts) {
        rollouts.push(path.join(dir, rollout));
      }
    } else if (
      classification.kind === "opencode" ||
      classification.kind === "claude"
    ) {
    } else {
      const _exhaustive: never = classification;
      throw new Error(
        `unrecognised raw-file classification kind: ${(_exhaustive as { kind: string }).kind}`
      );
    }
  }
  return rollouts;
}

export const REHEARSAL_BACKFILL = {
  ArtifactLinks: "artifact-link",
  ActivitySegments: "activity-segment",
} as const;

export type RehearsalBackfill =
  (typeof REHEARSAL_BACKFILL)[keyof typeof REHEARSAL_BACKFILL];

export type StagedHarness = {
  harness: Harness;
  files: string[];
  sessionIdFromPath: (filePath: string) => string;
  parseSessionFile?: (filePath: string) => Promise<NormalizedSession | null>;
};

export function listStagedHarnesses(stagingDir: string): StagedHarness[] {
  return [
    {
      harness: Harness.Claude,
      files: listStagedClaudeMains(stagingDir),
      sessionIdFromPath: (filePath) => path.basename(filePath, ".jsonl"),
    },
    {
      harness: Harness.Codex,
      files: listStagedCodexRollouts(stagingDir),
      sessionIdFromPath: sessionIdFromRolloutPath,
      parseSessionFile: parseRolloutFile,
    },
  ];
}

type RehearsalBackfillPass = (
  db: SqliteAgentDatabase,
  log: (message: string) => void,
  staged: StagedHarness
) => Promise<{ errors: number; scanned: number; captured: number }>;

const REHEARSAL_BACKFILL_PASS: Record<
  RehearsalBackfill,
  RehearsalBackfillPass
> = {
  [REHEARSAL_BACKFILL.ArtifactLinks]: (db, log, staged) =>
    backfillArtifactLinksFromTranscripts(db.prisma, {
      log,
      listTranscriptFiles: () => staged.files,
      sessionIdFromPath: staged.sessionIdFromPath,
      parseSessionFile: staged.parseSessionFile,
    }),
  [REHEARSAL_BACKFILL.ActivitySegments]: (db, log, staged) =>
    backfillActivitySegmentsFromTranscripts(db.prisma, {
      log,
      harness: staged.harness,
      listTranscriptFiles: () => staged.files,
      sessionIdFromPath: staged.sessionIdFromPath,
      parseSessionFile: staged.parseSessionFile,
    }),
};

export async function runRehearsalBackfill(
  db: SqliteAgentDatabase,
  stagingDir: string,
  log: (message: string) => void,
  backfill: RehearsalBackfill,
  pass: RehearsalBackfillPass = REHEARSAL_BACKFILL_PASS[backfill]
): Promise<{ errors: number; scanned: number; captured: number }> {
  const total = { errors: 0, scanned: 0, captured: 0 };
  for (const staged of listStagedHarnesses(stagingDir)) {
    if (staged.files.length === 0) {
      throw new Error(
        `no staged ${staged.harness} transcripts — the ${backfill} backfill would run over an empty file list and pass vacuously. The frozen corpus is expected to carry at least one ${staged.harness} dossier; if it deliberately no longer does, drop this harness's pass rather than letting it run empty.`
      );
    }
    const result = await pass(db, log, staged);
    assertHarnessCaptured(
      backfill,
      staged.harness,
      staged.files.length,
      result
    );
    total.errors += result.errors;
    total.scanned += result.scanned;
    total.captured += result.captured;
  }
  return total;
}

export function assertHarnessCaptured(
  backfill: RehearsalBackfill,
  harness: Harness,
  fileCount: number,
  result: { scanned: number; captured: number }
): void {
  if (result.captured === 0) {
    throw new Error(
      `${harness} ${backfill} backfill captured nothing from ${fileCount} staged transcript(s) (scanned=${result.scanned}) — this harness is covered in name only. Most likely its session-id extractor no longer resolves the staged corpus's paths; an extraction regression or a whole-harness parse failure would also land here.`
    );
  }
}

export async function runRehearsalBackfills(
  db: SqliteAgentDatabase,
  stagingDir: string,
  log: (message: string) => void
): Promise<{ errors: number; scanned: number }> {
  const total = { errors: 0, scanned: 0 };
  for (const backfill of Object.values(REHEARSAL_BACKFILL)) {
    const result = await runRehearsalBackfill(db, stagingDir, log, backfill);
    total.errors += result.errors;
    total.scanned += result.scanned;
  }
  return total;
}

export function assertBackfillsClean(result: {
  errors: number;
  scanned: number;
}): void {
  if (result.errors > 0) {
    throw new Error(
      `post-import backfills reported ${result.errors} per-file error(s) across ${result.scanned} scanned transcript(s)`
    );
  }
}

export async function collectSessionStates(
  db: SqliteAgentDatabase
): Promise<RehearsalSessionState[]> {
  const tables = new Set(
    (
      await db.prisma.client.$queryRawUnsafe<{ name: string }[]>(
        PROJECTION_TABLE_PROBE_SQL
      )
    ).map((row) => row.name)
  );
  const invocationsExpr = tables.has(INVOCATION_TABLE)
    ? `(SELECT COUNT(*) FROM ${INVOCATION_TABLE} i WHERE i.session_id = s.id)`
    : "0";
  const branchesExpr =
    tables.has(BRANCH_LINK_TABLE) && tables.has(ARTIFACT_TABLE)
      ? `(SELECT COUNT(*) FROM ${BRANCH_LINK_TABLE} sal
            JOIN ${ARTIFACT_TABLE} art ON art.id = sal.artifact_id AND art.kind = 'branch'
           WHERE sal.session_id = s.id
             AND sal.method IN (${BRANCH_WRITE_METHOD_SQL}))`
      : "0";
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{
      id: string;
      dataRevision: number;
      invocationCount: number;
      branchCount: number;
      ownerCount: number;
      ownerUserId: string | null;
      ownerOrganizationId: string | null;
      analyticsCount: number;
    }>
  >(
    `SELECT s.id, s.data_revision AS dataRevision,
       ${invocationsExpr} AS invocationCount,
       ${branchesExpr} AS branchCount,
       ((s.user_id IS NOT NULL) + (s.organization_id IS NOT NULL)) AS ownerCount,
       s.user_id AS ownerUserId,
       s.organization_id AS ownerOrganizationId,
       (SELECT COUNT(*) FROM session_analytics a WHERE a.session_id = s.id) AS analyticsCount
     FROM sessions s ORDER BY s.id`
  );
  return rows.map((row) => ({
    id: row.id,
    dataRevision: Number(row.dataRevision),
    projections: {
      [REHEARSAL_PROJECTION_TARGET.Sessions]: Number(row.invocationCount),
      [REHEARSAL_PROJECTION_TARGET.Branches]: Number(row.branchCount),
      [REHEARSAL_PROJECTION_TARGET.Owner]: Number(row.ownerCount),
      [REHEARSAL_PROJECTION_TARGET.Aggregate]: Number(row.analyticsCount),
    },
    ownerIdentity: {
      userId: row.ownerUserId ?? null,
      organizationId: row.ownerOrganizationId ?? null,
    },
  }));
}

export function stageCorpusIntoTemp(): string {
  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    ".."
  );
  const corpusDir = path.join(repoRoot, "packages", "golden-sessions");
  const stagingDir = mkdtempSync(
    path.join(os.tmpdir(), "iss5104-golden-staging-")
  );
  stageGoldenCorpus(corpusDir, stagingDir);
  return stagingDir;
}

export async function runBootImport(
  db: SqliteAgentDatabase,
  stagingDir: string,
  log: (message: string) => void
): Promise<void> {
  const collectors = createGoldenCollectors(stagingDir);
  if (collectors.length === 0) {
    throw new Error("golden corpus produced no collectors — empty staging dir");
  }
  const stateDir = mkdtempSync(path.join(os.tmpdir(), "iss5104-state-"));
  let resolveBootComplete!: () => void;
  const bootComplete = new Promise<void>((resolve) => {
    resolveBootComplete = resolve;
  });
  const manager = new CollectorManager({
    importer: db.importer,
    stateDir,
    emit: () => {},
    getCollectionMode: () => "disabled",
    onBootImportComplete: () => {
      resolveBootComplete();
    },
    collectors,
    catchupPollMs: null,
  });
  manager.start();
  await bootComplete;
  await manager.stop();
  await rm(stateDir, { recursive: true, force: true });
  log("boot import complete");
}

export async function injectMissingSourceFixture(
  db: SqliteAgentDatabase
): Promise<string> {
  const sessionId = MISSING_SOURCE_FIXTURE_SESSION_ID;
  await db.prisma.write((client) =>
    client.$transaction(async (tx) => {
      const presentTables = await tx.$queryRawUnsafe<{ name: string }[]>(
        PROJECTION_TABLE_PROBE_SQL
      );
      if (presentTables.some((row) => row.name === INVOCATION_TABLE)) {
        await tx.$executeRawUnsafe(
          `DELETE FROM ${INVOCATION_TABLE} WHERE session_id = $1`,
          sessionId
        );
      }
      await tx.$executeRawUnsafe(
        "DELETE FROM session_analytics WHERE session_id = $1",
        sessionId
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO sessions
           (id, name, status, cwd, started_at, updated_at, ended_at, harness,
            billing_mode, data_revision, last_activity_at)
         VALUES ($1, $2, 'inactive', $3, $4, $4, $4, $5, 'metered_api', $6, $4)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           harness = excluded.harness,
           data_revision = excluded.data_revision`,
        sessionId,
        "ISS-5466 missing-source rehearsal fixture",
        "/tmp/iss5466-rehearsal-fixture",
        MISSING_SOURCE_FIXTURE_AT,
        Harness.Claude,
        MISSING_SOURCE_FIXTURE_STALE_REVISION
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO agents (id, session_id, name, type, status, started_at, ended_at)
         VALUES ($1, $2, 'iss5466 resolvable agent', 'subagent', $3, $4, $4)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status`,
        MISSING_SOURCE_FIXTURE_RESOLVED_AGENT_ID,
        sessionId,
        DESKTOP_AGENT_STATUS.COMPLETED,
        MISSING_SOURCE_FIXTURE_AT
      );
      for (const [suffix, agentId, toolUseId] of [
        [
          "orphan",
          MISSING_SOURCE_FIXTURE_ORPHAN_AGENT_ID,
          "toolu_iss5466_orphan",
        ],
        [
          "resolvable",
          MISSING_SOURCE_FIXTURE_RESOLVED_AGENT_ID,
          "toolu_iss5466_resolvable",
        ],
      ]) {
        await tx.$executeRawUnsafe(
          `INSERT INTO events
             (id, session_id, agent_id, event_type, tool_name, data, created_at)
           VALUES ($1, $2, $3, 'PostToolUse', 'Read', $4, $5)
           ON CONFLICT(id) DO UPDATE SET agent_id = excluded.agent_id`,
          `${sessionId}-event-${suffix}`,
          sessionId,
          agentId,
          JSON.stringify({ toolUseId }),
          MISSING_SOURCE_FIXTURE_AT
        );
      }
    })
  );
  return sessionId;
}

const REHEARSAL_OWNER_USER_ID = "iss9284-rehearsal-owner-user";
const REHEARSAL_OWNER_ORGANIZATION_ID = "iss9284-rehearsal-owner-org";

export const REHEARSAL_UNOWNED_SESSION_PREDICATE =
  "user_id IS NULL AND organization_id IS NULL";

export async function claimRehearsalOwnerIdentity(
  db: SqliteAgentDatabase
): Promise<number> {
  return await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `UPDATE sessions SET user_id = $1, organization_id = $2
        WHERE ${REHEARSAL_UNOWNED_SESSION_PREDICATE}`,
      REHEARSAL_OWNER_USER_ID,
      REHEARSAL_OWNER_ORGANIZATION_ID
    )
  );
}

export function assertOwnerIdentityClaimed(
  sessions: readonly RehearsalSessionState[]
): void {
  const owned = sessions.filter(
    (s) => s.projections[REHEARSAL_PROJECTION_TARGET.Owner] > 0
  ).length;
  if (owned === 0) {
    throw new Error(
      `none of ${sessions.length} session(s) carries an owner identity — the Owner projection would be empty and its loss check vacuous. Most likely the unowned predicate (${REHEARSAL_UNOWNED_SESSION_PREDICATE}) no longer selects this store's rows, or the identity columns were renamed.`
    );
  }
}

export type MissingSourceFixtureAgentRefs = {
  id: string;
  invocationsWithNullAgent: number;
  invocationsWithAgent: number;
};

export async function collectFixtureAgentReferences(
  db: SqliteAgentDatabase,
  fixtureIds: readonly string[]
): Promise<MissingSourceFixtureAgentRefs[]> {
  const refs: MissingSourceFixtureAgentRefs[] = [];
  for (const id of fixtureIds) {
    const rows = await db.prisma.client.$queryRawUnsafe<
      Array<{ null_agent: number; with_agent: number }>
    >(
      `SELECT SUM(agent_id IS NULL) AS null_agent,
              SUM(agent_id IS NOT NULL) AS with_agent
         FROM agent_component_invocations WHERE session_id = $1`,
      id
    );
    refs.push({
      id,
      invocationsWithNullAgent: Number(rows[0]?.null_agent ?? 0),
      invocationsWithAgent: Number(rows[0]?.with_agent ?? 0),
    });
  }
  return refs;
}

async function main(): Promise<void> {
  const outFlagIndex = process.argv.indexOf("--out");
  const outDir = outFlagIndex >= 0 ? process.argv[outFlagIndex + 1] : undefined;
  if (!outDir) {
    throw new Error("usage: tsx scripts/rehearsal-build-store.ts --out <dir>");
  }
  const log = (message: string) =>
    console.log(`[rehearsal-build-store] ${message}`);
  const startedAt = Date.now();
  await mkdir(outDir, { recursive: true });
  const stagingDir = stageCorpusIntoTemp();
  const db = await openRehearsalDb(outDir);
  try {
    await runBootImport(db, stagingDir, log);
    assertBackfillsClean(await runRehearsalBackfills(db, stagingDir, log));
    await db.whenBootMaintenanceSettled();
    const missingSourceFixtureIds = [await injectMissingSourceFixture(db)];
    await claimRehearsalOwnerIdentity(db);
    const sessions = await collectSessionStates(db);
    if (sessions.length === 0) {
      throw new Error(
        "store built from the golden corpus contains zero sessions — the rehearsal would be vacuous"
      );
    }
    assertOwnerIdentityClaimed(sessions);
    await writeFile(
      path.join(outDir, REHEARSAL_MANIFEST_FILE),
      `${JSON.stringify(
        { rehearsalManifestVersion: 4, sessions, missingSourceFixtureIds },
        null,
        2
      )}\n`
    );
    const totalFor = (target: RehearsalProjectionTarget) =>
      sessions.reduce((n, s) => n + s.projections[target], 0);
    log(
      `store built: ${sessions.length} sessions, ` +
        `${totalFor(REHEARSAL_PROJECTION_TARGET.Sessions)} invocation rows, ` +
        `${totalFor(REHEARSAL_PROJECTION_TARGET.Branches)} branch-attribution link(s), ` +
        `${totalFor(REHEARSAL_PROJECTION_TARGET.Owner)} owner identity column(s), ` +
        `${totalFor(REHEARSAL_PROJECTION_TARGET.Aggregate)} analytics rows, ` +
        `${missingSourceFixtureIds.length} missing-source fixture(s) ` +
        `(${Math.round((Date.now() - startedAt) / 1000)}s)`
    );
  } finally {
    await db.close();
    await rm(stagingDir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[rehearsal-build-store] FAILED: ${error}`);
    process.exitCode = 1;
  });
}
