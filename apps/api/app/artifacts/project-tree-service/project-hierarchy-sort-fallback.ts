import type { ProjectTreeQueryFilters } from "@repo/api/src/types/project-tree";
import { ProjectTreeRootSort } from "@repo/api/src/types/project-tree-root-order";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { decodeProjectHierarchyCursor } from "./hierarchy-projection";

export function projectOrderUsesOptionalEvidence(by: string): boolean {
  return (
    by === ProjectTreeRootSort.Status || by === ProjectTreeRootSort.Comments
  );
}

export class ProjectHierarchyOptionalOrderError extends Error {
  readonly by: string;

  constructor(by: string, cause: unknown) {
    super("Project hierarchy optional order unavailable", { cause });
    this.by = by;
  }
}

/** Retries in a fresh snapshot after an optional SQL read aborts the first. */
export async function readProjectHierarchySnapshot<T>(
  options: ProjectTreeQueryFilters,
  read: (tx: TransactionClient, useStoredOrder: boolean) => Promise<T>
): Promise<T> {
  const snapshot = (useStoredOrder: boolean) =>
    withDb.tx((tx) => read(tx, useStoredOrder), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  const fromStoredOrder = Boolean(
    options.rootOrder &&
      projectOrderUsesOptionalEvidence(options.rootOrder.by) &&
      options.rootCursor &&
      decodeProjectHierarchyCursor(options.rootCursor).orderedScope?.storedOrder
  );
  try {
    return await snapshot(fromStoredOrder);
  } catch (error) {
    if (!(error instanceof ProjectHierarchyOptionalOrderError)) {
      throw error;
    }
    log.warn("telemetry.enrichment_failed", {
      enrichmentKind:
        error.by === ProjectTreeRootSort.Status
          ? "branch_canonical_status"
          : "comment_counts",
      errorClass:
        error.cause instanceof Error ? error.cause.name : "UnknownError",
    });
    return snapshot(true);
  }
}
