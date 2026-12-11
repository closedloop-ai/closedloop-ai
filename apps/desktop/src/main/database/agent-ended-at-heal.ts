import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { DESKTOP_AGENT_STATUS } from "./db-constants.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { SESSION_ANALYTICS_BACKFILL_CHUNK } from "./session-analytics-rollup.js";
import {
  bumpSessionsUpdatedAt,
  chunkWatermark,
} from "./session-sync-watermark.js";
import {
  AGENT_CANONICAL_ENDED_AT_SQL,
  AGENT_ENDED_AT_VALUE_SQL,
  CANONICAL_UTC_TIMESTAMP_GLOB_SQL,
  canonicalizeHealableTimestampSql,
  ISO_DATE_PREFIX_GLOB_SQL,
} from "./session-timestamp-form.js";

export type AgentEndedAtHealResult = {
  healed: number;
  failedChunks: number;
  unreadable: number;
  legacy: number;
};

export async function healSweptAgentEndedAt(
  prisma: DesktopPrisma,
  now: string,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<AgentEndedAtHealResult> {
  const candidates = await prisma.read((reader) =>
    reader.$queryRawUnsafe<AgentEndedAtCandidateRow[]>(
      AGENT_ENDED_AT_DISCOVERY_SQL
    )
  );
  const unreadable = candidates.filter((row) => row.unreadable === 1).length;
  const legacy = candidates.filter(
    (row) => row.unreadable !== 1 && row.legacy === 1
  ).length;
  if (unreadable > 0) {
    log(
      `agent ended_at heal: ${unreadable} agent(s) have an un-canonicalizable stored ended_at and were left as stored`
    );
  }
  if (legacy > 0) {
    log(
      `agent ended_at heal: ${legacy} agent(s) fold in legacy mode and could not be judged; they were left as stored and may still be too early`
    );
  }
  const violating = candidates.filter(
    (row) => row.unreadable !== 1 && row.legacy !== 1
  );
  if (violating.length === 0) {
    return { healed: 0, failedChunks: 0, unreadable, legacy };
  }

  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  let healed = 0;
  let failedChunks = 0;
  for (let start = 0; start < violating.length; start += safeChunkSize) {
    const chunk = violating.slice(start, start + safeChunkSize);
    const chunkNow = chunkWatermark(now, start / safeChunkSize);
    try {
      healed += await prisma.write((client) =>
        client.$transaction(async (tx) => {
          const ids = chunk.map((row) => row.id);
          const writable = await tx.$queryRawUnsafe<AgentEndedAtBumpRow[]>(
            buildAgentEndedAtRecheckSql(chunk.length),
            ...ids
          );
          if (writable.length === 0) {
            return 0;
          }
          const written = await tx.$executeRawUnsafe(
            buildAgentEndedAtUpdateSql(chunk.length),
            chunkNow,
            ...ids
          );
          const bumpIds = bumpableSessionIds(writable);
          if (bumpIds.length > 0) {
            await bumpSessionsUpdatedAt(tx, bumpIds, chunkNow);
          }
          return written;
        })
      );
    } catch (error) {
      failedChunks += 1;
      log(
        `agent ended_at heal failed for chunk [${start}, ${start + chunk.length}): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  if (failedChunks > 0) {
    log(
      `agent ended_at heal: ${failedChunks} chunk(s) failed, will retry next boot`
    );
  }
  return { healed, failedChunks, unreadable, legacy };
}

type AgentEndedAtBumpRow = {
  id: string;
  sessionId: string;
  sessionStatus: string | null;
};

type AgentEndedAtCandidateRow = AgentEndedAtBumpRow & {
  unreadable: number;
  legacy: number;
};

const CANONICAL_STORED_ENDED_AT_SQL =
  canonicalizeHealableTimestampSql("ended_at");

const AGENT_HAS_NON_CANONICAL_FOLD_OPERAND_SQL = `(
       (
         started_at GLOB ${ISO_DATE_PREFIX_GLOB_SQL}
         AND started_at NOT GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
       )
       OR EXISTS (
         SELECT 1
           FROM events e
          WHERE e.agent_id = agents.id
            AND e.created_at GLOB ${ISO_DATE_PREFIX_GLOB_SQL}
            AND e.created_at NOT GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
       )
     )`;

const AGENT_TERMINAL_STATUS_SQL = `status IN ('${DESKTOP_AGENT_STATUS.COMPLETED}', '${DESKTOP_AGENT_STATUS.ERROR}')`;

/**
 * The whole qualifying test, spelled ONCE because discovery and the write BOTH
 * have to apply it — see {@link buildAgentEndedAtUpdateSql} for why the write
 * re-asserts rather than trusting the id list. Two statements evaluating the
 * same rule is exactly the kind of pair that drifts, so there is one expression.
 *
 * lexical-timestamp-ok: the `>` compares the canonical arm of
 * `AGENT_ENDED_AT_VALUE_SQL` against `canonicalizeHealableTimestampSql(ended_at)`
 * — BOTH operands are re-expressed as fixed-width canonical UTC inside
 * session-timestamp-form.ts before the comparison sees them, and the arm is NULL
 * (so the row does not qualify) whenever that re-expression is not possible.
 * ISS-5330's gate cannot follow the interpolated expressions into that module,
 * so the marker is how that is declared.
 */
const AGENT_ENDED_AT_QUALIFIES_SQL = `ended_at IS NOT NULL
   AND ${AGENT_TERMINAL_STATUS_SQL}
   AND ${AGENT_HAS_NON_CANONICAL_FOLD_OPERAND_SQL}
   AND COALESCE(${AGENT_CANONICAL_ENDED_AT_SQL}, ${CANONICAL_STORED_ENDED_AT_SQL})
       > ${CANONICAL_STORED_ENDED_AT_SQL}`;

const AGENT_BUMP_ROW_PROJECTION_SQL = `id,
    session_id AS sessionId,
    (SELECT s.status FROM sessions s WHERE s.id = agents.session_id) AS sessionStatus`;

/**
 * `agents` is deliberately UNALIASED: the interpolated fold resolves
 * `agents.id` (its event scope) and a bare `started_at` (its floor) against this
 * FROM clause exactly as it does inside the sweep's `UPDATE agents`, so the
 * value discovery judges is the value the write will store.
 *
 * Discovery is the qualifying test WIDENED to admit the two classes this pass
 * CANNOT judge, so they are seen and counted rather than silently missing: a
 * stored value that will not canonicalize, and a fold that will not (legacy
 * mode). `COALESCE(<canonical fold> > <canonical stored>, 1)` is that widening
 * in one term — the comparison is NULL exactly when either operand is NULL, and
 * `COALESCE(NULL, 1)` admits the row — which keeps the fold to ONE evaluation in
 * the predicate. Neither class can ever be written: both make
 * {@link AGENT_ENDED_AT_QUALIFIES_SQL} false, and both are filtered out in JS
 * before chunking.
 *
 * The `legacy` flag column costs a SECOND fold evaluation, and that is a
 * deliberate trade the sibling session heal declined. It could afford to,
 * running awaited on the pre-sweep boot path where it measured 63ms vs 40ms;
 * this pass runs in the background chain on the reader pool, so the honest count
 * is worth more here than the saved scan.
 *
 * lexical-timestamp-ok: the `>` compares `AGENT_CANONICAL_ENDED_AT_SQL` against
 * `canonicalizeHealableTimestampSql(ended_at)` — BOTH operands are re-expressed
 * as fixed-width canonical UTC inside session-timestamp-form.ts before the
 * comparison sees them, so byte order IS time order here. Either operand is NULL
 * exactly when its re-expression is impossible, and the enclosing `COALESCE(…,1)`
 * routes that row to the `legacy`/`unreadable` counts instead of to a write —
 * so a value this gate would be right to distrust is never compared, only
 * reported. ISS-5330's gate cannot follow the interpolated expressions into that
 * module, so the marker is how that is declared.
 */
const AGENT_ENDED_AT_DISCOVERY_SQL = `SELECT
    ${AGENT_BUMP_ROW_PROJECTION_SQL},
    CASE WHEN ${CANONICAL_STORED_ENDED_AT_SQL} IS NULL THEN 1 ELSE 0 END AS unreadable,
    CASE WHEN ${AGENT_CANONICAL_ENDED_AT_SQL} IS NULL THEN 1 ELSE 0 END AS legacy
  FROM agents
 WHERE ended_at IS NOT NULL
   AND ${AGENT_TERMINAL_STATUS_SQL}
   AND ${AGENT_HAS_NON_CANONICAL_FOLD_OPERAND_SQL}
   AND COALESCE(
         ${AGENT_CANONICAL_ENDED_AT_SQL} > ${CANONICAL_STORED_ENDED_AT_SQL},
         1
       )`;

function buildAgentEndedAtUpdateSql(idCount: number): string {
  const placeholders = Array.from(
    { length: idCount },
    (_, index) => `$${index + 2}`
  ).join(", ");
  return `UPDATE agents
       SET ended_at = ${AGENT_ENDED_AT_VALUE_SQL},
           updated_at = $1
     WHERE id IN (${placeholders})
       AND ${AGENT_ENDED_AT_QUALIFIES_SQL}`;
}

function bumpableSessionIds(rows: readonly AgentEndedAtBumpRow[]): string[] {
  return [
    ...new Set(
      rows
        .filter((row) => row.sessionStatus !== SESSION_STATUS.ACTIVE)
        .map((row) => row.sessionId)
    ),
  ];
}

function buildAgentEndedAtRecheckSql(idCount: number): string {
  const placeholders = Array.from(
    { length: idCount },
    (_, index) => `$${index + 1}`
  ).join(", ");
  return `SELECT ${AGENT_BUMP_ROW_PROJECTION_SQL}
     FROM agents
    WHERE id IN (${placeholders})
      AND ${AGENT_ENDED_AT_QUALIFIES_SQL}`;
}
