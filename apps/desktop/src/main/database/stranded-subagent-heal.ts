import { DESKTOP_AGENT_STATUS, TERMINAL_STATUSES } from "./db-constants.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { SESSION_ANALYTICS_BACKFILL_CHUNK } from "./session-analytics-rollup.js";
import {
  bumpSessionsUpdatedAt,
  chunkWatermark,
} from "./session-sync-watermark.js";
import { AGENT_ENDED_AT_VALUE_SQL } from "./session-timestamp-form.js";

export type StrandedSubagentHealResult = {
  healed: number;
  failedChunks: number;
  skipped: number;
};

export async function healStrandedSubagents(
  prisma: DesktopPrisma,
  now: string,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<StrandedSubagentHealResult> {
  const candidates = await prisma.read((reader) =>
    reader.$queryRawUnsafe<StrandedSubagentRow[]>(
      STRANDED_SUBAGENT_DISCOVERY_SQL,
      now
    )
  );
  if (candidates.length === 0) {
    return { healed: 0, failedChunks: 0, skipped: 0 };
  }

  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  let healed = 0;
  let failedChunks = 0;
  let skipped = 0;
  for (let start = 0; start < candidates.length; start += safeChunkSize) {
    const chunk = candidates.slice(start, start + safeChunkSize);
    const chunkNow = chunkWatermark(now, start / safeChunkSize);
    try {
      const written = await prisma.write((client) =>
        client.$transaction(async (tx) => {
          const rows = await tx.$queryRawUnsafe<StrandedSubagentRow[]>(
            buildStrandedSubagentUpdateSql(chunk.length),
            chunkNow,
            ...chunk.map((row) => row.id)
          );
          const sessionIds = [...new Set(rows.map((row) => row.sessionId))];
          if (sessionIds.length > 0) {
            await bumpSessionsUpdatedAt(tx, sessionIds, chunkNow);
          }
          return rows.length;
        })
      );
      healed += written;
      skipped += chunk.length - written;
    } catch (error) {
      failedChunks += 1;
      log(
        `stranded subagent heal failed for chunk [${start}, ${start + chunk.length}): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  if (healed > 0) {
    log(
      `stranded subagent heal (ISS-7474): closed ${healed} subagent(s) left running on a terminal session`
    );
  }
  if (skipped > 0) {
    log(
      `stranded subagent heal: ${skipped} discovered candidate(s) no longer qualified at write time and were left as stored; any still stranded are re-selected next boot`
    );
  }
  if (failedChunks > 0) {
    log(
      `stranded subagent heal: ${failedChunks} chunk(s) failed, will retry next boot`
    );
  }
  return { healed, failedChunks, skipped };
}

type StrandedSubagentRow = {
  id: string;
  sessionId: string;
};

const NON_TERMINAL_SUBAGENT_SQL = `agents.type = 'subagent'
   AND agents.status NOT IN ('${DESKTOP_AGENT_STATUS.COMPLETED}', '${DESKTOP_AGENT_STATUS.ERROR}')`;

function sessionBumpIsForwardSql(bumpParam: string): string {
  return `(sessions.updated_at IS NULL OR sessions.updated_at < ${bumpParam})`;
}

const TERMINAL_SESSION_SQL = `sessions.status IN ${TERMINAL_STATUSES}`;

const STRANDED_SUBAGENT_DISCOVERY_SQL = `SELECT
    agents.id AS id,
    agents.session_id AS sessionId
  FROM agents
  JOIN sessions ON sessions.id = agents.session_id
 WHERE ${NON_TERMINAL_SUBAGENT_SQL}
   AND ${TERMINAL_SESSION_SQL}
   AND ${sessionBumpIsForwardSql("$1")}`;

/**
 * The repair. `RETURNING` reports the rows that were actually written, which is
 * what the session bump is derived from.
 *
 * The WHOLE qualifying test is RE-ASSERTED here rather than trusted from the id
 * list, and that is load-bearing rather than defensive: discovery ran on
 * `prisma.read()`, OUTSIDE the write queue that serializes this transaction, so
 * between the two a live hook can have closed the subagent on its own or
 * `maybeReactivate` can have pulled the session back to `active`. Re-asserting
 * makes the write skip such a row instead of overwriting a fresher decision with
 * this pass's older one.
 *
 * The session guard is bound to `$1`, the chunk watermark this statement also
 * STORES — see {@link sessionBumpIsForwardSql} for why it is that stamp and not
 * the pass start, and what a pass-start binding does to a session whose
 * candidates span more than one chunk.
 *
 * lexical-timestamp-ok: the only comparison this statement makes on a timestamp
 * column is `sessions.updated_at < $1` against a `Date#toISOString` stamp, which
 * is the same raw-string ordering `listUpdatedSessionCursorRows` itself uses on
 * that column. The `ended_at` write performs no comparison at all — it is a
 * `COALESCE`, and the fold inside {@link AGENT_ENDED_AT_VALUE_SQL} canonicalizes
 * its own operands (session-timestamp-form.ts) before any `MAX` sees them.
 *
 * Positional parameters: `$1` chunk watermark, `$2…` agent ids.
 */
function buildStrandedSubagentUpdateSql(idCount: number): string {
  const placeholders = Array.from(
    { length: idCount },
    (_, index) => `$${index + 2}`
  ).join(", ");
  return `UPDATE agents
       SET status = '${DESKTOP_AGENT_STATUS.COMPLETED}',
           ended_at = COALESCE(ended_at, ${AGENT_ENDED_AT_VALUE_SQL}),
           updated_at = $1
     WHERE agents.id IN (${placeholders})
       AND ${NON_TERMINAL_SUBAGENT_SQL}
       AND EXISTS (
             SELECT 1 FROM sessions
              WHERE sessions.id = agents.session_id
                AND ${TERMINAL_SESSION_SQL}
                AND ${sessionBumpIsForwardSql("$1")}
           )
 RETURNING id, session_id AS sessionId`;
}
