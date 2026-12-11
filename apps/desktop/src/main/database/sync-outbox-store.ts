import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { MIN_REAL_DATA_REVISION } from "../../shared/data-revision-contract.js";
import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import { MAX_ACK_OMITTED_DEAD_LETTERS } from "../agent-sync/agent-session-sync-backoff-policy.js";
import type {
  AgentSessionOutboxEntry,
  SessionOutboxEngineState,
} from "../agent-sync/agent-session-sync-source.js";
import { VALIDATION_FAILED_REASON } from "../agent-sync/agent-session-sync-validation-failure.js";
import type { OutboxClearResult } from "../agent-sync/outbox-clear-result.js";
import {
  outboxRePendFields,
  outboxWithheldFields,
  sessionOutboxDeadLetterFields,
  sessionOutboxRetryFields,
} from "../sync/durable-outbox.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { WriteQueueClass } from "./write-queue.js";

export async function sqliteEnqueueOutboxEntries(
  prisma: DesktopPrisma,
  sourceKey: string,
  entries: AgentSessionOutboxEntry[]
): Promise<void> {
  if (entries.length === 0) {
    return;
  }
  const now = new Date().toISOString();
  for (const chunkEntries of chunkOutboxEntries(
    entries,
    OUTBOX_ENQUEUE_CHUNK_SIZE
  )) {
    await prisma.write(
      (client) =>
        client.$executeRawUnsafe(
          buildOutboxUpsertSql(chunkEntries.length),
          ...buildOutboxUpsertParams(sourceKey, now, chunkEntries)
        ),
      undefined,
      { class: WriteQueueClass.Bulk }
    );
  }
}

export async function sqliteClearOutboxEntries(
  prisma: DesktopPrisma,
  sourceKey: string,
  ids: string[]
): Promise<OutboxClearResult> {
  if (ids.length === 0) {
    return { deletedRowCount: 0 };
  }
  const deleted = await prisma.write(
    (client) =>
      client.agentSessionSyncOutbox.deleteMany({
        where: { sourceKey, externalSessionId: { in: ids } },
      }),
    undefined,
    { class: WriteQueueClass.Bulk }
  );
  return { deletedRowCount: deleted.count };
}

export async function sqliteRecordOutboxRetry(
  prisma: DesktopPrisma,
  sourceKey: string,
  id: string,
  attemptCount: number,
  nextAttemptAt: string,
  reason: string,
  laneStalledSince: string | null,
  permanentAttemptCount?: number | null
): Promise<void> {
  const now = new Date().toISOString();
  await prisma.write((client) =>
    client.agentSessionSyncOutbox.upsert({
      where: {
        sourceKey_externalSessionId: {
          sourceKey,
          externalSessionId: id,
        },
      },
      create: {
        sourceKey,
        externalSessionId: id,
        status: OutboxStatus.Pending,
        syncClass: "backfill",
        attemptCount,
        permanentAttemptCount: permanentAttemptCount ?? 0,
        deadLetterRecoveryCount: 0,
        nextAttemptAt,
        lastError: reason,
        laneStalledSince,
        pendingSince: now,
        createdAt: now,
        updatedAt: now,
      },
      update: {
        ...sessionOutboxRetryFields({
          attemptCount,
          permanentAttemptCount,
          nextAttemptAt,
          reason,
          nowIso: now,
          laneStalledSince,
        }),
      },
      select: OUTBOX_ROW_SELECT,
    })
  );
}

export async function sqliteMarkOutboxDeadLettered(
  prisma: DesktopPrisma,
  sourceKey: string,
  id: string,
  reason: string,
  attemptCount = 0,
  permanentAttemptCount: number | null = null,
  deadLetterRecoveryCount: number | null = null
): Promise<void> {
  const now = new Date().toISOString();
  const chargesAckOmittedCycle = reason === SyncReason.AckOmitted;
  await prisma.write((client) =>
    client.agentSessionSyncOutbox.upsert({
      where: {
        sourceKey_externalSessionId: {
          sourceKey,
          externalSessionId: id,
        },
      },
      create: {
        sourceKey,
        externalSessionId: id,
        status: OutboxStatus.DeadLettered,
        syncClass: "backfill",
        attemptCount,
        permanentAttemptCount: permanentAttemptCount ?? 0,
        deadLetterRecoveryCount: deadLetterRecoveryCount ?? 0,
        ackOmittedCycleCount: chargesAckOmittedCycle ? 1 : 0,
        nextAttemptAt: null,
        lastError: reason,
        createdAt: now,
        updatedAt: now,
      },
      update: {
        ...sessionOutboxDeadLetterFields({
          reason,
          attemptCount,
          permanentAttemptCount,
          deadLetterRecoveryCount,
          nowIso: now,
        }),
        ...(chargesAckOmittedCycle
          ? { ackOmittedCycleCount: { increment: 1 } }
          : {}),
      },
      select: OUTBOX_ROW_SELECT,
    })
  );
}

export async function sqliteReEnqueueRecoveredDeadLetter(
  prisma: DesktopPrisma,
  sourceKey: string,
  id: string
): Promise<boolean> {
  const now = new Date().toISOString();
  const updated = await prisma.write((client) =>
    client.agentSessionSyncOutbox.updateMany({
      where: {
        sourceKey,
        externalSessionId: id,
        status: OutboxStatus.DeadLettered,
      },
      data: {
        ...outboxRePendFields(now),
        pendingSince: now,
        laneStalledSince: null,
        permanentAttemptCount: 0,
      },
    })
  );
  if (updated.count > 0) {
    return true;
  }
  const row = await prisma.client.agentSessionSyncOutbox.findUnique({
    where: {
      sourceKey_externalSessionId: { sourceKey, externalSessionId: id },
    },
    select: { status: true },
  });
  return row?.status !== OutboxStatus.DeadLettered;
}

export async function sqliteLoadPendingOutboxIds(
  prisma: DesktopPrisma,
  sourceKey: string
): Promise<string[]> {
  const rows = await prisma.client.agentSessionSyncOutbox.findMany({
    where: { sourceKey, status: OutboxStatus.Pending },
    select: { externalSessionId: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((row) => row.externalSessionId);
}

export async function sqliteLoadPendingSessionOutboxEngineState(
  prisma: DesktopPrisma,
  sourceKey: string
): Promise<SessionOutboxEngineState[]> {
  const rows = await prisma.client.agentSessionSyncOutbox.findMany({
    where: {
      sourceKey,
      OR: [
        {
          status: OutboxStatus.Pending,
          OR: [
            { attemptCount: { gt: 0 } },
            { permanentAttemptCount: { gt: 0 } },
            { deadLetterRecoveryCount: { gt: 0 } },
            { ackOmittedCycleCount: { gt: 0 } },
            { laneStalledSince: { not: null } },
          ],
        },
        {
          status: OutboxStatus.DeadLettered,
          OR: [
            { deadLetterRecoveryCount: { gt: 0 } },
            { ackOmittedCycleCount: { gt: 0 } },
          ],
        },
      ],
    },
    select: {
      externalSessionId: true,
      status: true,
      attemptCount: true,
      permanentAttemptCount: true,
      deadLetterRecoveryCount: true,
      ackOmittedCycleCount: true,
      nextAttemptAt: true,
      lastError: true,
      laneStalledSince: true,
    },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((row) =>
    row.status === OutboxStatus.DeadLettered
      ? {
          id: row.externalSessionId,
          status: OutboxStatus.DeadLettered,
          attemptCount: 0,
          permanentAttemptCount: 0,
          deadLetterRecoveryCount: row.deadLetterRecoveryCount,
          ackOmittedCycleCount: row.ackOmittedCycleCount,
          nextAttemptAt: null,
          lastError: null,
          laneStalledSince: null,
        }
      : {
          id: row.externalSessionId,
          attemptCount: row.attemptCount,
          permanentAttemptCount: row.permanentAttemptCount,
          deadLetterRecoveryCount: row.deadLetterRecoveryCount,
          ackOmittedCycleCount: row.ackOmittedCycleCount,
          nextAttemptAt: row.nextAttemptAt,
          lastError: row.lastError,
          laneStalledSince: row.laneStalledSince,
        }
  );
}

export async function sqliteRependDeadLetteredForFormulaRewalk(
  prisma: DesktopPrisma,
  sourceKey: string
): Promise<void> {
  const now = new Date().toISOString();
  await prisma.write((client) =>
    client.agentSessionSyncOutbox.updateMany({
      where: { sourceKey, status: OutboxStatus.DeadLettered },
      data: {
        ...outboxRePendFields(now),
        pendingSince: now,
        laneStalledSince: null,
        permanentAttemptCount: 0,
      },
    })
  );
}

const OUTBOX_ENQUEUE_CHUNK_SIZE = 200;

function chunkOutboxEntries(
  entries: AgentSessionOutboxEntry[],
  size: number
): AgentSessionOutboxEntry[][] {
  if (entries.length <= size) {
    return [entries];
  }
  const chunks: AgentSessionOutboxEntry[][] = [];
  for (let i = 0; i < entries.length; i += size) {
    chunks.push(entries.slice(i, i + size));
  }
  return chunks;
}

export function buildOutboxUpsertSql(rowCount: number): string {
  const sourceKeyParam = `$${rowCount * 4 + 1}`;
  const valuesClauses: string[] = [];
  for (let i = 0; i < rowCount; i += 1) {
    const base = i * 4;
    valuesClauses.push(
      `(${sourceKeyParam}, $${base + 1}, $${base + 2}, $${base + 3}, 0, $${base + 4}, $${base + 4}, $${base + 4})`
    );
  }
  return `INSERT INTO agent_session_sync_outbox
            (source_key, external_session_id, status, sync_class, attempt_count, pending_since, created_at, updated_at)
          VALUES ${valuesClauses.join(", ")}
          ON CONFLICT(source_key, external_session_id) DO UPDATE SET
            sync_class = excluded.sync_class,
            updated_at = excluded.updated_at`;
}

export function buildOutboxUpsertParams(
  sourceKey: string,
  now: string,
  entries: AgentSessionOutboxEntry[]
): string[] {
  const params: string[] = [];
  for (const entry of entries) {
    params.push(
      entry.externalSessionId,
      OutboxStatus.Pending,
      entry.syncClass,
      now
    );
  }
  params.push(sourceKey);
  return params;
}

const OUTBOX_ROW_SELECT = {
  sourceKey: true,
  externalSessionId: true,
} as const;

export async function sqliteMarkOutboxWithheld(
  prisma: DesktopPrisma,
  sourceKey: string,
  ids: string[]
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  const now = new Date().toISOString();
  await prisma.write(
    (client) =>
      client.agentSessionSyncOutbox.updateMany({
        where: {
          sourceKey,
          externalSessionId: { in: ids },
          status: OutboxStatus.Pending,
        },
        data: outboxWithheldFields(now),
      }),
    undefined,
    { class: WriteQueueClass.Bulk }
  );
}

export async function sqliteRePendWithheldOutbox(
  prisma: DesktopPrisma,
  sourceKey: string,
  ids: string[]
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  const now = new Date().toISOString();
  await prisma.write(
    (client) =>
      client.agentSessionSyncOutbox.updateMany({
        where: {
          sourceKey,
          externalSessionId: { in: ids },
          status: OutboxStatus.Withheld,
        },
        data: {
          ...outboxRePendFields(now),
          pendingSince: now,
          laneStalledSince: null,
          permanentAttemptCount: 0,
          deadLetterRecoveryCount: 0,
        },
      }),
    undefined,
    { class: WriteQueueClass.Bulk }
  );
}

export async function sqliteClearOutboxLaneStall(
  prisma: DesktopPrisma,
  sourceKey: string,
  ids: string[]
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  await prisma.write((client) =>
    client.agentSessionSyncOutbox.updateMany({
      where: {
        sourceKey,
        externalSessionId: { in: ids },
        status: OutboxStatus.Pending,
      },
      data: { laneStalledSince: null, updatedAt: new Date().toISOString() },
    })
  );
}

const SESSION_DEAD_LETTER_REDRIVE_LIMIT = 200;

export const SESSION_ACK_OMITTED_REDRIVE_MIN_AGE_MS = 60 * 60 * 1000;

export const SESSION_VALIDATION_REDRIVE_MIN_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export async function sqliteSelectRedrivableSessionDeadLetters(
  prisma: DesktopPrisma,
  sourceKey: string
): Promise<string[]> {
  const nowMs = Date.now();
  const ackOmittedCutoff = new Date(
    nowMs - SESSION_ACK_OMITTED_REDRIVE_MIN_AGE_MS
  ).toISOString();
  const validationCutoff = new Date(
    nowMs - SESSION_VALIDATION_REDRIVE_MIN_AGE_MS
  ).toISOString();
  const [ackOmittedRows, healedRows] = await prisma.read((reader) =>
    Promise.all([
      reader.agentSessionSyncOutbox.findMany({
        where: {
          sourceKey,
          status: OutboxStatus.DeadLettered,
          lastError: SyncReason.AckOmitted,
          updatedAt: { lt: ackOmittedCutoff },
          ackOmittedCycleCount: { lt: MAX_ACK_OMITTED_DEAD_LETTERS },
        },
        select: { externalSessionId: true },
        orderBy: { updatedAt: "asc" },
        take: SESSION_DEAD_LETTER_REDRIVE_LIMIT,
      }),
      // The `validation_failed` half filters eligibility IN the query — the
      // healed-revision join included — so an unhealed or session-less row
      // consumes no window slot at all (PR #6165 review, whitlockk: a large
      // ineligible prefix must not shadow a healed row behind it). The desktop
      // stores the external session id AS the local `sessions.id`, so the
      // outbox key joins the session row directly.
      // lexical-timestamp-ok: `agent_session_sync_outbox.updated_at` is written
      // exclusively by this module, and every writer stamps
      // `new Date().toISOString()` — fixed-width canonical UTC — so the byte
      // order of the `ORDER BY` (and the `<` cutoff) is time order. The
      // ordering is fairness-only besides: a mis-ranked row would shift its
      // window slot, never corrupt data.
      reader.$queryRawUnsafe<RedrivableOutboxRow[]>(
        `SELECT o.external_session_id
           FROM agent_session_sync_outbox o
           JOIN sessions s ON s.id = o.external_session_id
          WHERE o.source_key = $1
            AND o.status = $2
            AND o.last_error = $3
            AND o.updated_at < $4
            AND s.data_revision >= $5
          ORDER BY o.updated_at ASC
          LIMIT ${SESSION_DEAD_LETTER_REDRIVE_LIMIT}`,
        sourceKey,
        OutboxStatus.DeadLettered,
        VALIDATION_FAILED_REASON,
        validationCutoff,
        MIN_REAL_DATA_REVISION
      ),
    ])
  );
  return [
    ...ackOmittedRows.map((row) => row.externalSessionId),
    ...healedRows.map((row) => row.external_session_id),
  ];
}

type RedrivableOutboxRow = { external_session_id: string };

export async function sqliteRependSessionDeadLetters(
  prisma: DesktopPrisma,
  sourceKey: string,
  ids: string[]
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  const now = new Date().toISOString();
  await prisma.write((client) =>
    client.agentSessionSyncOutbox.updateMany({
      where: {
        sourceKey,
        externalSessionId: { in: ids },
        status: OutboxStatus.DeadLettered,
      },
      data: {
        ...outboxRePendFields(now),
        pendingSince: now,
        laneStalledSince: null,
        permanentAttemptCount: 0,
      },
    })
  );
}

export async function sqliteSelectDeadLetteredSessionIds(
  prisma: DesktopPrisma,
  sourceKey: string,
  ids: readonly string[]
): Promise<ReadonlySet<string>> {
  if (ids.length === 0) {
    return new Set();
  }
  const rows = await prisma.client.agentSessionSyncOutbox.findMany({
    where: {
      sourceKey,
      status: OutboxStatus.DeadLettered,
      externalSessionId: { in: [...ids] },
    },
    select: { externalSessionId: true },
  });
  return new Set(rows.map((row) => row.externalSessionId));
}
