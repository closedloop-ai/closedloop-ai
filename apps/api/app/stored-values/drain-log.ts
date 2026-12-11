import { Prisma, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { registeredStoredValueKeys } from "./registry";
import { StoredValuePriority } from "./stored-value-types";

export const StoredValueLogEvent = {
  DrainStart: "stored_values.drain_start",
  DrainRun: "stored_values.drain_run",
  BacklogStale: "stored_values.backlog_stale",
  TargetParked: "stored_values.target_parked",
  SchemaNotApplied: "stored_values.schema_not_applied",
  DatabaseUnavailable: "stored_values.database_unavailable",
  ResolveFailed: "stored_values.resolve_failed",
} as const;

export type StoredValueBacklog = {
  marksPending: number;
  oldestUnregisteredMarkAt: Date | null;
  queuedTargets: Record<StoredValuePriority, number>;
  oldestPendingAt: Record<StoredValuePriority, Date | null>;
  parkedTargets: number;
};

export async function readStoredValueBacklog(): Promise<StoredValueBacklog> {
  const keys = registeredStoredValueKeys();
  const [row] = await withDb((db) =>
    db.$queryRaw<BacklogRow[]>(Prisma.sql`
      SELECT
        (SELECT count(*)::int FROM stored_value_marks) AS "marksPending",
        (SELECT min(marked_at) FROM stored_value_marks
          WHERE NOT (value_key = ANY (${keys}::text[]))) AS "oldestUnregisteredMarkAt",
        (SELECT count(*)::int FROM stored_value_queue WHERE parked_at IS NOT NULL) AS "parkedTargets",
        COALESCE((
          SELECT json_agg(json_build_object(
            'priority', priority, 'count', count, 'oldest', oldest))
          FROM (
            SELECT priority, count(*)::int AS count, min(first_dirtied_at) AS oldest
            FROM stored_value_queue WHERE parked_at IS NULL GROUP BY priority
          ) by_priority
        ), '[]'::json) AS "byPriority"
    `)
  );
  const queuedTargets = emptyByPriority(0);
  const oldestPendingAt = emptyByPriority<Date | null>(null);
  for (const bucket of row?.byPriority ?? []) {
    queuedTargets[bucket.priority] = bucket.count;
    oldestPendingAt[bucket.priority] = new Date(bucket.oldest);
  }
  return {
    marksPending: row?.marksPending ?? 0,
    oldestUnregisteredMarkAt: row?.oldestUnregisteredMarkAt ?? null,
    queuedTargets,
    oldestPendingAt,
    parkedTargets: row?.parkedTargets ?? 0,
  };
}

export function logDrainStart(fields: Record<string, unknown>): void {
  log.info(StoredValueLogEvent.DrainStart, fields);
}

export function logDrainRun(
  backlog: StoredValueBacklog | null,
  run: Record<string, unknown>
): void {
  if (backlog === null) {
    log.info(StoredValueLogEvent.DrainRun, { ...run, backlogUnread: true });
    return;
  }
  const now = Date.now();
  const oldestPendingAgeMs = emptyByPriority<number | null>(null);
  for (const priority of PRIORITIES) {
    oldestPendingAgeMs[priority] = ageMs(
      backlog.oldestPendingAt[priority],
      now
    );
  }
  log.info(StoredValueLogEvent.DrainRun, {
    ...run,
    marksPending: backlog.marksPending,
    queuedTargets: backlog.queuedTargets,
    oldestPendingAgeMs,
    parkedTargets: backlog.parkedTargets,
  });
  const unregisteredAgeMs = ageMs(backlog.oldestUnregisteredMarkAt, now);
  const stale = PRIORITIES.filter(
    (priority) =>
      (oldestPendingAgeMs[priority] ?? -1) >= BACKLOG_STALE_AFTER_MS[priority]
  );
  const unregisteredStale =
    unregisteredAgeMs !== null &&
    unregisteredAgeMs >= UNREGISTERED_MARK_STALE_AFTER_MS;
  if (stale.length > 0 || unregisteredStale) {
    log.warn(StoredValueLogEvent.BacklogStale, {
      stalePriorities: stale,
      oldestPendingAgeMs,
      oldestUnregisteredMarkAgeMs: unregisteredAgeMs,
    });
  }
}

export function logTargetParked(fields: {
  valueKey: string;
  targetKey: string;
  organizationId: string;
  attempts: number;
  errorCode: string;
  reparked: boolean;
}): void {
  log.error(StoredValueLogEvent.TargetParked, fields);
}

export function logSchemaNotApplied(fields: { errorCode: string }): void {
  log.info(StoredValueLogEvent.SchemaNotApplied, fields);
}

export function logDatabaseUnavailable(fields: { errorCode: string }): void {
  log.warn(StoredValueLogEvent.DatabaseUnavailable, fields);
}

export function logResolveFailed(fields: {
  errorCode: string;
  limit: number;
  skippedMarkId: string | undefined;
}): void {
  if (fields.skippedMarkId === undefined) {
    log.warn(StoredValueLogEvent.ResolveFailed, fields);
  } else {
    log.error(StoredValueLogEvent.ResolveFailed, fields);
  }
}

type BacklogRow = {
  marksPending: number;
  oldestUnregisteredMarkAt: Date | null;
  parkedTargets: number;
  byPriority: {
    priority: StoredValuePriority;
    count: number;
    oldest: string;
  }[];
};

const PRIORITIES = Object.values(StoredValuePriority);
const MINUTE_MS = 60_000;
const BACKLOG_STALE_AFTER_MS: Record<StoredValuePriority, number> = {
  [StoredValuePriority.Fresh]: 5 * MINUTE_MS,
  [StoredValuePriority.FanOut]: 5 * MINUTE_MS,
  [StoredValuePriority.Backfill]: 60 * MINUTE_MS,
};
const UNREGISTERED_MARK_STALE_AFTER_MS = 60 * MINUTE_MS;

function emptyByPriority<T>(value: T): Record<StoredValuePriority, T> {
  return {
    [StoredValuePriority.Fresh]: value,
    [StoredValuePriority.FanOut]: value,
    [StoredValuePriority.Backfill]: value,
  };
}

function ageMs(at: Date | null, now: number): number | null {
  return at === null ? null : now - at.getTime();
}
