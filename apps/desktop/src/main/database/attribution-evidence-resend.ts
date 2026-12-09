import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import { DATA_REVISION_ATTRIBUTION } from "../collectors/engine/data-revision.js";
import { errorMessage } from "../diagnostics/component-sync-diagnostics.js";
import type { AttributionEvidenceResendResult } from "./attribution-evidence-resend-contract.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { enqueueSessionLaneResyncInTx } from "./session-created-at-sync-obligation.js";
import { CANONICAL_UTC_TIMESTAMP_GLOB_SQL } from "./session-timestamp-form.js";

const ATTRIBUTION_EVIDENCE_RESEND_CHUNK = 25;

const MAX_CONSECUTIVE_FAILED_READS = 3;

export async function resendAttributionEvidenceWindow(
  prisma: DesktopPrisma,
  input: {
    windowEnd: string;
    runId: string;
    log: (message: string) => void;
    now?: () => Date;
    chunkSize?: number;
  }
): Promise<AttributionEvidenceResendResult> {
  const now = input.now ?? (() => new Date());
  const chunkSize = Math.max(
    1,
    Math.floor(input.chunkSize ?? ATTRIBUTION_EVIDENCE_RESEND_CHUNK)
  );
  if (now().toISOString() <= input.windowEnd) {
    throw new Error(
      `attribution evidence resend (ISS-13483): window end ${input.windowEnd} has not passed`
    );
  }
  let requeued = 0;
  const sourceKeys = new Set<string>();
  let failedChunks = 0;
  let bound: string | null = null;
  let consecutiveReadFailures = 0;
  while (consecutiveReadFailures < MAX_CONSECUTIVE_FAILED_READS) {
    const candidates: Candidate[] | null = await selectChunk(prisma, {
      windowEnd: input.windowEnd,
      bound,
      chunkSize,
    }).catch((error) => {
      input.log(failureMessage("discovery", error));
      return null;
    });
    if (candidates === null) {
      consecutiveReadFailures += 1;
      failedChunks += 1;
      continue;
    }
    consecutiveReadFailures = 0;
    if (candidates.length === 0) {
      break;
    }
    bound = candidates.at(-1)?.id ?? bound;
    const written = await prisma
      .write((writer) =>
        writer.$transaction(async (tx) => {
          const queued = await enqueueSessionLaneResyncInTx(tx, {
            sessionIds: candidates.map((candidate) => candidate.id),
            now: now().toISOString(),
          });
          if (queued.sourceKey !== null) {
            await tx.$executeRawUnsafe(
              upsertDeliveryRowsSql(candidates.length),
              ...candidates.flatMap((candidate) => [
                candidate.id,
                candidate.digest,
                input.runId,
              ])
            );
          }
          return queued;
        })
      )
      .catch((error) => {
        input.log(failureMessage("re-queue", error));
        return null;
      });
    if (written === null) {
      failedChunks += 1;
      continue;
    }
    requeued += written.enqueued;
    if (written.sourceKey !== null) {
      sourceKeys.add(written.sourceKey);
    }
  }
  if (requeued > 0) {
    input.log(
      `attribution evidence resend (ISS-13483): re-queued ${requeued} attribution-revision session(s) last changed by ${input.windowEnd}`
    );
  }
  if (failedChunks > 0) {
    throw new Error(
      `attribution evidence resend (ISS-13483): ${failedChunks} chunk(s) failed; ${requeued} session(s) re-queued`
    );
  }
  return { requeued, sourceKeys: [...sourceKeys] };
}

export async function countPendingAttributionEvidenceResend(
  prisma: DesktopPrisma,
  input: { windowEnd: string; sourceKeys: readonly string[] }
): Promise<{ pending: number }> {
  if (input.sourceKeys.length === 0) {
    return { pending: 0 };
  }
  const keyParams = input.sourceKeys
    .map((_, index) => `$${index + 4}`)
    .join(", ");
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<{ pending: number | bigint }[]>(
      `SELECT COUNT(*) AS pending
       FROM agent_session_sync_outbox o
       JOIN sessions s ON s.id = o.external_session_id
       WHERE o.status = $1
         AND o.source_key IN (${keyParams})
         AND s.data_revision = $2
         AND s.updated_at <= $3
         AND EXISTS (
           SELECT 1 FROM session_operation_claims c WHERE c.session_id = s.id
         )`,
      OutboxStatus.Pending,
      DATA_REVISION_ATTRIBUTION,
      input.windowEnd,
      ...input.sourceKeys
    )
  );
  return { pending: Number(rows[0]?.pending ?? 0) };
}

async function selectChunk(
  prisma: DesktopPrisma,
  input: { windowEnd: string; bound: string | null; chunkSize: number }
): Promise<Candidate[]> {
  const keyset = input.bound === null ? "" : "s.id > $4 AND ";
  const params: (string | number)[] = [
    DATA_REVISION_ATTRIBUTION,
    input.windowEnd,
    input.chunkSize,
  ];
  if (input.bound !== null) {
    params.push(input.bound);
  }
  return await prisma.read((reader) =>
    reader.$queryRawUnsafe<Candidate[]>(
      `SELECT s.id AS id, c.digest AS digest
       FROM sessions s
       JOIN session_operation_claims c ON c.session_id = s.id
       LEFT JOIN attribution_evidence_resend_delivery d ON d.session_id = s.id
       WHERE ${keyset}s.data_revision = $1
         AND s.updated_at <= $2
         AND (
           d.confirmed_at IS NULL
           OR d.digest IS NOT c.digest
           OR d.acked_seen_at IS NULL
           OR NOT (
             s.updated_at GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
             AND d.acked_seen_at GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
             AND s.updated_at <= d.acked_seen_at
           )
         )
       ORDER BY s.id ASC
       LIMIT $3`,
      ...params
    )
  );
}

function failureMessage(phase: string, error: unknown): string {
  return `attribution evidence resend ${phase} failed (ISS-13483): ${errorMessage(error)}`;
}

export async function recordAttributionEvidenceResendDelivery(
  prisma: DesktopPrisma,
  input: { runId: string; confirmBefore: string; now?: () => Date }
): Promise<void> {
  const now = input.now ?? (() => new Date());
  await prisma.write((writer) =>
    writer.$transaction(async (tx) => {
      const at = now().toISOString();
      await tx.$executeRawUnsafe(
        `UPDATE attribution_evidence_resend_delivery
            SET confirmed_at = $2
          WHERE run_id = $1
            AND confirmed_at IS NULL
            AND acked_seen_at IS NOT NULL
            AND acked_seen_at <= $3`,
        input.runId,
        at,
        input.confirmBefore
      );
      await tx.$executeRawUnsafe(
        `UPDATE attribution_evidence_resend_delivery
            SET acked_seen_at = $2
          WHERE run_id = $1
            AND acked_seen_at IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM agent_session_sync_outbox o
               WHERE o.external_session_id = attribution_evidence_resend_delivery.session_id
            )`,
        input.runId,
        at
      );
    })
  );
}

type Candidate = { id: string; digest: string };

function upsertDeliveryRowsSql(rowCount: number): string {
  const values = Array.from(
    { length: rowCount },
    (_, index) =>
      `($${index * 3 + 1}, $${index * 3 + 2}, $${index * 3 + 3}, NULL, NULL)`
  ).join(", ");
  return `INSERT INTO attribution_evidence_resend_delivery
            (session_id, digest, run_id, acked_seen_at, confirmed_at)
          VALUES ${values}
          ON CONFLICT(session_id) DO UPDATE SET
            digest = excluded.digest,
            run_id = excluded.run_id,
            acked_seen_at = NULL,
            confirmed_at = NULL`;
}
