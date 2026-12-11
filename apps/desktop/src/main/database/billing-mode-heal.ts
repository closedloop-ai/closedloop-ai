import type { BillingMode } from "../../shared/billing-mode.js";
import { detectBillingMode } from "../cost/billing-mode-detector.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { chunkWatermark } from "./session-sync-watermark.js";

const UNRESOLVED_BILLING_MODE_SQL =
  "(billing_mode IS NULL OR billing_mode = 'unknown')";

function beforePassStartSql(passStartParam: string): string {
  return `(updated_at IS NULL OR updated_at < ${passStartParam})`;
}

const BILLING_MODE_HEAL_CHUNK = 25;

const MAX_CONSECUTIVE_FAILED_CHUNKS = 3;

export async function healUnknownBillingModes(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = BILLING_MODE_HEAL_CHUNK
): Promise<void> {
  const passStart = new Date().toISOString();
  const harnesses = await prisma.client.$queryRawUnsafe<{ harness: string }[]>(
    `SELECT DISTINCT harness FROM sessions
     WHERE ${UNRESOLVED_BILLING_MODE_SQL}
       AND harness IS NOT NULL
       AND ${beforePassStartSql("$1")}`,
    passStart
  );
  if (harnesses.length === 0) {
    return;
  }
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  let healed = 0;
  for (const { harness } of harnesses) {
    const mode = detectBillingMode(harness);
    if (mode === "unknown") {
      continue;
    }
    healed += await healHarness(prisma, log, {
      chunkSize: safeChunkSize,
      harness,
      mode,
      passStart,
    });
  }
  if (healed > 0) {
    log(
      `billing-mode heal complete (ISS-4869): re-stamped ${healed} session(s)`
    );
  }
}

export function billingModeHealChunkSelectSql(hasKeysetBound: boolean): string {
  const keysetSql = hasKeysetBound ? "\n       AND id > $2" : "";
  const passStartParam = hasKeysetBound ? "$3" : "$2";
  const limitParam = hasKeysetBound ? "$4" : "$3";
  return `SELECT id FROM sessions INDEXED BY sqlite_autoindex_sessions_1
     WHERE ${UNRESOLVED_BILLING_MODE_SQL}
       AND harness = $1${keysetSql}
       AND ${beforePassStartSql(passStartParam)}
     ORDER BY id ASC
     LIMIT ${limitParam}`;
}

function selectHealChunkIds(
  prisma: DesktopPrisma,
  input: { chunkSize: number; harness: string; passStart: string },
  bound: string | null
): Promise<{ id: string }[]> {
  const sql = billingModeHealChunkSelectSql(bound !== null);
  if (bound === null) {
    return prisma.client.$queryRawUnsafe<{ id: string }[]>(
      sql,
      input.harness,
      input.passStart,
      input.chunkSize
    );
  }
  return prisma.client.$queryRawUnsafe<{ id: string }[]>(
    sql,
    input.harness,
    bound,
    input.passStart,
    input.chunkSize
  );
}

function writeHealChunk(
  prisma: DesktopPrisma,
  input: {
    chunkNow: string;
    ids: string[];
    mode: Exclude<BillingMode, "unknown">;
    passStart: string;
  }
): Promise<{ id: string }[]> {
  const idPlaceholders = input.ids.map((_, i) => `$${i + 3}`).join(", ");
  const passStartParam = `$${input.ids.length + 3}`;
  return prisma.write((client) =>
    client.$queryRawUnsafe<{ id: string }[]>(
      `UPDATE sessions SET billing_mode = $1, updated_at = $2
       WHERE id IN (${idPlaceholders})
         AND ${UNRESOLVED_BILLING_MODE_SQL}
         AND ${beforePassStartSql(passStartParam)}
       RETURNING id`,
      input.mode,
      input.chunkNow,
      ...input.ids,
      input.passStart
    )
  );
}

function healFailureMessage(harness: string, error: unknown): string {
  return `billing-mode heal failed for ${harness}: ${error instanceof Error ? error.message : String(error)}`;
}

async function healHarness(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  input: {
    chunkSize: number;
    harness: string;
    mode: Exclude<BillingMode, "unknown">;
    passStart: string;
  }
): Promise<number> {
  let done = 0;
  let consecutiveFailures = 0;
  let lastBound: string | null = null;
  for (let chunkIndex = 0; ; chunkIndex++) {
    let candidates: { id: string }[];
    try {
      candidates = await selectHealChunkIds(prisma, input, lastBound);
    } catch (error) {
      log(healFailureMessage(input.harness, error));
      return done;
    }
    if (candidates.length === 0) {
      return done;
    }
    const ids = candidates.map((row) => row.id);
    const nextBound = ids.reduce((max, id) => (id > max ? id : max), ids[0]);
    const chunkNow = chunkWatermark(input.passStart, chunkIndex);
    try {
      const healedIds = await writeHealChunk(prisma, {
        chunkNow,
        ids,
        mode: input.mode,
        passStart: input.passStart,
      });
      done += healedIds.length;
      consecutiveFailures = 0;
    } catch (error) {
      log(healFailureMessage(input.harness, error));
      consecutiveFailures += 1;
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILED_CHUNKS) {
        return done;
      }
    }
    lastBound = nextBound;
  }
}
