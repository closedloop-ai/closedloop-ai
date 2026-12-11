/**
 * @file activity-tiling-repair-store.ts
 * @description ISS-7265 AC3 — the durable ledger that turns the ISS-4578
 * activity-tiling STRIP from a discard into a deferral.
 *
 * ── The judgment this file implements ─────────────────────────────────────────
 * AC3 asked which of strip-and-flag, chunk-further or refuse-and-retry is right
 * rather than inheriting the answer. Chunk-further is already the behaviour
 * whenever the server advertises `agentSessionSyncActivityChunking` — the tiling
 * is paginated across chunks and nothing is dropped — so it is not available on
 * the branch in question, which is reached only once chunking has been TRIED and
 * produced nothing: with the capability absent, because a multi-part tiling would
 * corrupt the receiver; with it present (ISS-9865), because a tiling holding a
 * row no part can carry has no valid split. Refuse-and-retry is worse
 * than the defect: dead-lettering the whole session withholds its events,
 * agents, metadata and token events too, trading a partial degradation for total
 * non-delivery. So the strip stays — but it stops being permanent. A confirmed
 * stripped delivery records a DEBT here, and the debt is settled by
 * re-delivering the tiling once the capability that forced the strip arrives.
 *
 * ── Why a marker table ────────────────────────────────────────────────────────
 * Same reason as `component-usage-resync-heal.ts` (ISS-6998): the repair is a
 * `sessions.updated_at` bump, which is how the sync lane is asked to re-upload a
 * row, and the predicate that selects a stripped session is not convergent — a
 * bump does not change the fact that the session was once stripped. Without a
 * persisted "already asked" fact the pass would re-bump the same population
 * forever, the sync-cursor churn `billing-mode-heal.ts` documents and refuses.
 *
 * A row means "this device owes the cloud this session's tiling". It is never an
 * acknowledgement, and its ABSENCE is not evidence a tiling arrived — only that
 * none is recorded owed.
 *
 * ── Why it is session-scoped, not `sourceKey`-scoped ──────────────────────────
 * `main/sync/AGENTS.md` invariant 2 scopes queues, cursors and outbox rows by
 * `sourceKey` so one account can never inherit another's DELIVERY state. This is
 * not delivery state: it is a fact about the LOCAL row (this device's copy was
 * not fully replicated), and its only effect is a local `sessions.updated_at`
 * bump — exactly what any local edit does. Which account may then upload the row
 * is still decided downstream by the ownership/parking sweep, which is where
 * that question belongs. `component_usage_resync_seen` (ISS-6998) is the same
 * shape for the same reason.
 */
import type { DesktopPrisma } from "./prisma-client.js";
import { chunkWatermark } from "./session-sync-watermark.js";

const ACTIVITY_TILING_REPAIR_CHUNK = 25;

const MAX_CONSECUTIVE_FAILED_CHUNKS = 3;

export type ActivityTilingRepairResult = {
  requeued: number;
};

export async function recordActivityTilingDebt(
  prisma: DesktopPrisma,
  sessionIds: readonly string[],
  recordedAt: string
): Promise<void> {
  if (sessionIds.length === 0) {
    return;
  }
  const values = sessionIds
    .map((_, index) => `($${index * 2 + 1}, $${index * 2 + 2})`)
    .join(", ");
  const params: string[] = [];
  for (const sessionId of sessionIds) {
    params.push(sessionId, recordedAt);
  }
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO activity_tiling_repair_owed (session_id, recorded_at)
       VALUES ${values}
       ON CONFLICT (session_id) DO NOTHING`,
      ...params
    )
  );
}

export async function settleActivityTilingDebt(
  prisma: DesktopPrisma,
  sessionIds: readonly string[]
): Promise<void> {
  if (sessionIds.length === 0 || !(await hasRecordedDebt(prisma))) {
    return;
  }
  const placeholders = sessionIds.map((_, index) => `$${index + 1}`).join(", ");
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `DELETE FROM activity_tiling_repair_owed WHERE session_id IN (${placeholders})`,
      ...sessionIds
    )
  );
}

function hasRecordedDebt(prisma: DesktopPrisma): Promise<boolean> {
  return prisma
    .read((reader) =>
      reader.$queryRawUnsafe<{ one: number }[]>(
        "SELECT 1 AS one FROM activity_tiling_repair_owed LIMIT 1"
      )
    )
    .then((rows) => rows.length > 0);
}

/**
 * Ask the sync lane to re-deliver every owed tiling that has not been asked for
 * yet, by bumping `sessions.updated_at` — the one lever that puts a quiet
 * session back in the incremental cursor's path.
 *
 * The CALLER owns the precondition: this must run only when the server has
 * advertised `agentSessionSyncActivityChunking`, because that is the constraint
 * whose absence forced the strip. Under that capability the payload builder
 * paginates the tiling across chunks, so the re-delivery this pass provokes
 * carries the rows for every session the missing capability was what stopped.
 *
 * ISS-9865: that capability is no longer the ONLY thing that can force a strip —
 * a tiling holding a row no part can carry strips under the capability too. Such a
 * session is re-queued once and strips again, and then stays quiet: the debt row
 * keeps the `requeued_at` this pass stamped (see {@link recordActivityTilingDebt}),
 * so the discovery predicate never matches it again until a delivery carries the
 * tiling intact and {@link settleActivityTilingDebt} clears the row. One wasted
 * re-delivery per such session, not a loop.
 *
 * Never throws into the caller: a repair that cannot run leaves the debt
 * recorded and unasked, which a later pass retries, rather than failing a sync
 * tick over a maintenance write.
 */
export async function requeueOwedActivityTilings(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = ACTIVITY_TILING_REPAIR_CHUNK
): Promise<ActivityTilingRepairResult> {
  const passStart = new Date().toISOString();
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  const result: ActivityTilingRepairResult = { requeued: 0 };
  let consecutiveFailures = 0;
  let chunkIndex = 0;
  while (consecutiveFailures < MAX_CONSECUTIVE_FAILED_CHUNKS) {
    const owedIds = await selectUnaskedDebtChunk(prisma, {
      chunkSize: safeChunkSize,
      passStart,
    }).catch((error) => {
      log(failureMessage("discovery", error));
      return null;
    });
    if (owedIds === null) {
      consecutiveFailures += 1;
      continue;
    }
    if (owedIds.length === 0) {
      break;
    }
    const written = await requeueChunk(prisma, {
      sessionIds: owedIds,

      chunkNow: chunkWatermark(passStart, chunkIndex),
      passStart,
    }).catch((error) => {
      log(failureMessage("re-queue", error));
      return null;
    });
    if (written === null) {
      consecutiveFailures += 1;
      continue;
    }
    consecutiveFailures = 0;
    chunkIndex += 1;
    result.requeued += written;
  }
  if (result.requeued > 0) {
    log(
      `activity-tiling repair (ISS-7265): re-queued ${result.requeued} session(s) whose tiling shipped stripped`
    );
  }
  return result;
}

function selectUnaskedDebtChunk(
  prisma: DesktopPrisma,
  input: { chunkSize: number; passStart: string }
): Promise<string[]> {
  return prisma
    .read((reader) =>
      reader.$queryRawUnsafe<{ id: string }[]>(
        `SELECT d.session_id AS id
           FROM activity_tiling_repair_owed d
           JOIN sessions s ON s.id = d.session_id
          WHERE d.requeued_at IS NULL
            AND (s.updated_at IS NULL OR s.updated_at < $1)
          ORDER BY d.session_id ASC
          LIMIT $2`,
        input.passStart,
        input.chunkSize
      )
    )
    .then((rows) => rows.map((row) => row.id));
}

async function requeueChunk(
  prisma: DesktopPrisma,
  input: { sessionIds: string[]; chunkNow: string; passStart: string }
): Promise<number> {
  const { sessionIds, chunkNow, passStart } = input;
  return await prisma.write((client) =>
    client.$transaction(async (tx) => {
      const idPlaceholders = sessionIds
        .map((_, index) => `$${index + 2}`)
        .join(", ");
      const passStartParam = `$${sessionIds.length + 2}`;
      const bumped = await tx.$queryRawUnsafe<{ id: string }[]>(
        `UPDATE sessions SET updated_at = $1
          WHERE id IN (${idPlaceholders})
            AND (updated_at IS NULL OR updated_at < ${passStartParam})
        RETURNING id`,
        chunkNow,
        ...sessionIds,
        passStart
      );
      await tx.$executeRawUnsafe(
        `UPDATE activity_tiling_repair_owed SET requeued_at = $1
          WHERE session_id IN (${idPlaceholders})
            AND requeued_at IS NULL`,
        chunkNow,
        ...sessionIds
      );
      return bumped.length;
    })
  );
}

function failureMessage(phase: string, error: unknown): string {
  return `activity-tiling repair ${phase} failed (ISS-7265): ${error instanceof Error ? error.message : String(error)}`;
}
