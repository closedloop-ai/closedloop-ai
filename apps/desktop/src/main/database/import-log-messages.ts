export const ImportFailureLogPrefix = {
  ImportSession: "sqlite importSession failed for",
  SessionMainAgent: "sqlite import session/main-agent failed for",
  ActivityMetrics: "sqlite import activity_metrics (best-effort) failed for",
  RevisionSeal: "sqlite import revision_seal did not complete",
} as const;

export type ImportFailureLogPrefix =
  (typeof ImportFailureLogPrefix)[keyof typeof ImportFailureLogPrefix];

const IMPORT_GROUP_FAILED_RE = /^sqlite import \S+ failed for /;

export function importGroupFailedPrefix(label: string): string {
  return `sqlite import ${label} failed for`;
}

export function isImportFailureLogLine(line: string): boolean {
  return (
    Object.values(ImportFailureLogPrefix).some((prefix) =>
      line.startsWith(prefix)
    ) || IMPORT_GROUP_FAILED_RE.test(line)
  );
}
