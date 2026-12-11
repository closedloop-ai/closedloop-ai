import {
  formatSearchPath,
  normalizeExplicitSchemaName,
  resolveSchemaName,
} from "../../schema-utils";

export type SeedConnectionTarget = {
  sslmode: string | null;
  targetSchema: string | null;
  searchPath: string | null;
};

type SeedSchemaEnv = {
  pgSchema?: string | null | undefined;
  vercelEnv?: string | null | undefined;
  vercelGitCommitRef?: string | null | undefined;
};

export function resolveSeedConnectionTarget(
  url: URL,
  env: SeedSchemaEnv
): SeedConnectionTarget {
  const sslmode = url.searchParams.get("sslmode");
  url.searchParams.delete("sslmode");

  const rawUrlSchema = url.searchParams.get("schema");
  const targetSchema =
    (rawUrlSchema ? normalizeExplicitSchemaName(rawUrlSchema) : "") ||
    resolveSchemaName({
      pgSchema: env.pgSchema,
      vercelEnv: env.vercelEnv,
      vercelGitCommitRef: env.vercelGitCommitRef,
    });
  url.searchParams.delete("schema");

  const searchPath =
    targetSchema && targetSchema.length > 0
      ? formatSearchPath(targetSchema)
      : null;

  return { sslmode, targetSchema, searchPath };
}
