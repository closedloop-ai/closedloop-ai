import type { BranchLifecycleEventRow } from "../database/branch-reads.js";

export function groupBranchLifecycleEventsBySession(
  rows: readonly BranchLifecycleEventRow[]
): Map<string, BranchLifecycleEventRow[]> {
  const bySession = new Map<string, BranchLifecycleEventRow[]>();
  for (const row of rows) {
    const events = bySession.get(row.sessionId) ?? [];
    events.push(row);
    bySession.set(row.sessionId, events);
  }
  return bySession;
}
