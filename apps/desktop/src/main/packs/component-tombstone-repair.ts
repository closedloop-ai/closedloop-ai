import type { DesktopPrisma } from "../database/prisma-client.js";
import {
  CANONICAL_UTC_TIMESTAMP_GLOB_SQL,
  isRealInstantSql,
} from "../database/session-timestamp-form.js";
import { reserveComponentOrderingKey } from "./component-tombstone.js";

export type ComponentTombstoneRepairDb = Pick<DesktopPrisma, "read" | "write">;

const STRANDED_TOMBSTONE_SQL = `uninstalled_at IS NOT NULL
       AND uninstalled_at GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
       AND (${isRealInstantSql("uninstalled_at")})
       AND (last_seen_at IS NULL
            OR (last_seen_at GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
                AND (${isRealInstantSql("last_seen_at")})
                AND last_seen_at <= uninstalled_at))`;

const UNREADABLE_TOMBSTONE_SQL = `uninstalled_at IS NOT NULL
       AND (NOT (uninstalled_at GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
                 AND (${isRealInstantSql("uninstalled_at")}))
            OR (last_seen_at IS NOT NULL
                AND NOT (last_seen_at GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
                         AND (${isRealInstantSql("last_seen_at")}))))`;

function chunkSelectSql(hasKeysetBound: boolean): string {
  const keysetSql = hasKeysetBound ? "\n       AND id > $1" : "";
  const limitParam = hasKeysetBound ? "$2" : "$1";
  return `SELECT id
      FROM agent_components
     WHERE ${STRANDED_TOMBSTONE_SQL}${keysetSql}
     ORDER BY id ASC
     LIMIT ${limitParam}`;
}

function repairChunkSql(idCount: number): string {
  const placeholders = Array.from(
    { length: idCount },
    (_, index) => `$${index + 2}`
  ).join(", ");
  return `UPDATE agent_components
        SET last_seen_at = $1
      WHERE id IN (${placeholders})
        AND ${STRANDED_TOMBSTONE_SQL}
        AND uninstalled_at < $1`;
}

const REPAIR_REMAINDER_SQL = `SELECT
       SUM(CASE WHEN ${STRANDED_TOMBSTONE_SQL} THEN 1 ELSE 0 END) AS "remaining",
       SUM(CASE WHEN ${UNREADABLE_TOMBSTONE_SQL} THEN 1 ELSE 0 END) AS "unreadable"
      FROM agent_components`;

const COMPONENT_TOMBSTONE_REPAIR_CHUNK = 200;

const MAX_CONSECUTIVE_FAILED_CHUNKS = 3;

function repairFailureMessage(error: unknown): string {
  return `component tombstone repair failed (ISS-6906): ${error instanceof Error ? error.message : String(error)}`;
}

function selectChunkIds(
  db: ComponentTombstoneRepairDb,
  chunkSize: number,
  bound: string | null
): Promise<{ id: string }[]> {
  const sql = chunkSelectSql(bound !== null);
  return db.read((reader) =>
    bound === null
      ? reader.$queryRawUnsafe<{ id: string }[]>(sql, chunkSize)
      : reader.$queryRawUnsafe<{ id: string }[]>(sql, bound, chunkSize)
  );
}

function repairChunk(
  db: ComponentTombstoneRepairDb,
  ids: readonly string[]
): Promise<number> {
  return db.write(async (client) => {
    const orderingKey = await reserveComponentOrderingKey(
      client,
      new Date().toISOString()
    );
    const affected = await client.$executeRawUnsafe(
      repairChunkSql(ids.length),
      orderingKey,
      ...ids
    );
    return typeof affected === "number" ? affected : 0;
  });
}

type RepairRemainderRow = {
  remaining: number | bigint | null;
  unreadable: number | bigint | null;
};

function remainderCount(value: number | bigint | null | undefined): number {
  const count = Number(value ?? 0);
  return Number.isFinite(count) ? count : 0;
}

async function reportRepairRemainder(
  db: ComponentTombstoneRepairDb,
  log: (message: string) => void
): Promise<void> {
  let rows: RepairRemainderRow[];
  try {
    rows = await db.read((reader) =>
      reader.$queryRawUnsafe<RepairRemainderRow[]>(REPAIR_REMAINDER_SQL)
    );
  } catch (error) {
    log(repairFailureMessage(error));
    return;
  }
  const remaining = remainderCount(rows[0]?.remaining);
  if (remaining > 0) {
    log(
      `component tombstone repair (ISS-6906): ${remaining} tombstone(s) could not be re-entered into the component sync lane — their uninstalled_at does not sort below a current ordering key, so cloud inventory may still show them installed`
    );
  }
  const unreadable = remainderCount(rows[0]?.unreadable);
  if (unreadable > 0) {
    log(
      `component tombstone repair (ISS-6906): ${unreadable} tombstone(s) carry a timestamp that is not a canonical real instant and were not classified — the sync lane orders these values as TEXT, so whether they reached the cloud cannot be determined here`
    );
  }
}

export async function repairStrandedComponentTombstones(
  db: ComponentTombstoneRepairDb,
  log: (message: string) => void,
  chunkSize: number = COMPONENT_TOMBSTONE_REPAIR_CHUNK
): Promise<number> {
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  let repaired = 0;
  let consecutiveFailures = 0;
  let lastBound: string | null = null;
  let drained = false;
  for (;;) {
    let candidates: { id: string }[];
    try {
      candidates = await selectChunkIds(db, safeChunkSize, lastBound);
    } catch (error) {
      log(repairFailureMessage(error));
      break;
    }
    if (candidates.length === 0) {
      drained = true;
      break;
    }
    const ids = candidates.map((row) => row.id);
    const nextBound = ids.reduce((max, id) => (id > max ? id : max), ids[0]);
    try {
      repaired += await repairChunk(db, ids);
      consecutiveFailures = 0;
    } catch (error) {
      log(repairFailureMessage(error));
      consecutiveFailures += 1;
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILED_CHUNKS) {
        break;
      }
    }
    lastBound = nextBound;
  }
  if (repaired > 0) {
    log(
      `component tombstone repair complete (ISS-6906): re-entered ${repaired} stranded uninstall(s) into the component sync lane`
    );
  }
  if (drained) {
    await reportRepairRemainder(db, log);
  }
  return repaired;
}
