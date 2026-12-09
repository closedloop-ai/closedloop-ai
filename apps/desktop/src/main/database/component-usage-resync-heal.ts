import { MAX_SYNCED_COMPONENT_USAGE } from "@repo/api/src/types/agent-session";
import type { DesktopPrisma } from "./prisma-client.js";
import { chunkWatermark } from "./session-sync-watermark.js";

const COMPONENT_USAGE_RESYNC_CHUNK = 25;

const MAX_CONSECUTIVE_FAILED_CHUNKS = 3;

type CandidateRow = { id: string; usage_rows: unknown };

export type ComponentUsageResyncResult = {
  requeued: number;
  unusableCounts: number;
};

export async function requeueTruncatedComponentUsage(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = COMPONENT_USAGE_RESYNC_CHUNK
): Promise<ComponentUsageResyncResult> {
  const passStart = new Date().toISOString();
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  const result: ComponentUsageResyncResult = {
    requeued: 0,
    unusableCounts: 0,
  };
  let bound: string | null = null;
  let consecutiveFailures = 0;
  let chunkIndex = 0;
  while (consecutiveFailures < MAX_CONSECUTIVE_FAILED_CHUNKS) {
    const candidates: CandidateRow[] | null = await selectCandidateChunk(
      prisma,
      { bound, chunkSize: safeChunkSize, passStart }
    ).catch((error) => {
      log(failureMessage("discovery", error));
      return null;
    });
    if (candidates === null) {
      consecutiveFailures += 1;
      continue;
    }
    if (candidates.length === 0) {
      break;
    }
    bound = candidates.at(-1)?.id ?? bound;
    const usable = partitionUsableCounts(candidates, log);
    result.unusableCounts += candidates.length - usable.length;
    if (usable.length === 0) {
      continue;
    }
    const written = await writeChunk(prisma, {
      candidates: usable,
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
      `component-usage re-sync complete (ISS-6998): re-queued ${result.requeued} session(s) whose usage exceeded ${MAX_SYNCED_COMPONENT_USAGE} rows`
    );
  }
  return result;
}

export function componentUsageResyncChunkSelectSql(
  hasKeysetBound: boolean
): string {
  const keysetSql = hasKeysetBound ? "\n     WHERE u.session_id > $1" : "";
  const capParam = hasKeysetBound ? "$2" : "$1";
  const passStartParam = hasKeysetBound ? "$3" : "$2";
  const limitParam = hasKeysetBound ? "$4" : "$3";
  return `SELECT u.session_id AS id, COUNT(*) AS usage_rows
     FROM agent_component_session_usage u${keysetSql}
     GROUP BY u.session_id
     HAVING COUNT(*) > ${capParam}
        AND EXISTS (
          SELECT 1 FROM sessions s
           WHERE s.id = u.session_id
             AND (s.updated_at IS NULL OR s.updated_at < ${passStartParam})
        )
        AND NOT EXISTS (
          SELECT 1 FROM component_usage_resync_seen m WHERE m.session_id = u.session_id
        )
     ORDER BY u.session_id ASC
     LIMIT ${limitParam}`;
}

function selectCandidateChunk(
  prisma: DesktopPrisma,
  input: { bound: string | null; chunkSize: number; passStart: string }
): Promise<CandidateRow[]> {
  const sql = componentUsageResyncChunkSelectSql(input.bound !== null);
  const params: (string | number)[] =
    input.bound === null
      ? [MAX_SYNCED_COMPONENT_USAGE, input.passStart, input.chunkSize]
      : [
          input.bound,
          MAX_SYNCED_COMPONENT_USAGE,
          input.passStart,
          input.chunkSize,
        ];
  return prisma.read((reader) =>
    reader.$queryRawUnsafe<CandidateRow[]>(sql, ...params)
  );
}

function partitionUsableCounts(
  candidates: CandidateRow[],
  log: (message: string) => void
): { id: string; usageRows: number }[] {
  const usable: { id: string; usageRows: number }[] = [];
  for (const candidate of candidates) {
    const usageRows = coerceCount(candidate.usage_rows);
    if (usageRows === null || usageRows <= MAX_SYNCED_COMPONENT_USAGE) {
      log(
        `component-usage re-sync (ISS-6998): session ${candidate.id} reported an unusable usage-row count (${String(candidate.usage_rows)}); left unqueued for a later pass`
      );
      continue;
    }
    usable.push({ id: candidate.id, usageRows });
  }
  return usable;
}

function coerceCount(value: unknown): number | null {
  if (typeof value === "bigint") {
    return value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value)
      : null;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

async function writeChunk(
  prisma: DesktopPrisma,
  input: {
    candidates: { id: string; usageRows: number }[];
    chunkNow: string;
    passStart: string;
  }
): Promise<number> {
  const usageById = new Map(
    input.candidates.map((candidate) => [candidate.id, candidate.usageRows])
  );
  const ids = input.candidates.map((candidate) => candidate.id);
  return await prisma.write((client) =>
    client.$transaction(async (tx) => {
      const idPlaceholders = ids.map((_, index) => `$${index + 2}`).join(", ");
      const passStartParam = `$${ids.length + 2}`;
      const bumped = await tx.$queryRawUnsafe<{ id: string }[]>(
        `UPDATE sessions SET updated_at = $1
         WHERE id IN (${idPlaceholders})
           AND (updated_at IS NULL OR updated_at < ${passStartParam})
         RETURNING id`,
        input.chunkNow,
        ...ids,
        input.passStart
      );
      const marked: { id: string; usageRows: number }[] = [];
      for (const row of bumped) {
        const usageRows = usageById.get(row.id);
        if (usageRows !== undefined) {
          marked.push({ id: row.id, usageRows });
        }
      }
      if (marked.length === 0) {
        return bumped.length;
      }
      const values = marked
        .map(
          (_, index) =>
            `($${index * 3 + 1}, $${index * 3 + 2}, $${index * 3 + 3})`
        )
        .join(", ");
      const params: (string | number)[] = [];
      for (const row of marked) {
        params.push(row.id, row.usageRows, input.chunkNow);
      }
      await tx.$executeRawUnsafe(
        `INSERT INTO component_usage_resync_seen (session_id, usage_rows, requeued_at)
         VALUES ${values}
         ON CONFLICT (session_id) DO NOTHING`,
        ...params
      );
      return bumped.length;
    })
  );
}

function failureMessage(phase: string, error: unknown): string {
  return `component-usage re-sync ${phase} failed (ISS-6998): ${error instanceof Error ? error.message : String(error)}`;
}
