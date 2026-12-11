import { MS_PER_HOUR } from "@repo/api/src/types/custom-field-duration";
import { CURRENT_DATA_REVISION_POLICY_PAIR } from "@repo/api/src/types/data-revision-policy-pairs";
import {
  isSessionDisplayStale,
  STALE_SESSION_DISPLAY_THRESHOLD_HOURS,
} from "@repo/api/src/types/session-status";
import { TERMINAL_STATUS_SET } from "../../database/db-constants.js";
import { SESSION_TIMESTAMP_EPOCH } from "../../database/session-timestamp-form.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
export const COMPONENT_INVOCATION_STORED_REBUILD_REVISION = 39 as const;

/**
 * ISS-12552 (PRD-800 "Rollout"): the revision is a pair, chosen by the
 * parse policy. A Desktop with `attribution-evidence-policy` off stamps
 * {@link DATA_REVISION_BASE}, the revision main stamps (115, Storybook
 * story refs); with it on, {@link DATA_REVISION_ATTRIBUTION}. A flip changes
 * the current revision, so the rebuild re-derives every session under the new
 * policy. A process reads its current one through `effectiveDataRevision()`
 * (`effective-parse-policy.ts`).
 *
 * ISS-13319: the pair lives in `@repo/api` so the session-sync gate knows the
 * two are one parse under two policies and accepts a flip in either direction.
 * A bump appends its new pair there.
 */
export const DATA_REVISION_BASE = CURRENT_DATA_REVISION_POLICY_PAIR.base;
export const DATA_REVISION_ATTRIBUTION =
  CURRENT_DATA_REVISION_POLICY_PAIR.attribution;

export function dataRevisionFor(policy: ParsePolicy): number {
  return policy.attributionEvidence
    ? DATA_REVISION_ATTRIBUTION
    : DATA_REVISION_BASE;
}

export const DATA_REVISION_IMPORT_PENDING = -1 as const;

export const DATA_REVISION_MAINTENANCE_STALE = 0 as const;

export const StaleRowAdmission = {
  Terminal: "terminal",
  WedgedNonTerminal: "wedged-non-terminal",
  LiveCapture: "live-capture",
} as const;
export type StaleRowAdmission =
  (typeof StaleRowAdmission)[keyof typeof StaleRowAdmission];

export function classifyStaleRow(
  row: { status: string; lastActivityAt?: string | null },
  now: Date
): StaleRowAdmission {
  if (TERMINAL_STATUS_SET.has(row.status)) {
    return StaleRowAdmission.Terminal;
  }
  if (row.lastActivityAt === SESSION_TIMESTAMP_EPOCH) {
    return StaleRowAdmission.LiveCapture;
  }
  return isSessionDisplayStale(row.lastActivityAt, now)
    ? StaleRowAdmission.WedgedNonTerminal
    : StaleRowAdmission.LiveCapture;
}

/**
 * Should the stale-session rebuild fallback SKIP this session, and with what
 * result? Returns `null` when the rebuild should proceed.
 *
 * The boot-time stale list is advisory: it is a snapshot taken before the write
 * queue drains. Two things can change under it, and both are re-checked inside
 * the writer transaction rather than trusted from the snapshot.
 *
 *  - The session is a LIVE CAPTURE — non-terminal AND active within the staleness
 *    bound. It heals through ordinary import instead, so report it as an active
 *    race; a row parked at revision 0 with no new activity gets no import, and
 *    the owed live-capture recheck reruns the rebuild for it (ISS-14772). ISS-8601 narrowed this arm from "non-terminal" to "live": a non-terminal
 *    row that has been silent past the bound is admitted, because no ordinary
 *    import is coming for it. Since the row is re-read HERE, inside the
 *    transaction, a row that genuinely revived since the snapshot carries a fresh
 *    `last_activity_at` and is still refused — the guard got more precise, not
 *    looser, and `activeRace` now means what its name says.
 *  - whitlockk (#4255): an ordinary watcher import finished AFTER the snapshot and
 *    sealed the session at the CURRENT revision — it is terminal and already
 *    fresh. Rebuilding anyway would delete that fully-derived invocation set,
 *    reconstruct it from stored rows (which cannot emit Hook candidates), and
 *    re-stamp the same revision, so nothing would ever select it again. A
 *    session already at the current revision is a no-op, not a rebuild.
 */
export function staleRebuildSkip(
  session: {
    status: string;
    dataRevision: number;
    lastActivityAt?: string | null;
  } | null,
  currentRevision: number,
  now: Date
): { rebuilt: false; activeRace: boolean } | null {
  if (!session) {
    return { rebuilt: false, activeRace: false };
  }
  if (classifyStaleRow(session, now) === StaleRowAdmission.LiveCapture) {
    return { rebuilt: false, activeRace: true };
  }
  if (session.dataRevision === currentRevision) {
    return { rebuilt: false, activeRace: false };
  }
  return null;
}

/**
 * ISS-14772: the first instant at which {@link classifyStaleRow} stops answering
 * `LiveCapture` for a non-terminal row on age alone, in epoch ms. `null` for an
 * anchor that rule refuses forever (the epoch default, or text `Date` cannot
 * parse). `isSessionDisplayStale` compares with a strict `>`, hence the `+ 1`.
 */
export function liveCaptureAdmissionAtMs(row: {
  lastActivityAt?: string | null;
}): number | null {
  if (!row.lastActivityAt || row.lastActivityAt === SESSION_TIMESTAMP_EPOCH) {
    return null;
  }
  const anchorMs = new Date(row.lastActivityAt).getTime();
  if (!Number.isFinite(anchorMs)) {
    return null;
  }
  return anchorMs + STALE_SESSION_DISPLAY_THRESHOLD_HOURS * MS_PER_HOUR + 1;
}
