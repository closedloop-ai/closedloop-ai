#!/usr/bin/env node

import { addSchemaToUrl, resolveSchemaName } from "../schema-utils";
import {
  formatBuildMigrateSkipLine,
  isBuildMigrateEnabled,
} from "./build-migrate-flag";
import { createSchemaUrlMinter, readIamAuthConfig } from "./iam-database-url";
import { formatMigrateCompletionLine } from "./invalid-index-sweep";
import {
  buildPreviewMigratorDeps,
  isPreviewMigratorEnabled,
  migrateAllPreviewSchemas,
} from "./migrate-all-previews";
import { flushMigrateTelemetry } from "./migrate-telemetry";
import { runMigrationPipeline } from "./migration-pipeline";
import { isPreviewSchema } from "./preview-schema";

async function main() {
  try {
    const { DATABASE_URL, PGSCHEMA, VERCEL_ENV, VERCEL_GIT_COMMIT_REF } =
      process.env;

    const resolvedSchema = resolveSchemaName({
      pgSchema: PGSCHEMA,
      vercelEnv: VERCEL_ENV,
      vercelGitCommitRef: VERCEL_GIT_COMMIT_REF,
    });

    if (!isBuildMigrateEnabled()) {
      console.log(formatBuildMigrateSkipLine({ schema: resolvedSchema }));
      return;
    }

    if (DATABASE_URL) {
      console.log(
        "✓ DATABASE_URL found, running migrations with password auth..."
      );
      const databaseUrl = addSchemaToUrl(DATABASE_URL, resolvedSchema);
      try {
        const { invalidIndexes } = await runMigrationPipeline(
          databaseUrl,
          resolvedSchema,
          VERCEL_GIT_COMMIT_REF
        );
        console.log(formatMigrateCompletionLine(invalidIndexes));
        return;
      } catch (error) {
        console.error(
          "❌ Migration failed:",
          error instanceof Error ? error.message : String(error)
        );
        process.exitCode = 1;
        return;
      }
    }

    const iamAuthConfig = readIamAuthConfig(process.env);
    if (!iamAuthConfig) {
      console.log(
        "⚠️  Database credentials not configured - skipping migrations"
      );
      console.log("   Required: DATABASE_URL (with password) OR");
      console.log(
        "   AWS_REGION, PGHOST, MIGRATE_PGUSER or PGUSER, PGDATABASE (for IAM auth)"
      );
      return;
    }

    console.log("🔐 Generating IAM authentication token...");

    try {
      const mintSchemaUrl = createSchemaUrlMinter(iamAuthConfig);

      const databaseUrl = await mintSchemaUrl(resolvedSchema);

      console.log("✓ Token generated, running migrations...");

      const { invalidIndexes } = await runMigrationPipeline(
        databaseUrl,
        resolvedSchema,
        VERCEL_GIT_COMMIT_REF,
        { refreshDatabaseUrl: () => mintSchemaUrl(resolvedSchema) }
      );

      console.log(formatMigrateCompletionLine(invalidIndexes));

      if (isPreviewMigratorEnabled() && !isPreviewSchema(resolvedSchema)) {
        try {
          await migrateAllPreviewSchemas(
            databaseUrl,
            mintSchemaUrl,
            buildPreviewMigratorDeps()
          );
        } catch (walkError) {
          console.warn(
            `⚠️ Preview migrator crashed (non-blocking): ${
              walkError instanceof Error ? walkError.message : String(walkError)
            }`
          );
        }
      }
    } catch (error) {
      console.error(
        "❌ Migration failed:",
        error instanceof Error ? error.message : String(error)
      );
      process.exitCode = 1;
      return;
    }
  } finally {
    await flushMigrateTelemetry();
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error) => {
    console.error(
      "❌ Migration failed (unexpected):",
      error instanceof Error ? error.message : String(error)
    );
    process.exit(1);
  });
