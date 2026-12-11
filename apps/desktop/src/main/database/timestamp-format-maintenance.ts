import { readZoneLessAsUtc, toCanonicalIso, validIso } from "./db-helpers.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  CANONICAL_UTC_TIMESTAMP_GLOB_SQL,
  HEALABLE_TIMESTAMP_DATE_ONLY_GLOB_SQL,
  HEALABLE_TIMESTAMP_T_FORM_GLOB_SQL,
} from "./session-timestamp-form.js";

type TimestampColumn = {
  table: string;
  column: string;
  syncOwnerSessionIdColumn?: string;
  healByRowId?: boolean;
};

const HEALED_COLUMNS: readonly TimestampColumn[] = [
  { table: "sessions", column: "started_at" },
  { table: "sessions", column: "last_activity_at" },
  { table: "token_usage", column: "created_at", healByRowId: true },
  { table: "codex_trace_span", column: "start_time", healByRowId: true },
  { table: "codex_trace_span", column: "end_time", healByRowId: true },
  {
    table: "session_artifact_links",
    column: "observed_at",
    syncOwnerSessionIdColumn: "session_id",
    healByRowId: true,
  },
  { table: "artifacts", column: "first_pushed_at", healByRowId: true },
  { table: "artifacts", column: "observed_at", healByRowId: true },
  { table: "pull_requests", column: "observed_at", healByRowId: true },
] as const;

const NON_CANONICAL_TIMESTAMP_PREDICATE = (column: string): string =>
  `${column} IS NOT NULL
   AND (${column} GLOB ${HEALABLE_TIMESTAMP_T_FORM_GLOB_SQL}
        OR ${column} GLOB ${HEALABLE_TIMESTAMP_DATE_ONLY_GLOB_SQL})
   AND ${column} NOT GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}`;

export const ROW_HEAL_PAGE_SIZE = 500;

export type TimestampFormatHealResult = {
  rewritten: number;
  healedSessionIds: string[];
};

const HEALED_SESSION_COLUMNS: ReadonlySet<string> = new Set([
  "started_at",
  "last_activity_at",
]);

export async function normalizeStoredTimestampFormats(
  prisma: DesktopPrisma,
  log: (msg: string) => void,
  now: () => string
): Promise<TimestampFormatHealResult> {
  let rewritten = 0;
  const healedSessionIds = new Set<string>();
  for (const target of HEALED_COLUMNS) {
    try {
      rewritten += await healColumn(prisma, target, now, healedSessionIds);
    } catch (e) {
      log(
        `timestamp-format heal: ${target.table}.${target.column} failed: ${e instanceof Error ? e.message : String(e)}`
      );
    }
  }
  if (rewritten > 0) {
    log(
      `timestamp-format heal: normalized ${rewritten} non-canonical timestamp value(s) to UTC 'Z' form`
    );
  }
  return { rewritten, healedSessionIds: [...healedSessionIds] };
}

function healColumn(
  prisma: DesktopPrisma,
  target: TimestampColumn,
  now: () => string,
  healedSessionIds: Set<string>
): Promise<number> {
  return target.healByRowId
    ? healColumnByRowId(prisma, target, now)
    : healColumnByValue(prisma, target, now, healedSessionIds);
}

async function healColumnByValue(
  prisma: DesktopPrisma,
  target: TimestampColumn,
  now: () => string,
  healedSessionIds: Set<string>
): Promise<number> {
  const { table, column } = target;
  const rows = await prisma.client.$queryRawUnsafe<{ value: string }[]>(
    `SELECT DISTINCT ${column} AS value FROM ${table}
     WHERE ${NON_CANONICAL_TIMESTAMP_PREDICATE(column)}`
  );
  const isSessionColumn =
    table === "sessions" && HEALED_SESSION_COLUMNS.has(column);
  let count = 0;
  for (const { value } of rows) {
    const canonical = canonicalizeStoredTimestamp(value);
    if (canonical === value) {
      continue;
    }
    if (isSessionColumn) {
      const updatedRows = await prisma.write((client) =>
        client.$queryRawUnsafe<{ id: string }[]>(
          `UPDATE ${table} SET ${column} = $1, updated_at = $2
             WHERE ${column} = $3
             RETURNING id`,
          canonical,
          now(),
          value
        )
      );
      for (const { id } of updatedRows) {
        healedSessionIds.add(id);
      }
      count += updatedRows.length;
    } else {
      count += await prisma.write((client) =>
        client.$executeRawUnsafe(
          `UPDATE ${table} SET ${column} = $1 WHERE ${column} = $2`,
          canonical,
          value
        )
      );
    }
  }
  return count;
}

type PendingRowRewrite = {
  rowId: number;
  canonical: string;
};

async function healColumnByRowId(
  prisma: DesktopPrisma,
  target: TimestampColumn,
  now: () => string
): Promise<number> {
  const { table, column, syncOwnerSessionIdColumn } = target;
  let count = 0;
  let cursor = 0;
  for (;;) {
    const rows = await prisma.client.$queryRawUnsafe<
      { rid: number | bigint; value: string }[]
    >(
      `SELECT rowid AS rid, ${column} AS value FROM ${table}
       WHERE rowid > $1 AND ${NON_CANONICAL_TIMESTAMP_PREDICATE(column)}
       ORDER BY rowid LIMIT ${ROW_HEAL_PAGE_SIZE}`,
      cursor
    );
    if (rows.length === 0) {
      return count;
    }
    const pending: PendingRowRewrite[] = [];
    for (const { rid, value } of rows) {
      const rowId = Number(rid);
      cursor = rowId;
      const canonical = canonicalizeStoredTimestamp(value);
      if (canonical !== value) {
        pending.push({ rowId, canonical });
      }
    }
    if (pending.length === 0) {
      continue;
    }
    if (syncOwnerSessionIdColumn) {
      await requeueOwningSessionsForSync(
        prisma,
        { ...target, syncOwnerSessionIdColumn },
        pending,
        now()
      );
    }
    count += await rewritePage(prisma, table, column, pending);
  }
}

function rewritePage(
  prisma: DesktopPrisma,
  table: string,
  column: string,
  pending: readonly PendingRowRewrite[]
): Promise<number> {
  return prisma.write(async (client) => {
    let written = 0;
    for (const { rowId, canonical } of pending) {
      written += await client.$executeRawUnsafe(
        `UPDATE ${table} SET ${column} = $1 WHERE rowid = $2`,
        canonical,
        rowId
      );
    }
    return written;
  });
}

async function requeueOwningSessionsForSync(
  prisma: DesktopPrisma,
  target: TimestampColumn & { syncOwnerSessionIdColumn: string },
  pending: readonly PendingRowRewrite[],
  now: string
): Promise<void> {
  const placeholders = pending.map((_, i) => `$${i + 2}`).join(",");
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `UPDATE sessions SET updated_at = $1
         WHERE id IN (
           SELECT ${target.syncOwnerSessionIdColumn} FROM ${target.table}
           WHERE rowid IN (${placeholders})
         )`,
      now,
      ...pending.map((p) => p.rowId)
    )
  );
}

function canonicalizeStoredTimestamp(value: string): string {
  const readable = readZoneLessAsUtc(value);
  return validIso(readable) === null ? value : toCanonicalIso(readable);
}
