import type { SchemaCategory } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import {
  isPrototypeEnvironmentBranch,
  isRetainedEnvironmentSchema,
  isVibeEnvironmentBranch,
} from "@repo/database/scripts/vibe-environment-retention";

export function isRetainedEnvironmentBranch(branch: string | null): boolean {
  return (
    isVibeEnvironmentBranch(branch) || isPrototypeEnvironmentBranch(branch)
  );
}

export function keepRetainedEnvironmentOutOfSweep(
  category: SchemaCategory,
  schemaName: string,
  branch: string | null
): SchemaCategory {
  return isRetainedEnvironmentSchema(schemaName, branch) ? "active" : category;
}
