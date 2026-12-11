import { Prisma, withDb } from "@repo/database";
import type { StoredValue } from "./stored-value-types";

export async function runStoredValueBatch(
  request: StoredValueBatchRequest
): Promise<StoredValueBatchResult> {
  return await withDb.tx(
    async (tx) => {
      await tx.$executeRaw(
        Prisma.raw(
          `SET LOCAL statement_timeout = '${STORED_VALUE_BATCH_STATEMENT_TIMEOUT_MS}ms'`
        )
      );
      if (!(await takeDrainSlot(tx))) {
        return { kind: StoredValueBatchOutcome.NoSlot };
      }
      const claimed = await claimQueueRows(tx, request);
      if (claimed.length === 0) {
        return { kind: StoredValueBatchOutcome.Empty };
      }
      const value = request.value;
      const keys = claimed.map((row) => row.targetKey);
      const locked = new Set(await lockTargets(tx, value, keys));
      const existing = new Set(await existingTargets(tx, value, keys));
      const recomputed = claimed.filter((row) => locked.has(row.targetKey));
      const vanished = claimed.filter((row) => !existing.has(row.targetKey));
      const skipped = claimed.filter(
        (row) => existing.has(row.targetKey) && !locked.has(row.targetKey)
      );
      if (recomputed.length > 0) {
        await tx.$executeRaw(recomputeStatementSql(value, recomputed));
      }
      await clearClaimedRows(tx, value, [...recomputed, ...vanished]);
      await storedValueDrainTestHooks.beforeBatchCommit?.();
      return {
        kind: StoredValueBatchOutcome.Done,
        claimed,
        recomputed: recomputed.length,
        skipped: skipped.map((row) => row.targetKey),
      };
    },
    { timeout: STORED_VALUE_BATCH_TRANSACTION_TIMEOUT_MS }
  );
}

export type StoredValueBatchRequest = {
  value: StoredValue;
  watermark: string;
  excluded: readonly string[];
  only?: readonly string[];
  perOrganization: number;
};

export type StoredValueClaim = {
  valueKey: string;
  targetKey: string;
  organizationId: string;
  dirtySeq: string;
  attempts: number;
  priority: number;
};

export const StoredValueBatchOutcome = {
  Done: "done",
  Empty: "empty",
  NoSlot: "no_slot",
} as const;

export type StoredValueBatchResult =
  | { kind: typeof StoredValueBatchOutcome.Empty }
  | { kind: typeof StoredValueBatchOutcome.NoSlot }
  | {
      kind: typeof StoredValueBatchOutcome.Done;
      claimed: StoredValueClaim[];
      recomputed: number;
      skipped: string[];
    };

export const storedValueDrainTestHooks: {
  beforeBatchCommit?: () => Promise<void>;
} = {};

export const STORED_VALUE_BATCH_TRANSACTION_TIMEOUT_MS = 3000;
export const STORED_VALUE_BATCH_STATEMENT_TIMEOUT_MS = 2000;
export const STORED_VALUE_DRAIN_SLOT_CLASS = 13_964;

export function recomputeStatementSql(
  value: StoredValue,
  rows: readonly Pick<StoredValueClaim, "targetKey" | "organizationId">[]
): Prisma.Sql {
  const byOrganization = new Map<string, string[]>();
  for (const row of rows) {
    const ids = byOrganization.get(row.organizationId) ?? [];
    ids.push(row.targetKey);
    byOrganization.set(row.organizationId, ids);
  }
  const recomputed = Prisma.join(
    [...byOrganization].map(
      ([organizationId, ids]) =>
        Prisma.sql`(${value.recomputeSql(organizationId, ids)})`
    ),
    " UNION ALL "
  );
  const target = Prisma.raw(quoteIdent(value.target.table));
  const key = Prisma.raw(quoteIdent(value.target.keyColumn));
  const assignments = Prisma.raw(
    value.columns
      .map((column) => `${quoteIdent(column)} = v.${quoteIdent(column)}`)
      .join(", ")
  );
  const stored = Prisma.raw(
    value.columns.map((column) => `t.${quoteIdent(column)}`).join(", ")
  );
  const computed = Prisma.raw(
    value.columns.map((column) => `v.${quoteIdent(column)}`).join(", ")
  );
  return Prisma.sql`
    UPDATE ${target} t SET ${assignments}
    FROM (${recomputed}) v
    WHERE t.${key} = v.target_id::${Prisma.raw(value.target.keyType)}
      AND ROW(${stored}) IS DISTINCT FROM ROW(${computed})
  `;
}

async function takeDrainSlot(tx: Prisma.TransactionClient): Promise<boolean> {
  const [first, second] = STORED_VALUE_DRAIN_SLOTS;
  const [row] = await tx.$queryRaw<{ slot: number | null }[]>(Prisma.sql`
    SELECT CASE
      WHEN pg_try_advisory_xact_lock(${STORED_VALUE_DRAIN_SLOT_CLASS}::int, ${first}::int) THEN ${first}::int
      WHEN pg_try_advisory_xact_lock(${STORED_VALUE_DRAIN_SLOT_CLASS}::int, ${second}::int) THEN ${second}::int
    END AS slot
  `);
  return row?.slot !== null && row?.slot !== undefined;
}

function claimQueueRows(
  tx: Prisma.TransactionClient,
  request: StoredValueBatchRequest
): Promise<StoredValueClaim[]> {
  return tx.$queryRaw<StoredValueClaim[]>(Prisma.sql`
    ${claimableQueueRowsSql(request)}
    FOR UPDATE OF queue SKIP LOCKED
  `);
}

export function peekStoredValueClaims(
  request: StoredValueBatchRequest
): Promise<StoredValueClaim[]> {
  return withDb((db) =>
    db.$queryRaw<StoredValueClaim[]>(claimableQueueRowsSql(request))
  );
}

export function claimableQueueRowsSql(
  request: StoredValueBatchRequest
): Prisma.Sql {
  const { value } = request;
  const due = Prisma.sql`
    ${dueQueueRowsSql(value)}
      AND dirty_seq <= ${request.watermark}::bigint
      AND NOT (value_key || ':' || target_key = ANY (${[...request.excluded]}::text[]))
      ${request.only ? Prisma.sql`AND target_key = ANY (${[...request.only]}::text[])` : Prisma.empty}
  `;
  return Prisma.sql`
    SELECT queue.value_key AS "valueKey", queue.target_key AS "targetKey",
           queue.organization_id::text AS "organizationId",
           queue.dirty_seq::text AS "dirtySeq", queue.attempts,
           queue.priority::int AS priority
    FROM stored_value_queue queue
    WHERE ${due}
      AND (queue.value_key, queue.target_key) IN (
        SELECT value_key, target_key FROM (
          SELECT value_key, target_key, priority, first_dirtied_at, organization_id,
                 row_number() OVER (
                   PARTITION BY organization_id ORDER BY priority, first_dirtied_at, target_key
                 ) AS organization_rank
          FROM (${claimHeadWindowSql(value, due)}) head
        ) candidate
        WHERE organization_rank <= ${request.perOrganization}
        ORDER BY priority, first_dirtied_at, target_key
        LIMIT ${value.batchSize}
      )
    ORDER BY queue.target_key
  `;
}

async function lockTargets(
  tx: Prisma.TransactionClient,
  value: StoredValue,
  keys: readonly string[]
): Promise<string[]> {
  const rows = await tx.$queryRaw<{ key: string }[]>(Prisma.sql`
    SELECT t.${Prisma.raw(quoteIdent(value.target.keyColumn))}::text AS key
    FROM ${Prisma.raw(quoteIdent(value.target.table))} t
    WHERE ${targetKeyMatch(value, keys)}
    ORDER BY t.${Prisma.raw(quoteIdent(value.target.keyColumn))}
    FOR NO KEY UPDATE OF t SKIP LOCKED
  `);
  return rows.map((row) => row.key);
}

async function existingTargets(
  tx: Prisma.TransactionClient,
  value: StoredValue,
  keys: readonly string[]
): Promise<string[]> {
  const rows = await tx.$queryRaw<{ key: string }[]>(Prisma.sql`
    SELECT t.${Prisma.raw(quoteIdent(value.target.keyColumn))}::text AS key
    FROM ${Prisma.raw(quoteIdent(value.target.table))} t
    WHERE ${targetKeyMatch(value, keys)}
  `);
  return rows.map((row) => row.key);
}

async function clearClaimedRows(
  tx: Prisma.TransactionClient,
  value: StoredValue,
  rows: readonly StoredValueClaim[]
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await tx.$executeRaw(Prisma.sql`
    DELETE FROM stored_value_queue queue
    USING unnest(
      ${rows.map((row) => row.targetKey)}::text[],
      ${rows.map((row) => row.dirtySeq)}::bigint[]
    ) AS cleared(target_key, dirty_seq)
    WHERE queue.value_key = ${value.key}
      AND queue.target_key = cleared.target_key
      AND queue.dirty_seq = cleared.dirty_seq
  `);
}

function targetKeyMatch(
  value: StoredValue,
  keys: readonly string[]
): Prisma.Sql {
  const column = Prisma.raw(`t.${quoteIdent(value.target.keyColumn)}`);
  const keyType = Prisma.raw(value.target.keyType);
  return Prisma.sql`${column} = ANY (${[...keys]}::${keyType}[])`;
}

function quoteIdent(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

export const STORED_VALUE_CLAIM_WINDOW_BATCHES = 10;

function dueQueueRowsSql(value: StoredValue): Prisma.Sql {
  return Prisma.sql`${unparkedQueueRowsSql(value)} AND ${QUEUE_ROW_DUE_SQL}`;
}

function unparkedQueueRowsSql(value: StoredValue): Prisma.Sql {
  return Prisma.sql`value_key = ${value.key} AND parked_at IS NULL`;
}

const QUEUE_ROW_DUE_SQL = Prisma.sql`next_attempt_at <= now()`;

function claimHeadWindowSql(value: StoredValue, rows: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    SELECT value_key, target_key, priority, first_dirtied_at, organization_id,
           next_attempt_at
    FROM stored_value_queue WHERE ${rows}
    ORDER BY priority, first_dirtied_at, target_key
    LIMIT ${value.batchSize * STORED_VALUE_CLAIM_WINDOW_BATCHES}
  `;
}

const STORED_VALUE_DRAIN_SLOTS = [0, 1] as const;
