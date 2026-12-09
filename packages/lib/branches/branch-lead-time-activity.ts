import type { BranchSession } from "@repo/api/src/types/branch";

export function earliestSessionStartMs(
  sessions: readonly Pick<BranchSession, "startedAt">[]
): number | null {
  let earliest: number | null = null;
  for (const session of sessions) {
    const ms = Date.parse(session.startedAt);
    if (Number.isNaN(ms)) {
      continue;
    }
    if (earliest == null || ms < earliest) {
      earliest = ms;
    }
  }
  return earliest;
}

export function firstActivityTFromSessions(
  sessions: readonly Pick<BranchSession, "startedAt">[]
): string | null {
  const earliestMs = earliestSessionStartMs(sessions);
  return earliestMs === null ? null : new Date(earliestMs).toISOString();
}
