import { deleteObjects, listCommonPrefixes, listObjects } from "@repo/aws";
import { config, S3_BATCH_DELETE_MAX_KEYS } from "@repo/aws/s3-client";
import { Prisma, withDb } from "@repo/database";
import type { CategoryCounters } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import {
  buildSummary,
  computeExitCode,
} from "@repo/database/scripts/cleanup-preview-schemas-lib";
import {
  schemaOfVibeEnvironmentKey,
  VIBE_ENVIRONMENT_KEY_ROOT,
  vibeEnvironmentKeyPrefix,
} from "@repo/database/scripts/vibe-environment";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import type { DropBudget } from "./drop-budget";

export type VibeObjectCleanupReport = {
  deleted: number;
  cleared: number;
  truncated: number;
  errored: number;
  deferred: number;
};

export const VIBE_OBJECT_PAGES_PER_PREFIX = 10;
export const VIBE_ORPHAN_PREFIXES_PER_SWEEP = 25;
export const VIBE_PREFIX_LISTING_PAGES = 5;

export function emptyVibeObjectCleanupReport(): VibeObjectCleanupReport {
  return { deleted: 0, cleared: 0, truncated: 0, errored: 0, deferred: 0 };
}

export function summarizeSweep(
  counters: CategoryCounters,
  report: VibeObjectCleanupReport
): { summary: string; exitCode: 0 | 1 } {
  const summary =
    `${buildSummary(counters)} vibe-objects[deleted=${report.deleted} ` +
    `cleared=${report.cleared} truncated=${report.truncated} ` +
    `errored=${report.errored} deferred=${report.deferred}]`;
  const exitCode =
    computeExitCode(counters) === 1 ||
    report.errored > 0 ||
    report.truncated > 0 ||
    report.deferred > 0
      ? 1
      : 0;
  return { summary, exitCode };
}

export async function deleteVibeEnvironmentObjects(
  schemaName: string
): Promise<VibeObjectCleanupReport> {
  const report = emptyVibeObjectCleanupReport();
  const prefix = vibeEnvironmentKeyPrefix(schemaName);
  for (const bucket of vibeObjectBuckets()) {
    await clearBucketPrefix(bucket, prefix, report);
  }
  return report;
}

export async function sweepOrphanedVibeObjects(
  budget: DropBudget
): Promise<VibeObjectCleanupReport> {
  const report = emptyVibeObjectCleanupReport();
  let remaining = VIBE_ORPHAN_PREFIXES_PER_SWEEP;
  for (const bucket of vibeObjectBuckets()) {
    const orphans = await findOrphanedPrefixes(bucket, report);
    for (const prefix of orphans) {
      if (remaining === 0 || budget.isExhausted()) {
        report.deferred += 1;
        continue;
      }
      remaining -= 1;
      await clearBucketPrefix(bucket, prefix, report);
    }
  }
  if (
    report.errored > 0 ||
    report.deferred > 0 ||
    report.truncated > 0 ||
    report.cleared > 0
  ) {
    log.info(
      "[preview-schema-cleanup] Swept orphaned vibe environment objects",
      {
        ...report,
      }
    );
  }
  return report;
}

function vibeObjectBuckets(): string[] {
  const buckets = [
    config.TRANSCRIPTS_BUCKET,
    config.FILE_ATTACHMENTS_BUCKET,
    config.PLUGIN_STORE_BUCKET,
  ].filter((bucket): bucket is string => bucket !== undefined);
  return [...new Set(buckets)];
}

async function clearBucketPrefix(
  bucket: string,
  prefix: string,
  report: VibeObjectCleanupReport
): Promise<void> {
  try {
    let continuationToken: string | undefined;
    for (let page = 0; page < VIBE_OBJECT_PAGES_PER_PREFIX; page++) {
      const listed = await listObjects({
        bucket,
        prefix,
        continuationToken,
        maxKeys: S3_BATCH_DELETE_MAX_KEYS,
      });
      await deleteObjects(
        listed.objects.map((object) => object.key),
        bucket
      );
      report.deleted += listed.objects.length;
      continuationToken = listed.nextContinuationToken;
      if (continuationToken === undefined) {
        report.cleared += 1;
        return;
      }
    }
    report.truncated += 1;
  } catch (err) {
    report.errored += 1;
    log.error(
      "[preview-schema-cleanup] Failed to delete vibe environment objects",
      { bucket, prefix, error: parseError(err) }
    );
  }
}

async function findOrphanedPrefixes(
  bucket: string,
  report: VibeObjectCleanupReport
): Promise<string[]> {
  try {
    const bySchema = new Map<string, string>();
    let continuationToken: string | undefined;
    for (let page = 0; page < VIBE_PREFIX_LISTING_PAGES; page++) {
      const listed = await listCommonPrefixes({
        bucket,
        prefix: VIBE_ENVIRONMENT_KEY_ROOT,
        continuationToken,
      });
      for (const prefix of listed.prefixes) {
        const schema = schemaOfVibeEnvironmentKey(prefix);
        if (schema !== null && prefix === vibeEnvironmentKeyPrefix(schema)) {
          bySchema.set(schema, prefix);
        }
      }
      continuationToken = listed.nextContinuationToken;
      if (continuationToken === undefined) {
        break;
      }
    }
    if (continuationToken !== undefined) {
      report.truncated += 1;
    }
    const existing = await existingSchemas([...bySchema.keys()]);
    return [...bySchema]
      .filter(([schema]) => !existing.has(schema))
      .map(([, prefix]) => prefix);
  } catch (err) {
    report.errored += 1;
    log.error(
      "[preview-schema-cleanup] Failed to find orphaned vibe environment objects",
      { bucket, error: parseError(err) }
    );
    return [];
  }
}

async function existingSchemas(schemaNames: string[]): Promise<Set<string>> {
  if (schemaNames.length === 0) {
    return new Set();
  }
  const rows = await withDb((db) =>
    db.$queryRaw<{ nspname: string }[]>(Prisma.sql`
      SELECT nspname
      FROM pg_namespace
      WHERE nspname = ANY(${schemaNames})
    `)
  );
  return new Set(rows.map((row) => row.nspname));
}
