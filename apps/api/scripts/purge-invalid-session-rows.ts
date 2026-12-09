import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Prisma, withDb } from "@repo/database";
import { type ScriptOutput, scriptOutput } from "./script-progress-output";

const BACKUP_TIMESTAMP_UNSAFE_CHARS = /[:.]/g;

/**
 * Default interactive-transaction timeout for the delete. The cascade
 * `deleteMany` plus the in-transaction re-fetch and orphan check run inside one
 * Prisma transaction, whose built-in default is only 5s — a large invalid set
 * can exceed that and roll back with P2028. The dry run sizes the set first, so
 * this is a generous ceiling, not a license to delete unbounded data in one
 * shot. Override per-run via `PURGE_TX_TIMEOUT_MS` for very large orgs (a
 * multi-hundred-thousand-row cascade can need more than 120s).
 */
const DEFAULT_PURGE_TX_TIMEOUT_MS = 120_000;
const DEFAULT_PURGE_TX_MAX_WAIT_MS = 10_000;

export function positiveIntEnv(
  value: string | undefined,
  fallback: number
): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const BACKUP_FILE_MODE = 0o600;

const ID_PARAM_CHUNK_SIZE = 10_000;

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export const CURRENT_SERVER_MIN_REVISION = 3;

type DbClient = Parameters<Parameters<typeof withDb>[0]>[0];
type TxClient = Parameters<Parameters<typeof withDb.tx>[0]>[0];
type AnyDb = DbClient | TxClient;

export class PredicateDriftError extends Error {
  readonly expected: number;
  readonly actual: number;

  constructor(expected: number, actual: number) {
    super(
      "Predicate drift: the invalid-row set changed between backup and delete " +
        `(backed up ${expected} session(s), transaction matched ${actual}; the ` +
        "count may match while the row identities differ). Refusing to delete. " +
        "Re-run the dry run."
    );
    this.name = "PredicateDriftError";
    this.expected = expected;
    this.actual = actual;
  }
}

export class BackupRequiredError extends Error {
  constructor() {
    super(
      "Refusing to delete without a backup writer: execute mode requires a " +
        "`writeBackup` dependency so deleted rows are exported first."
    );
    this.name = "BackupRequiredError";
  }
}

function sameIdSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const seen = new Set(a);
  return b.every((id) => seen.has(id));
}

export class OrphanRowsRemainError extends Error {
  readonly tokenUsageCount: number;
  readonly eventCount: number;

  constructor(tokenUsageCount: number, eventCount: number) {
    super(
      `Orphaned child rows survived the purge (token_usage=${tokenUsageCount}, ` +
        `events=${eventCount}). Rolling back. Cascade did not behave as expected.`
    );
    this.name = "OrphanRowsRemainError";
    this.tokenUsageCount = tokenUsageCount;
    this.eventCount = eventCount;
  }
}

export function invalidSessionWhere(
  orgId: string
): Prisma.SessionDetailWhereInput {
  return {
    artifact: { organizationId: orgId },
    OR: [
      { dataRevision: null },
      { dataRevision: { lt: CURRENT_SERVER_MIN_REVISION } },
    ],
  };
}

export type InvalidSessionRow = {
  artifactId: string;
  externalSessionId: string;
  computeTargetId: string;
  dataRevision: number | null;
};

export function findInvalidSessionRows(
  db: AnyDb,
  orgId: string
): Promise<InvalidSessionRow[]> {
  return db.sessionDetail.findMany({
    where: invalidSessionWhere(orgId),
    select: {
      artifactId: true,
      externalSessionId: true,
      computeTargetId: true,
      dataRevision: true,
    },
  });
}

export async function countDependents(
  db: AnyDb,
  orgId: string
): Promise<{ tokenUsageCount: number; eventCount: number }> {
  const sessionWhere = invalidSessionWhere(orgId);
  const [tokenUsageCount, eventCount] = await Promise.all([
    db.agentSessionTokenUsage.count({ where: { session: sessionWhere } }),
    db.agentSessionEvent.count({ where: { session: sessionWhere } }),
  ]);
  return { tokenUsageCount, eventCount };
}

export async function countOrphanedChildren(
  db: AnyDb,
  artifactIds: string[]
): Promise<{ tokenUsageCount: number; eventCount: number }> {
  let tokenUsageCount = 0;
  let eventCount = 0;
  for (const ids of chunk(artifactIds, ID_PARAM_CHUNK_SIZE)) {
    const [tokenUsage, events] = await Promise.all([
      db.agentSessionTokenUsage.count({
        where: { agentSessionId: { in: ids } },
      }),
      db.agentSessionEvent.count({ where: { agentSessionId: { in: ids } } }),
    ]);
    tokenUsageCount += tokenUsage;
    eventCount += events;
  }
  return { tokenUsageCount, eventCount };
}

export type CascadeAssociationCounts = {
  artifactLinks: number;
  ratings: number;
  commentThreads: number;
  fileAttachments: number;
  tagArtifacts: number;
  favorites: number;
  linearSubtasks: number;
  total: number;
};

const ZERO_ASSOCIATIONS: CascadeAssociationCounts = {
  artifactLinks: 0,
  ratings: 0,
  commentThreads: 0,
  fileAttachments: 0,
  tagArtifacts: 0,
  favorites: 0,
  linearSubtasks: 0,
  total: 0,
};

export async function countCascadeAssociations(
  db: AnyDb,
  orgId: string
): Promise<CascadeAssociationCounts> {
  const sessionWhere = invalidSessionWhere(orgId);
  const withCounts = await db.artifact.findMany({
    where: { session: sessionWhere },
    select: {
      _count: {
        select: {
          sourceLinks: true,
          targetLinks: true,
          ratings: true,
          commentThreads: true,
          fileAttachments: true,
          tagArtifacts: true,
          favoritedBy: true,
          linearSubtasks: true,
        },
      },
    },
  });

  const counts = withCounts.reduce<CascadeAssociationCounts>(
    (acc, { _count: c }) => {
      acc.artifactLinks += c.sourceLinks + c.targetLinks;
      acc.ratings += c.ratings;
      acc.commentThreads += c.commentThreads;
      acc.fileAttachments += c.fileAttachments;
      acc.tagArtifacts += c.tagArtifacts;
      acc.favorites += c.favoritedBy;
      acc.linearSubtasks += c.linearSubtasks;
      return acc;
    },
    { ...ZERO_ASSOCIATIONS }
  );
  counts.total =
    counts.artifactLinks +
    counts.ratings +
    counts.commentThreads +
    counts.fileAttachments +
    counts.tagArtifacts +
    counts.favorites +
    counts.linearSubtasks;
  return counts;
}

export function exportInvalidSessionRows(db: AnyDb, orgId: string) {
  return db.sessionDetail.findMany({
    where: invalidSessionWhere(orgId),
    include: { tokenUsageByModel: true, events: true, artifact: true },
  });
}

export type PurgeBackup = {
  orgId: string;
  minRevision: number;
  exportedAt: string;
  sessionDetails: Awaited<ReturnType<typeof exportInvalidSessionRows>>;
};

export type PurgeReport = {
  orgId: string;
  dryRun: boolean;
  minRevision: number;
  targetCount: number;
  tokenUsageCount: number;
  eventCount: number;
  exportedCount: number;
  deletedCount: number;
  backupPath: string | null;
  associations: CascadeAssociationCounts;
};

export type PurgeDeps = {
  writeBackup?: (backup: PurgeBackup) => Promise<string>;
  now?: () => Date;
  txTimeoutMs?: number;
  txMaxWaitMs?: number;
};

export async function purgeInvalidSessionRows(
  { orgId, dryRun }: { orgId: string; dryRun: boolean },
  deps: PurgeDeps = {}
): Promise<PurgeReport> {
  const now = deps.now ?? (() => new Date());
  const txTimeoutMs = deps.txTimeoutMs ?? DEFAULT_PURGE_TX_TIMEOUT_MS;
  const txMaxWaitMs = deps.txMaxWaitMs ?? DEFAULT_PURGE_TX_MAX_WAIT_MS;

  if (dryRun) {
    const [targetCount, { tokenUsageCount, eventCount }, associations] =
      await Promise.all([
        withDb((db) =>
          db.sessionDetail.count({ where: invalidSessionWhere(orgId) })
        ),
        withDb((db) => countDependents(db, orgId)),
        withDb((db) => countCascadeAssociations(db, orgId)),
      ]);
    return {
      orgId,
      dryRun: true,
      minRevision: CURRENT_SERVER_MIN_REVISION,
      targetCount,
      tokenUsageCount,
      eventCount,
      exportedCount: 0,
      deletedCount: 0,
      backupPath: null,
      associations,
    };
  }

  const exported = await withDb((db) => exportInvalidSessionRows(db, orgId));
  const exportedIds = exported.map((row) => row.artifactId);
  const tokenUsageCount = exported.reduce(
    (sum, row) => sum + row.tokenUsageByModel.length,
    0
  );
  const eventCount = exported.reduce((sum, row) => sum + row.events.length, 0);
  const associations = await withDb((db) =>
    countCascadeAssociations(db, orgId)
  );

  const base: PurgeReport = {
    orgId,
    dryRun: false,
    minRevision: CURRENT_SERVER_MIN_REVISION,
    targetCount: exported.length,
    tokenUsageCount,
    eventCount,
    exportedCount: 0,
    deletedCount: 0,
    backupPath: null,
    associations,
  };

  if (exported.length === 0) {
    return base;
  }

  if (!deps.writeBackup) {
    throw new BackupRequiredError();
  }
  const backupPath = await deps.writeBackup({
    orgId,
    minRevision: CURRENT_SERVER_MIN_REVISION,
    exportedAt: now().toISOString(),
    sessionDetails: exported,
  });

  const deletedCount = await withDb.tx(
    async (tx) => {
      const current = await findInvalidSessionRows(tx, orgId);
      const currentIds = current.map((row) => row.artifactId);
      if (!sameIdSet(currentIds, exportedIds)) {
        throw new PredicateDriftError(exportedIds.length, currentIds.length);
      }

      let deleted = 0;
      for (const ids of chunk(exportedIds, ID_PARAM_CHUNK_SIZE)) {
        const batch = await tx.artifact.deleteMany({
          where: { id: { in: ids }, organizationId: orgId },
        });
        deleted += batch.count;
      }

      const orphans = await countOrphanedChildren(tx, exportedIds);
      if (orphans.tokenUsageCount > 0 || orphans.eventCount > 0) {
        throw new OrphanRowsRemainError(
          orphans.tokenUsageCount,
          orphans.eventCount
        );
      }
      return deleted;
    },
    { timeout: txTimeoutMs, maxWait: txMaxWaitMs }
  );

  return {
    ...base,
    exportedCount: exported.length,
    deletedCount,
    backupPath,
  };
}

export type RunConfig =
  | { ok: true; orgId: string; dryRun: boolean }
  | { ok: false; error: string };

export function resolveRunConfig(env: NodeJS.ProcessEnv): RunConfig {
  const dryRun = env.DRY_RUN !== "0";
  const orgId = env.ORG_ID?.trim();
  if (!orgId) {
    return {
      ok: false,
      error:
        "ORG_ID is required (this purge is strictly org-scoped). " +
        "Set ORG_ID=<uuid>; the run defaults to a dry run unless DRY_RUN=0.",
    };
  }
  return { ok: true, orgId, dryRun };
}

function backupReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

export async function writeBackupToFile(backup: PurgeBackup): Promise<string> {
  const stamp = backup.exportedAt.replaceAll(
    BACKUP_TIMESTAMP_UNSAFE_CHARS,
    "-"
  );
  const dir = process.env.PURGE_BACKUP_DIR?.trim() || tmpdir();
  const path = join(
    dir,
    `purge-invalid-session-rows-${backup.orgId}-${stamp}.ndjson`
  );
  const { sessionDetails, ...header } = backup;
  const handle = await open(path, "w", BACKUP_FILE_MODE);
  try {
    await handle.write(
      `${JSON.stringify({ ...header, sessionCount: sessionDetails.length }, backupReplacer)}\n`
    );
    for (const session of sessionDetails) {
      await handle.write(`${JSON.stringify(session, backupReplacer)}\n`);
    }
  } finally {
    await handle.close();
  }
  return path;
}

export async function main(output: ScriptOutput = scriptOutput) {
  const config = resolveRunConfig(process.env);
  if (!config.ok) {
    await output.error(`ERROR: ${config.error}`);
    process.exit(1);
  }

  const { orgId, dryRun } = config;
  const txTimeoutMs = positiveIntEnv(
    process.env.PURGE_TX_TIMEOUT_MS,
    DEFAULT_PURGE_TX_TIMEOUT_MS
  );
  const txMaxWaitMs = positiveIntEnv(
    process.env.PURGE_TX_MAX_WAIT_MS,
    DEFAULT_PURGE_TX_MAX_WAIT_MS
  );
  await output.log(
    `Invalid session_detail purge — mode: ${dryRun ? "DRY RUN" : "EXECUTE"}, ` +
      `org: ${orgId}, min_revision: ${CURRENT_SERVER_MIN_REVISION}` +
      (dryRun ? "" : `, tx_timeout_ms: ${txTimeoutMs}`)
  );

  const report = await purgeInvalidSessionRows(
    { orgId, dryRun },
    { writeBackup: writeBackupToFile, txTimeoutMs, txMaxWaitMs }
  );

  await output.log(
    `  Matched ${report.targetCount} invalid session(s); dependents: ` +
      `${report.tokenUsageCount} token-usage, ${report.eventCount} event row(s).`
  );

  const a = report.associations;
  if (a.total > 0) {
    await output.warn(
      `  ⚠ ${a.total} backup-uncaptured association(s) on the matched ` +
        "artifacts (NOT reversible by resync — review before executing):\n" +
        `      artifact_links=${a.artifactLinks}, ` +
        `comment_threads=${a.commentThreads}, ratings=${a.ratings}, ` +
        `tags=${a.tagArtifacts}, ` +
        `favorites=${a.favorites}, attachments=${a.fileAttachments}, ` +
        `linear_subtasks=${a.linearSubtasks}`
    );
  } else {
    await output.log(
      "  No backup-uncaptured associations (links/comments/tags/favorites/" +
        "ratings/attachments) on the matched artifacts."
    );
  }

  if (dryRun) {
    await output.log("\nDry run complete. Set DRY_RUN=0 to execute.");
    return;
  }

  if (report.targetCount === 0) {
    await output.log("\nNothing to purge.");
    return;
  }

  await output.log(
    `  Backup written: ${report.backupPath}\n` +
      `  Deleted ${report.deletedCount} parent artifact(s)/session(s); ` +
      "children removed by cascade; orphan check passed."
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    scriptOutput
      .error("Invalid session purge failed:", err)
      .finally(() => process.exit(1));
  });
}
