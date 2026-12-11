import type { DesktopPrisma } from "./prisma-client.js";
import { chunkWatermark } from "./session-sync-watermark.js";
import { publishableStoredCostUsd } from "./stored-cost-usd.js";

const AUTHORITATIVE_COST_RESYNC_CHUNK = 25;

const MAX_CONSECUTIVE_FAILED_CHUNKS = 3;

type CandidateRow = { id: string; cost_usd: unknown };

export type AuthoritativeCostResyncResult = {
  requeued: number;
  unusableCosts: number;
};

export async function requeueBackfilledAuthoritativeCosts(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = AUTHORITATIVE_COST_RESYNC_CHUNK
): Promise<AuthoritativeCostResyncResult> {
  const passStart = new Date().toISOString();
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  const result: AuthoritativeCostResyncResult = {
    requeued: 0,
    unusableCosts: 0,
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
    const usable = partitionUsableCosts(candidates, log);
    result.unusableCosts += candidates.length - usable.length;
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
      `authoritative-cost re-sync complete (ISS-7229): re-queued ${result.requeued} session(s) whose 0074-backfilled cost had never been offered to the cloud`
    );
  }
  return result;
}

export function authoritativeCostResyncChunkSelectSql(
  hasKeysetBound: boolean
): string {
  const keysetSql = hasKeysetBound ? "s.id > $1\n       AND " : "";
  const passStartParam = hasKeysetBound ? "$2" : "$1";
  const limitParam = hasKeysetBound ? "$3" : "$2";
  return `SELECT s.id AS id, s.authoritative_cost_usd AS cost_usd
     FROM sessions s
     WHERE ${keysetSql}s.authoritative_cost_usd IS NOT NULL
       AND (s.updated_at IS NULL OR s.updated_at < ${passStartParam})
       AND NOT EXISTS (
         SELECT 1 FROM authoritative_cost_resync_seen m WHERE m.session_id = s.id
       )
     ORDER BY s.id ASC
     LIMIT ${limitParam}`;
}

function selectCandidateChunk(
  prisma: DesktopPrisma,
  input: { bound: string | null; chunkSize: number; passStart: string }
): Promise<CandidateRow[]> {
  const sql = authoritativeCostResyncChunkSelectSql(input.bound !== null);
  const params: (string | number)[] =
    input.bound === null
      ? [input.passStart, input.chunkSize]
      : [input.bound, input.passStart, input.chunkSize];
  return prisma.read((reader) =>
    reader.$queryRawUnsafe<CandidateRow[]>(sql, ...params)
  );
}

function partitionUsableCosts(
  candidates: CandidateRow[],
  log: (message: string) => void
): { id: string; costUsd: number }[] {
  const usable: { id: string; costUsd: number }[] = [];
  for (const candidate of candidates) {
    const costUsd = publishableStoredCostUsd(candidate.cost_usd);
    if (costUsd === null) {
      log(
        `authoritative-cost re-sync (ISS-7229): session ${candidate.id} reported an unusable cost (${String(candidate.cost_usd)}); left unqueued for a later pass`
      );
      continue;
    }
    usable.push({ id: candidate.id, costUsd });
  }
  return usable;
}

async function writeChunk(
  prisma: DesktopPrisma,
  input: {
    candidates: { id: string; costUsd: number }[];
    chunkNow: string;
    passStart: string;
  }
): Promise<number> {
  const costById = new Map(
    input.candidates.map((candidate) => [candidate.id, candidate.costUsd])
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
      const marked: { id: string; costUsd: number }[] = [];
      for (const row of bumped) {
        const costUsd = costById.get(row.id);
        if (costUsd !== undefined) {
          marked.push({ id: row.id, costUsd });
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
        params.push(row.id, row.costUsd, input.chunkNow);
      }
      await tx.$executeRawUnsafe(
        `INSERT INTO authoritative_cost_resync_seen (session_id, cost_usd, requeued_at)
         VALUES ${values}
         ON CONFLICT (session_id) DO NOTHING`,
        ...params
      );
      return bumped.length;
    })
  );
}

function failureMessage(phase: string, error: unknown): string {
  return `authoritative-cost re-sync ${phase} failed (ISS-7229): ${error instanceof Error ? error.message : String(error)}`;
}
