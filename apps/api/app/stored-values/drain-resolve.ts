import { Prisma, withDb } from "@repo/database";
import { resolvedTargetsSql } from "./subject-resolvers";

export async function resolveStoredValueMarks(
  scope: StoredValueMarkScope,
  remainingMs = RESOLVE_TRANSACTION_TIMEOUT_MS
): Promise<{ marks: number; targets: number }> {
  const remaining = Math.max(1, Math.floor(remainingMs));
  const statementTimeoutMs = Math.min(RESOLVE_STATEMENT_TIMEOUT_MS, remaining);
  const [row] = await withDb.tx(
    async (tx) => {
      await tx.$executeRaw(
        Prisma.raw(`SET LOCAL statement_timeout = '${statementTimeoutMs}ms'`)
      );
      return await tx.$queryRaw<{ marks: number; targets: number }[]>(
        resolveStoredValueMarksSql(scope)
      );
    },
    { timeout: Math.min(RESOLVE_TRANSACTION_TIMEOUT_MS, remaining) }
  );
  return { marks: row?.marks ?? 0, targets: row?.targets ?? 0 };
}

export async function peekStoredValueMarkId(
  scope: StoredValueMarkScope
): Promise<string | undefined> {
  const [row] = await withDb((db) =>
    db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id::text AS id FROM stored_value_marks
      WHERE ${pickableMarksSql(scope)}
      ORDER BY id
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `)
  );
  return row?.id;
}

export type StoredValueMarkScope = {
  valueKeys: readonly string[];
  limit?: number;
  skippedMarkIds?: readonly string[];
};

export function resolveStoredValueMarksSql(
  scope: StoredValueMarkScope
): Prisma.Sql {
  return Prisma.sql`
    WITH picked AS (
      SELECT id FROM stored_value_marks
      WHERE ${pickableMarksSql(scope)}
      ORDER BY id
      LIMIT ${scope.limit ?? STORED_VALUE_RESOLVE_LIMIT}
      FOR UPDATE SKIP LOCKED
    ),
    taken AS (
      DELETE FROM stored_value_marks mark USING picked
      WHERE mark.id = picked.id
      RETURNING mark.value_key, mark.subject_kind, mark.subject_key, mark.marked_at
    ),
    subjects AS MATERIALIZED (
      SELECT value_key, subject_kind, subject_key, min(marked_at) AS marked_at
      FROM taken GROUP BY value_key, subject_kind, subject_key
    ),
    targets AS (
      SELECT value_key, target_key, organization_id,
             min(priority) AS priority, min(marked_at) AS marked_at
      FROM (${resolvedTargetsSql()}) resolved
      GROUP BY value_key, target_key, organization_id
    ),
    stamp AS (SELECT nextval('stored_value_dirty_seq') AS seq),
    queued AS (
      INSERT INTO stored_value_queue AS queue
        (value_key, target_key, organization_id, priority, dirty_seq, first_dirtied_at, next_attempt_at)
      SELECT value_key, target_key, organization_id, priority, stamp.seq, marked_at, now()
      FROM targets CROSS JOIN stamp
      ORDER BY value_key, target_key
      ON CONFLICT (value_key, target_key) DO UPDATE SET
        dirty_seq = EXCLUDED.dirty_seq,
        first_dirtied_at = LEAST(queue.first_dirtied_at, EXCLUDED.first_dirtied_at),
        priority = LEAST(queue.priority, EXCLUDED.priority),
        organization_id = EXCLUDED.organization_id,
        parked_at = NULL,
        next_attempt_at = CASE WHEN queue.parked_at IS NOT NULL
                               THEN now() + interval '1 hour'
                               WHEN queue.attempts = 0
                               THEN LEAST(queue.next_attempt_at, now())
                               ELSE queue.next_attempt_at END
      RETURNING 1
    )
    SELECT (SELECT count(*)::int FROM taken) AS marks,
           (SELECT count(*)::int FROM queued) AS targets
  `;
}

export const STORED_VALUE_RESOLVE_LIMIT = 1000;
const RESOLVE_STATEMENT_TIMEOUT_MS = 8000;
const RESOLVE_TRANSACTION_TIMEOUT_MS = 10_000;

function pickableMarksSql(scope: StoredValueMarkScope): Prisma.Sql {
  const skipped = scope.skippedMarkIds?.length
    ? Prisma.sql`AND NOT (id = ANY (${[...scope.skippedMarkIds]}::bigint[]))`
    : Prisma.empty;
  return Prisma.sql`value_key = ANY (${[...scope.valueKeys]}::text[]) ${skipped}`;
}
