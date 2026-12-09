import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";

export const FreshestSessionLagAnomaly = {
  UnreadableUpdatedAt: "unreadable_updated_at",
  FutureUpdatedAt: "future_updated_at",
} as const;

export type FreshestSessionLagAnomaly =
  (typeof FreshestSessionLagAnomaly)[keyof typeof FreshestSessionLagAnomaly];

export type FreshestSessionLagResult = {
  lagMs: number | null;
  anomaly?: FreshestSessionLagAnomaly;
};

export function resolveFreshestUpdatedAtMs(
  sessions: readonly SyncedAgentSession[]
): number | null {
  let freshest: number | null = null;
  for (const session of sessions) {
    const parsed = Date.parse(session.updatedAt);
    if (Number.isFinite(parsed) && (freshest === null || parsed > freshest)) {
      freshest = parsed;
    }
  }
  return freshest;
}

export function resolveFreshestSessionLagMs(input: {
  freshestUpdatedAtMs: number | null | undefined;
  confirmedAtMs: number;
}): FreshestSessionLagResult {
  const { freshestUpdatedAtMs, confirmedAtMs } = input;
  if (freshestUpdatedAtMs === undefined) {
    return { lagMs: null };
  }
  if (freshestUpdatedAtMs === null) {
    return {
      lagMs: null,
      anomaly: FreshestSessionLagAnomaly.UnreadableUpdatedAt,
    };
  }
  const lagMs = confirmedAtMs - freshestUpdatedAtMs;
  if (lagMs < 0) {
    return { lagMs: null, anomaly: FreshestSessionLagAnomaly.FutureUpdatedAt };
  }
  return { lagMs };
}
