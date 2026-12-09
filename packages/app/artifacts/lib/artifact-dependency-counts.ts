import type { DocumentWithProject } from "@repo/api/src/types/document";

export const ISSUE_DEPENDENCIES_COLUMN_ID = "dependencies";

export function readDocumentDependencyCount(
  document: Pick<DocumentWithProject, "dependencyCount">
): number | undefined {
  const count = document.dependencyCount;
  return typeof count === "number" && Number.isSafeInteger(count) && count >= 0
    ? count
    : undefined;
}
