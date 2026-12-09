import { BRANCH_NAME_MAX_LENGTH } from "@repo/api/src/types/artifact";
import { Prisma, withDb } from "@repo/database";
import { normalizePreviewSchemaName } from "@repo/database/schema-utils";
import { deriveBranchSchemaName } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { repoBranchSchema } from "@/lib/repo-validator-helpers";
import { executeDrop } from "./drop-execution";
import type { VibeObjectCleanupReport } from "./vibe-object-cleanup";
import { deleteVibeEnvironmentObjects } from "./vibe-object-cleanup";

export type DropResult = {
  schemaName: string;
  dropped: boolean;
  alreadyGone: boolean;
  error: string | null;
  vibeObjects?: VibeObjectCleanupReport;
};

export async function dropSchemaForBranch(branch: string): Promise<DropResult> {
  if (!repoBranchSchema.safeParse(branch).success) {
    log.error("[preview-schema-cleanup] Rejected invalid branch name", {
      branch: branch.slice(0, BRANCH_NAME_MAX_LENGTH),
    });
    return {
      schemaName: "",
      dropped: false,
      alreadyGone: false,
      error: INVALID_BRANCH_NAME_ERROR,
    };
  }

  const schemaName = deriveBranchSchemaName(branch, normalizePreviewSchemaName);

  try {
    const existing = await withDb((db) =>
      db.$queryRaw<{ nspname: string }[]>(Prisma.sql`
          SELECT nspname
          FROM pg_namespace
          WHERE nspname = ${schemaName}
        `)
    );

    if (existing.length === 0) {
      log.info("[preview-schema-cleanup] Schema already absent", {
        schemaName,
        branch,
      });
      return { schemaName, dropped: false, alreadyGone: true, error: null };
    }

    await executeDrop(schemaName);
    log.info("[preview-schema-cleanup] Dropped schema for branch", {
      schemaName,
      branch,
    });
  } catch (err) {
    const message = parseError(err);
    log.error("[preview-schema-cleanup] Failed to drop schema for branch", {
      schemaName,
      branch,
      error: message,
    });
    return { schemaName, dropped: false, alreadyGone: false, error: message };
  }

  return {
    schemaName,
    dropped: true,
    alreadyGone: false,
    error: null,
    vibeObjects: await deleteVibeEnvironmentObjects(schemaName),
  };
}

const INVALID_BRANCH_NAME_ERROR = "Invalid branch name";
