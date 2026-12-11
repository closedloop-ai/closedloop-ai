import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  DESKTOP_AGENT_STATUS,
  EVENT_INSERT_PARAM_CAP,
  TERMINAL_STATUS_SET,
} from "./db-constants.js";
import { MS_PER_DAY } from "./db-helpers.js";
import type { Prisma } from "./generated/client.js";
import { deleteInvocationSyncStateForSessions } from "./invocation-sync-orphan-maintenance.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  AGENT_ENDED_AT_VALUE_SQL,
  isCanonicalUtcTimestamp,
  SESSION_STARTED_AT_FLOOR_SQL,
  sessionStartedAtFloor,
} from "./session-timestamp-form.js";

const TERMINAL_STATUS_VALUES = [...TERMINAL_STATUS_SET];

export const SWEEP_ID_CHUNK = EVENT_INSERT_PARAM_CAP - 1;

export const DEFAULT_STALE_SESSION_MINUTES = 180;

export const DEFAULT_SESSION_RETENTION_DAYS = 90;

export type StaleSessionSweepResult = {
  swept: number;
  sweptIds: string[];
  heldBack: number;
};

export type ExpiredSessionSweepResult = {
  purged: number;
  deferredUndelivered: number;
};

type StaleSessionRow = {
  id: string;
  endsWithError: number | null;
  startedAt: string | null;
  lastActivityAt: string;
};

export function sweepOrphanedSessions(
  prisma: DesktopPrisma,
  now: string,
  staleMinutes = DEFAULT_STALE_SESSION_MINUTES
): Promise<StaleSessionSweepResult> {
  return prisma.write((client) =>
    client.$transaction((tx) =>
      sweepStaleActiveSessions(tx, { now, staleMinutes })
    )
  );
}

export async function sweepStaleActiveSessions(
  tx: Prisma.TransactionClient,
  input: {
    now: string;
    staleMinutes?: number;
    excludeSessionId?: string;
  }
): Promise<StaleSessionSweepResult> {
  const { now } = input;
  const cutoff = new Date(
    new Date(now).valueOf() -
      (input.staleMinutes ?? DEFAULT_STALE_SESSION_MINUTES) * 60_000
  ).toISOString();
  const stale = await tx.session.findMany({
    where: {
      status: SESSION_STATUS.ACTIVE,
      updatedAt: { lt: cutoff },
      ...(input.excludeSessionId === undefined
        ? {}
        : { id: { not: input.excludeSessionId } }),
    },
    select: {
      id: true,
      endsWithError: true,
      startedAt: true,
      lastActivityAt: true,
    },
  });
  const sweepable: StaleSessionRow[] = [];
  let heldBack = 0;
  for (const row of stale) {
    if (hasCanonicalTimestampForm(row)) {
      sweepable.push(row);
    } else {
      heldBack += 1;
    }
  }
  for (let start = 0; start < sweepable.length; start += SWEEP_ID_CHUNK) {
    await sweepStaleChunk(
      tx,
      now,
      sweepable.slice(start, start + SWEEP_ID_CHUNK)
    );
  }
  return {
    swept: sweepable.length,
    sweptIds: sweepable.map((row) => row.id),
    heldBack,
  };
}

async function sweepStaleChunk(
  tx: Prisma.TransactionClient,
  now: string,
  batch: readonly { id: string; endsWithError: number | null }[]
): Promise<void> {
  const staleIds = batch.map((row) => row.id);
  const errorIds = batch
    .filter((row) => row.endsWithError === 1)
    .map((row) => row.id);
  // FEA-3266: a swept agent's `ended_at` must be its true LAST ACTIVITY, not
  // the sweep/boot time (`now`) — the same phantom-idle-tail bug FEA-3580
  // fixed for sessions. Agent duration is derived as `ended_at - started_at`
  // (see the subagent-type `avg_duration` in local-insights.ts), so stamping
  // `now` gives every swept agent a phantom idle tail of (sweepTime -
  // lastActivity), inflating that metric. Agents lack a denormalized
  // `last_activity_at` column, so derive it per-row from MAX(events.created_at)
  // over the agent's own events (GLOB-guarded to ISO timestamps).
  //
  // ISS-5182: the outer MAX is the FLOOR. This was previously a bare COALESCE,
  // which is a fallback, not a floor — when an agent HAS events but all of them
  // predate its `started_at` (a resumed session whose agent inherits
  // parent-transcript timestamps), the COALESCE took the earlier events value
  // and produced `ended_at < started_at`, i.e. a negative duration in
  // `avg_duration`. `recomputeSessionLastActivityAt` wraps its own COALESCE the
  // same way.
  //
  // ISS-6893: this arm is the recompute's twin again. ISS-5497 taught the
  // SESSION fold to canonicalize each `events.created_at` PER ROW before folding
  // it, and left the agent arm on the pre-ISS-5497 byte-wise `MAX()` with the
  // gap written down in place. That gap was real: `events.created_at` is raw
  // harness transcript text and the one timestamp column the FEA-3743 heal never
  // repairs, so a byte-wise fold over a mixed-precision or offset-form column
  // returns the EARLIER instant — which SHORTENS the swept agent's duration —
  // and `hasCanonicalTimestampForm` does NOT cover it, because that guard
  // deliberately gates only on the session columns the heal repairs. The value
  // is then exported to the cloud verbatim from this column (sync-source.ts), so
  // the drift is persisted and replicated rather than merely rendered.
  //
  // `AGENT_ENDED_AT_VALUE_SQL` is the SAME two-mode expression the session
  // recompute assigns, scoped to the agent's own events, so the floor above and
  // the canonicalization discipline are shared by construction rather than by
  // copy. Its legacy arm IS the expression this replaced, verbatim, so an agent
  // whose timestamps do not all canonicalize behaves exactly as it did before.
  //
  // lexical-timestamp-ok: the fold's comparison operands are canonicalized to
  // fixed-width UTC inside `AGENT_ENDED_AT_VALUE_SQL` (session-timestamp-form.ts)
  // before any `MAX` sees them, and the legacy arm it falls back to is `main`'s
  // shipped expression. ISS-5330's gate cannot follow the interpolated
  // expression into that module, so the marker is how that is declared.
  const agentPlaceholders = staleIds
    .map((_, index) => `$${index + 2}`)
    .join(", ");
  await tx.$executeRawUnsafe(
    `UPDATE agents
       SET status = '${DESKTOP_AGENT_STATUS.COMPLETED}',
           ended_at = ${AGENT_ENDED_AT_VALUE_SQL},
           updated_at = $1
     WHERE session_id IN (${agentPlaceholders})
       AND status NOT IN ('${DESKTOP_AGENT_STATUS.COMPLETED}', '${DESKTOP_AGENT_STATUS.ERROR}')`,
    now,
    ...staleIds
  );
  // FEA-3580: a swept session's `ended_at` must be its true LAST ACTIVITY,
  // NOT the sweep/boot time (`now`). Duration is derived as
  // `ended_at - started_at` (durMs / session_analytics.runtime_ms), so
  // stamping `now` gives every swept session a phantom idle tail of
  // (sweepTime - lastActivity) — hours or days of dead time it never
  // worked — inflating wall/runtime. `updated_at` still reflects the sweep.
  //
  // ISS-5182: floored to `started_at` for the same reason the agent arm is.
  // `last_activity_at` is NOT NULL with a 1970 epoch default, and the boot
  // chain REFUSES to sweep when `healSessionLastActivityAtFloor` fails
  // (sqlite.ts) precisely because "sweeping unhealed rows could stamp pre-start
  // ended_at values". That refusal is local to the boot path and cannot gate
  // the live `SessionStart` lane, which now runs this same body — so the floor
  // has to live in the statement rather than in the caller. Both MAX arguments
  // are non-NULL by construction, which matters because SQLite's scalar
  // `max(a, b)` propagates NULL (unlike the aggregate `MAX(col)`).
  //
  // ISS-5182 (review): non-NULL is necessary but NOT sufficient — the floor is
  // only a floor for values whose TEXT order is their TIME order, and these are
  // TEXT columns, so `max(a, b)` compares BYTE-WISE. A legacy offset-form
  // `started_at` like `2026-06-22T07:00:00-05:00` is chronologically 12:00Z but
  // sorts BELOW `2026-06-22T10:00:00Z`, so MAX would return the wrong operand
  // and stamp `ended_at` BEFORE the true start — the exact negative duration
  // this floor exists to prevent. `hasCanonicalTimestampForm` therefore holds
  // such a row out of the swept set entirely, so this statement only ever runs
  // on rows where byte order is time order.
  //
  // lexical-timestamp-ok: `hasCanonicalTimestampForm` filters the swept set to
  // canonical `…Z` rows before this UPDATE runs, so the guard is upstream of the
  // statement rather than inside it. ISS-5330's gate cannot see a JS-side filter,
  // so the marker is how that is declared.
  await tx.$executeRawUnsafe(
    `UPDATE sessions
       SET status = CASE WHEN ends_with_error = 1 THEN '${SESSION_STATUS.ERROR}' ELSE '${SESSION_STATUS.INACTIVE}' END,
           ended_at = MAX(${SESSION_STARTED_AT_FLOOR_SQL}, last_activity_at),
           updated_at = $1
     WHERE id IN (${staleIds.map((_, index) => `$${index + 2}`).join(", ")})`,
    now,
    ...staleIds
  );
  if (errorIds.length > 0) {
    await tx.$executeRawUnsafe(
      `UPDATE agents
         SET status = '${DESKTOP_AGENT_STATUS.ERROR}', updated_at = $1
       WHERE type = 'main'
         AND session_id IN (${errorIds
           .map((_, index) => `$${index + 2}`)
           .join(", ")})`,
      now,
      ...errorIds
    );
  }
}

export function sweepExpiredSessions(
  prisma: DesktopPrisma,
  now: string,
  retentionDays = DEFAULT_SESSION_RETENTION_DAYS
): Promise<ExpiredSessionSweepResult> {
  const cutoff = new Date(
    new Date(now).valueOf() - retentionDays * MS_PER_DAY
  ).toISOString();
  return prisma.write((client) =>
    client.$transaction(async (tx) => {
      const expired = await tx.session.findMany({
        where: {
          status: { in: TERMINAL_STATUS_VALUES },
          lastActivityAt: { lt: cutoff },
        },
        select: { id: true },
      });
      if (expired.length === 0) {
        return { purged: 0, deferredUndelivered: 0 };
      }
      const candidateIds = expired.map((row) => row.id);
      const undelivered = await selectUndeliveredSessionIds(tx, candidateIds);
      const expiredIds = candidateIds.filter((id) => !undelivered.has(id));
      for (let start = 0; start < expiredIds.length; start += SWEEP_ID_CHUNK) {
        await purgeExpiredChunk(
          tx,
          expiredIds.slice(start, start + SWEEP_ID_CHUNK)
        );
      }
      return {
        purged: expiredIds.length,
        deferredUndelivered: undelivered.size,
      };
    })
  );
}

async function purgeExpiredChunk(
  tx: Prisma.TransactionClient,
  expiredIds: string[]
): Promise<void> {
  const where = { sessionId: { in: expiredIds } };
  await tx.event.deleteMany({ where });
  await tx.$executeRawUnsafe(
    `DELETE FROM token_events WHERE session_id IN (${expiredIds
      .map((_, index) => `$${index + 1}`)
      .join(", ")})`,
    ...expiredIds
  );
  await tx.sessionActivitySegment.deleteMany({ where });
  await tx.sessionTurnBucket.deleteMany({ where });
  await tx.tokenUsage.deleteMany({ where });
  await tx.codexTraceSpan.deleteMany({ where });
  await tx.claudeCodeCostEvent.deleteMany({ where });
  await tx.claudeCodePermissionEvent.deleteMany({ where });
  await tx.claudeCodeApiRequest.deleteMany({ where });
  await tx.claudeCodeErrorEvent.deleteMany({ where });
  await tx.claudeCodePermissionModeChange.deleteMany({ where });
  await tx.claudeCodeMcpServerConnection.deleteMany({ where });
  await tx.claudeCodeAuthEvent.deleteMany({ where });
  await tx.claudeCodePluginEvent.deleteMany({ where });
  await tx.claudeCodeLinesOfCode.deleteMany({ where });
  await tx.claudeCodeSessionStart.deleteMany({ where });
  await tx.claudeCodeToolResult.deleteMany({ where });
  await tx.claudeCodeActiveTime.deleteMany({ where });
  await tx.claudeCodeSessionIdentity.deleteMany({ where });
  await tx.claudeCodeLlmRequest.deleteMany({ where });
  await tx.sessionArtifactLink.deleteMany({ where });
  await tx.artifactLinkBackfillSeen.deleteMany({ where });
  await tx.activitySegmentBackfillSeen.deleteMany({ where });
  await tx.pullRequest.deleteMany({ where });
  await tx.sessionAnalytics.deleteMany({ where });
  await tx.agentComponentSessionUsage.deleteMany({ where });
  await tx.sessionActivityMetrics.deleteMany({ where });
  await deleteInvocationSyncStateForSessions(tx, expiredIds);
  await tx.session.deleteMany({ where: { id: { in: expiredIds } } });
}

async function selectUndeliveredSessionIds(
  tx: Prisma.TransactionClient,
  candidateIds: string[]
): Promise<Set<string>> {
  const undelivered = new Set<string>();
  for (let start = 0; start < candidateIds.length; start += SWEEP_ID_CHUNK) {
    const rows = await tx.agentSessionSyncOutbox.findMany({
      where: {
        externalSessionId: {
          in: candidateIds.slice(start, start + SWEEP_ID_CHUNK),
        },
      },
      select: { externalSessionId: true },
    });
    for (const row of rows) {
      undelivered.add(row.externalSessionId);
    }
  }
  return undelivered;
}

function hasCanonicalTimestampForm(row: StaleSessionRow): boolean {
  return (
    isCanonicalUtcTimestamp(row.lastActivityAt) &&
    isCanonicalUtcTimestamp(sessionStartedAtFloor(row.startedAt))
  );
}
