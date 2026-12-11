import type { S3KeyspacePrefixResolver } from "@repo/aws/s3-keyspace-prefix";
import { Prisma, withDb } from "@repo/database";
import { resolveSchemaName } from "@repo/database/schema-utils";
import { isPreviewSchema } from "@repo/database/scripts/preview-schema";
import {
  parseVibeEnvironmentMarker,
  vibeEnvironmentKeyPrefix,
} from "@repo/database/scripts/vibe-environment";
import { VIBE_BRANCH_PREFIX } from "@/app/preview-schemas/constants";

export const KEYSPACE_PREFIX_CACHE_TTL_MS = 60_000;

export function runtimePreviewSchema(
  env: RuntimeSchemaEnv = process.env
): string | null {
  const schema = resolveSchemaName({
    pgSchema: env.PGSCHEMA,
    vercelEnv: env.VERCEL_ENV,
    vercelGitCommitRef: env.VERCEL_GIT_COMMIT_REF,
  });
  return schema !== null && isPreviewSchema(schema) ? schema : null;
}

export function runtimeRequiresVibeMarker(
  env: RuntimeSchemaEnv = process.env
): boolean {
  return (
    env.VERCEL_ENV === "preview" &&
    env.VERCEL_GIT_COMMIT_REF?.startsWith(VIBE_BRANCH_PREFIX) === true
  );
}

export function createVibeKeyspacePrefixResolver(
  schema: string,
  readSchemaComment: (schema: string) => Promise<string | null>,
  requireVibeMarker = false
): S3KeyspacePrefixResolver {
  let cached: { prefix: string; expiresAt: number } | null = null;
  let inFlight: Promise<string> | null = null;

  const read = async (): Promise<string> => {
    const marker = parseVibeEnvironmentMarker(await readSchemaComment(schema));
    if (marker === null && requireVibeMarker) {
      throw new Error(`Vibe environment schema ${schema} has no valid marker`);
    }
    const prefix = marker === null ? "" : vibeEnvironmentKeyPrefix(schema);
    cached = { prefix, expiresAt: Date.now() + KEYSPACE_PREFIX_CACHE_TTL_MS };
    return prefix;
  };

  return () => {
    if (cached !== null && Date.now() < cached.expiresAt) {
      return Promise.resolve(cached.prefix);
    }
    inFlight ??= read().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };
}

export async function readRuntimeSchemaComment(
  schema: string
): Promise<string | null> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ comment: string | null }[]>(Prisma.sql`
      SELECT obj_description(oid, 'pg_namespace') AS comment
      FROM pg_catalog.pg_namespace
      WHERE nspname = ${schema}
    `)
  );
  return rows[0]?.comment ?? null;
}

type RuntimeSchemaEnv = Readonly<Record<string, string | undefined>>;
