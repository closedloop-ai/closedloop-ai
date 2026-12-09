import {
  type AgentComponentInvocationSyncPart,
  isSupportedAgentComponentInvocationSyncProtocolVersion,
} from "@repo/api/src/types/agent-component-invocation";
import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import { AgentComponentInvocationSyncLocalError } from "../agent-sync/agent-component-invocation-sync-constants.js";
import type { AgentComponentInvocationSyncOutboxEntry } from "../agent-sync/agent-component-invocation-sync-service.js";
import {
  outboxDeadLetterFields,
  readyOutboxWhere,
} from "../sync/durable-outbox.js";
import type { RawQueryClient } from "./invocation-sync-pending-templates.js";
import type { DesktopPrisma } from "./prisma-client.js";

type InvocationSyncOutboxRowIdentity = {
  sourceKey: string;
  externalSessionId: string;
  externalGenerationId: string;
  partIndex: number;
};

type InvalidInvocationSyncOutboxRow = InvocationSyncOutboxRowIdentity & {
  reason: string;
};

type InvocationSyncDurabilityCounters = {
  attemptCount: number;
  permanentAttemptCount: number;
  deadLetterRecoveryCount: number;
};

export async function loadReadyInvocationSyncOutboxParts(
  prisma: Pick<DesktopPrisma, "read" | "write">,
  sourceKey: string,
  now: string,
  limit: number
): Promise<AgentComponentInvocationSyncOutboxEntry[]> {
  const effectiveLimit = Math.max(1, limit);
  const readySelect = {
    sourceKey: true,
    externalSessionId: true,
    externalGenerationId: true,
    partIndex: true,
    payload: true,
    attemptCount: true,
    permanentAttemptCount: true,
    laneStalledSince: true,
    deadLetterRecoveryCount: true,
    createdAt: true,
  } as const;
  const readyOrder = [{ createdAt: "asc" }, { partIndex: "asc" }] as const;
  const rows = await prisma.read(async (reader) => {
    const eligibleIds = await loadReadyParentSessionIds(
      reader,
      sourceKey,
      now,
      effectiveLimit
    );
    const readyWhere = {
      ...readyOutboxWhere(sourceKey, now),
      externalSessionId: { in: eligibleIds },
    };
    const oldest = await reader.agentComponentInvocationSyncOutbox.findMany({
      where: readyWhere,
      select: readySelect,
      orderBy: [...readyOrder],
      take: effectiveLimit,
    });
    const neverAttempted =
      await reader.agentComponentInvocationSyncOutbox.findMany({
        where: {
          AND: [
            readyWhere,
            { attemptCount: 0 },
            {
              OR: [
                { deadLetterRecoveryCount: null },
                { deadLetterRecoveryCount: 0 },
              ],
            },
          ],
        },
        select: readySelect,
        orderBy: [...readyOrder],
        take: effectiveLimit,
      });
    return mergeReadyOutboxRows(oldest, neverAttempted, effectiveLimit);
  });
  const entries: AgentComponentInvocationSyncOutboxEntry[] = [];
  const invalidRows: InvalidInvocationSyncOutboxRow[] = [];
  for (const row of rows) {
    const part = parseInvocationSyncPart(row.payload);
    if (!part) {
      invalidRows.push({
        ...row,
        reason: AgentComponentInvocationSyncLocalError.InvalidPersistedPayload,
      });
      continue;
    }
    const counters = readInvocationSyncDurabilityCounters(row);
    if (!counters) {
      invalidRows.push({
        ...row,
        reason:
          AgentComponentInvocationSyncLocalError.InvalidPersistedDurabilityState,
      });
      continue;
    }
    entries.push({
      part,
      attemptCount: counters.attemptCount,
      permanentAttemptCount: counters.permanentAttemptCount,
      laneStalledSince: row.laneStalledSince ?? null,
      deadLetterRecoveryCount: counters.deadLetterRecoveryCount,
      createdAt: row.createdAt,
    });
  }
  await deadLetterInvalidInvocationSyncParts(prisma, invalidRows);
  return entries;
}

export function parseInvocationSyncPart(
  value: unknown
): AgentComponentInvocationSyncPart | null {
  if (!(value && typeof value === "object" && !Array.isArray(value))) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    !isSupportedAgentComponentInvocationSyncProtocolVersion(
      record.protocolVersion
    ) ||
    typeof record.externalSessionId !== "string" ||
    typeof record.externalGenerationId !== "string" ||
    typeof record.sourceUpdatedAt !== "string" ||
    typeof record.dataRevision !== "number" ||
    typeof record.sourceSequence !== "number" ||
    typeof record.partIndex !== "number" ||
    typeof record.partCount !== "number" ||
    typeof record.partHash !== "string" ||
    !Array.isArray(record.items)
  ) {
    return null;
  }
  return record as AgentComponentInvocationSyncPart;
}

async function deadLetterInvalidInvocationSyncParts(
  prisma: Pick<DesktopPrisma, "write">,
  invalidRows: InvalidInvocationSyncOutboxRow[]
): Promise<void> {
  if (invalidRows.length === 0) {
    return;
  }
  await prisma.write(async (client) => {
    for (const [reason, rows] of invalidRowsByReason(invalidRows)) {
      await client.agentComponentInvocationSyncOutbox.updateMany({
        where: {
          status: OutboxStatus.Pending,
          OR: rows.map((row) => ({
            sourceKey: row.sourceKey,
            externalSessionId: row.externalSessionId,
            externalGenerationId: row.externalGenerationId,
            partIndex: row.partIndex,
          })),
        },
        data: outboxDeadLetterFields({
          reason,
          nowIso: new Date().toISOString(),
        }),
      });
    }
  });
}

function oldestShareOf(limit: number): number {
  return Math.max(1, Math.ceil(limit / 2));
}

function readyRowKey(row: InvocationSyncOutboxRowIdentity): string {
  return `${row.sourceKey} ${row.externalSessionId} ${row.externalGenerationId} ${row.partIndex}`;
}

function appendReadyRowsUpTo<T extends InvocationSyncOutboxRowIdentity>(
  merged: T[],
  seen: Set<string>,
  rows: readonly T[],
  cap: number
): void {
  for (const row of rows) {
    if (merged.length >= cap) {
      return;
    }
    const key = readyRowKey(row);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push(row);
  }
}

function mergeReadyOutboxRows<T extends InvocationSyncOutboxRowIdentity>(
  oldest: readonly T[],
  neverAttempted: readonly T[],
  limit: number
): T[] {
  const merged: T[] = [];
  const seen = new Set<string>();
  appendReadyRowsUpTo(merged, seen, oldest, oldestShareOf(limit));
  appendReadyRowsUpTo(merged, seen, neverAttempted, limit);
  appendReadyRowsUpTo(merged, seen, oldest, limit);
  return merged;
}

function readInvocationSyncDurabilityCounters(input: {
  attemptCount: unknown;
  permanentAttemptCount: unknown;
  deadLetterRecoveryCount: unknown;
}): InvocationSyncDurabilityCounters | null {
  const attemptCount = readRequiredCounter(input.attemptCount);
  const permanentAttemptCount = readOptionalCounter(
    input.permanentAttemptCount
  );
  const deadLetterRecoveryCount = readOptionalCounter(
    input.deadLetterRecoveryCount
  );
  if (
    attemptCount === null ||
    permanentAttemptCount === null ||
    deadLetterRecoveryCount === null
  ) {
    return null;
  }
  return { attemptCount, permanentAttemptCount, deadLetterRecoveryCount };
}

function readRequiredCounter(value: unknown): number | null {
  return Number.isSafeInteger(value) && Number(value) >= 0
    ? Number(value)
    : null;
}

function readOptionalCounter(value: unknown): number | null {
  if (value === null || value === undefined) {
    return 0;
  }
  return readRequiredCounter(value);
}

function invalidRowsByReason(
  rows: readonly InvalidInvocationSyncOutboxRow[]
): Map<string, InvalidInvocationSyncOutboxRow[]> {
  const grouped = new Map<string, InvalidInvocationSyncOutboxRow[]>();
  for (const row of rows) {
    const bucket = grouped.get(row.reason);
    if (bucket) {
      bucket.push(row);
    } else {
      grouped.set(row.reason, [row]);
    }
  }
  return grouped;
}

async function loadReadyParentSessionIds(
  reader: RawQueryClient,
  sourceKey: string,
  now: string,
  limit: number
): Promise<string[]> {
  const ready = readyOutboxWhere(sourceKey, now);
  const predicate = `outbox.source_key = $1 AND outbox.status = $2
    AND (outbox.next_attempt_at IS NULL OR outbox.next_attempt_at <= $3)
    AND EXISTS (SELECT 1 FROM sessions WHERE sessions.id = outbox.external_session_id)`;
  const rows = await reader.$queryRawUnsafe<{ externalSessionId: string }[]>(
    // lexical-timestamp-ok: preserve the existing typed FIFO byte-order contract.
    `SELECT external_session_id AS externalSessionId FROM (
       SELECT outbox.external_session_id
         FROM agent_component_invocation_sync_outbox outbox
        WHERE ${predicate}
        ORDER BY outbox.created_at, outbox.part_index LIMIT $4
     ) UNION SELECT external_session_id AS externalSessionId FROM (
       SELECT outbox.external_session_id
         FROM agent_component_invocation_sync_outbox outbox
        WHERE ${predicate}
          AND outbox.attempt_count = 0
          AND (outbox.dead_letter_recovery_count IS NULL OR outbox.dead_letter_recovery_count = 0)
        ORDER BY outbox.created_at, outbox.part_index LIMIT $4
     )`,
    ready.sourceKey,
    ready.status,
    ready.OR[1].nextAttemptAt.lte,
    limit
  );
  return rows.map((row) => row.externalSessionId);
}
