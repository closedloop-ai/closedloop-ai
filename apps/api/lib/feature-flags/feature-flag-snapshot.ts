import {
  type FeatureFlagSnapshot,
  featureFlagSnapshotSchema,
} from "@repo/api/src/types/feature-flag-snapshot";
import { withDb } from "@repo/database";
import { keys as databaseKeys } from "@repo/database/keys";
import { resolveSchemaName } from "@repo/database/schema-utils";
import { isPreviewSchema } from "@repo/database/scripts/preview-schema";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";

export const FEATURE_FLAG_SNAPSHOT_ROW_ID = "current";

export async function readActiveFeatureFlagSnapshot(
  now: number = Date.now()
): Promise<FeatureFlagSnapshot | null> {
  if (!isPreviewRuntime()) {
    return null;
  }
  if (cache && now < cache.expiresAt) {
    return cache.snapshot;
  }
  const snapshot = await loadStoredSnapshot();
  cache = { snapshot, expiresAt: now + SNAPSHOT_CACHE_TTL_MS };
  return snapshot;
}

export function clearFeatureFlagSnapshotCache(): void {
  cache = null;
}

export function isPreviewRuntime(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return isPreviewSchema(
    resolveSchemaName({
      pgSchema: databaseKeys().PGSCHEMA,
      vercelEnv: env.VERCEL_ENV,
      vercelGitCommitRef: env.VERCEL_GIT_COMMIT_REF,
    })
  );
}

const SNAPSHOT_CACHE_TTL_MS = 30_000;

let cache: { snapshot: FeatureFlagSnapshot | null; expiresAt: number } | null =
  null;

async function loadStoredSnapshot(): Promise<FeatureFlagSnapshot | null> {
  try {
    const row = await withDb((db) =>
      db.featureFlagSnapshot.findUnique({
        where: { id: FEATURE_FLAG_SNAPSHOT_ROW_ID },
      })
    );
    if (!row) {
      return null;
    }
    const parsed = featureFlagSnapshotSchema.safeParse({
      takenAt: row.takenAt.toISOString(),
      distinctId: row.distinctId,
      ...(row.orgId ? { orgId: row.orgId } : {}),
      flags: row.flags,
    });
    if (!parsed.success) {
      log.warn("feature_flag_snapshot.invalid_row", {
        issues: parsed.error.issues.length,
      });
      return null;
    }
    return parsed.data;
  } catch (error) {
    log.warn("feature_flag_snapshot.read_failed", { error: parseError(error) });
    return null;
  }
}
