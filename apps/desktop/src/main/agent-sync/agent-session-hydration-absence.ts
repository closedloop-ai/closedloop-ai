import type { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import {
  dropAbsentCandidates,
  retainUnprovenCandidates,
  type SessionDispositionDeps,
} from "./agent-session-sync-dispositions.js";
import { readSessionPresenceIds } from "./sync-source-reply-boundary.js";

export const HydrationAbsenceVerdict = {
  ConfirmedAbsent: "confirmed_absent",
  StillPresent: "still_present",
  Unverified: "unverified",
} as const;
export type HydrationAbsenceVerdict =
  (typeof HydrationAbsenceVerdict)[keyof typeof HydrationAbsenceVerdict];

export type SessionPresenceProbe =
  | { ok: true; presentIds: readonly string[] }
  | { ok: false; failure: string };

export type HydrationAbsenceDecision = {
  disposableIds: string[];
  retryIds: string[];
  verdict: HydrationAbsenceVerdict;
  observation: string;
};

export async function resolveEmptyHydration(
  config: {
    syncMode: AgentSessionSyncMode;
    ids: string[];
    backoffMs: number;
    source: { findExistingSessionIds?: (ids: string[]) => unknown };
  },
  deps: SessionDispositionDeps
): Promise<void> {
  if (config.ids.length === 0) {
    return;
  }
  const capturedSourceKey = deps.readSourceKey();
  const probe = await probeSessionPresence(
    buildSessionPresenceProbe(config.source, config.ids)
  );
  if (
    !(deps.isCurrentSourceState() && deps.readSourceKey() === capturedSourceKey)
  ) {
    return;
  }
  const decision = decideHydrationAbsence(config.ids, probe);
  retainUnprovenCandidates(
    {
      ids: decision.retryIds,
      observation: decision.observation,
      backoffMs: config.backoffMs,
    },
    deps
  );
  dropAbsentCandidates(
    {
      syncMode: config.syncMode,
      ids: decision.disposableIds,
      observation: decision.observation,
    },
    deps
  );
}

export async function probeSessionPresence(
  run: (() => unknown) | undefined
): Promise<SessionPresenceProbe> {
  try {
    if (run === undefined) {
      return {
        ok: false,
        failure: "this sync source exposes no findExistingSessionIds probe",
      };
    }
    const reply = await run();
    const presentIds = readSessionPresenceIds(reply);
    if (presentIds === undefined) {
      return {
        ok: false,
        failure:
          "the findExistingSessionIds reply did not match this build's schema for that op, so no presence was established",
      };
    }
    return { ok: true, presentIds };
  } catch (error) {
    return {
      ok: false,
      failure: error instanceof Error ? error.message : String(error),
    };
  }
}

export function decideHydrationAbsence(
  requestedIds: readonly string[],
  probe: SessionPresenceProbe
): HydrationAbsenceDecision {
  const requested = [...requestedIds];
  if (!probe.ok) {
    return {
      disposableIds: [],
      retryIds: requested,
      verdict: HydrationAbsenceVerdict.Unverified,
      observation: `hydration returned 0 rows for ${requested.length} queued session(s) and the local presence probe could not answer (${probe.failure}), so their absence is unproven`,
    };
  }
  const present = new Set(probe.presentIds);
  const stillPresent = requested.filter((id) => present.has(id));
  if (stillPresent.length === 0) {
    return {
      disposableIds: requested,
      retryIds: [],
      verdict: HydrationAbsenceVerdict.ConfirmedAbsent,
      observation: `hydration returned 0 rows for ${requested.length} queued session(s) and a follow-up probe found no row in the local \`sessions\` table for any of them`,
    };
  }
  return {
    disposableIds: requested.filter((id) => !present.has(id)),
    retryIds: stillPresent,
    verdict: HydrationAbsenceVerdict.StillPresent,
    observation: `hydration returned 0 rows for ${requested.length} queued session(s) while ${stillPresent.length} of them still has a row in the local \`sessions\` table — a read failure, not a deletion`,
  };
}

export function buildSessionPresenceProbe(
  source: { findExistingSessionIds?: (ids: string[]) => unknown },
  ids: string[]
): (() => unknown) | undefined {
  if (!source.findExistingSessionIds) {
    return undefined;
  }
  return () => source.findExistingSessionIds?.(ids);
}
