import { AgentComponentInvocationSyncRejectReason } from "@repo/api/src/types/agent-component-invocation";
import { z } from "zod";
import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_DELIVERY_KEY_PREFIX,
  AGENT_COMPONENT_INVOCATION_SYNC_OUTBOX_TABLE,
  AgentComponentInvocationSyncLocalError,
} from "../agent-sync/agent-component-invocation-sync-constants.js";
import { isReadableRowTimestamp } from "../agent-sync/invocation-sync-rejection-policy.js";
import type { StoreIntegrityIssue } from "../telemetry/telemetry-protocol.js";
import {
  defineStoreIntegrityOptionalCheck,
  type StoreIntegrityOptionalCheck,
} from "./database-integrity/store-integrity-probe.js";
import {
  readInvocationSyncOutboxObservedThroughMs,
  recordInvocationSyncOutboxObservedThroughMs,
  shouldRecordInvocationSyncOutboxObservation,
} from "./invocation-sync-integrity-observation.js";
import type { DesktopPrisma, DesktopPrismaReader } from "./prisma-client.js";

export const INVOCATION_SYNC_OUTBOX_INTEGRITY_PAGE_SIZE = 200;

export const INVOCATION_SYNC_OUTBOX_QUARANTINE_REPORT_WINDOW_MS =
  24 * 60 * 60 * 1000;

export type InvocationSyncOutboxIntegrityResult = {
  unreadableCreatedAtRows: number;
  recentlyQuarantinedCorruptRows?: number;
  recentlyAbandonedPartRows?: number;
};

export type InvocationSyncOutboxIntegrityReader = {
  runInvocationSyncOutboxIntegrityCheck?(): Promise<InvocationSyncOutboxIntegrityResult>;
};

export const INVOCATION_SYNC_OUTBOX_INTEGRITY_SCHEMA = z.object({
  unreadableCreatedAtRows: z.number().int().nonnegative().safe(),
  recentlyQuarantinedCorruptRows: z
    .number()
    .int()
    .nonnegative()
    .safe()
    .optional(),
  recentlyAbandonedPartRows: z.number().int().nonnegative().safe().optional(),
} satisfies Record<keyof InvocationSyncOutboxIntegrityResult, z.ZodTypeAny>);

export async function runInvocationSyncOutboxIntegrityCheck(
  prisma: DesktopPrisma,
  nowMs: number = Date.now()
): Promise<InvocationSyncOutboxIntegrityResult> {
  const scan = await prisma.read((reader) =>
    reader.$transaction(async (transaction) => {
      const observedThroughMs =
        await readInvocationSyncOutboxObservedThroughMs(transaction);
      return {
        observedThroughMs,
        result: await scanInvocationSyncOutboxRows(
          transaction,
          nowMs,
          observedThroughMs
        ),
      };
    })
  );
  if (
    shouldRecordInvocationSyncOutboxObservation(nowMs, scan.observedThroughMs)
  ) {
    await recordInvocationSyncOutboxObservedThroughMs(prisma, nowMs);
  }
  return scan.result;
}

export function classifyInvocationSyncOutboxIntegrity(
  result: InvocationSyncOutboxIntegrityResult,
  issues: StoreIntegrityIssue[]
): void {
  if (
    result.unreadableCreatedAtRows > 0 ||
    (result.recentlyQuarantinedCorruptRows ?? 0) > 0
  ) {
    issues.push({
      check: "invocation_sync_outbox",
      category: "unreadable_invocation_sync_outbox_timestamp",
      object: AGENT_COMPONENT_INVOCATION_SYNC_OUTBOX_TABLE,
      objectType: "table",
    });
  }
  if ((result.recentlyAbandonedPartRows ?? 0) > 0) {
    issues.push({
      check: "invocation_sync_outbox",
      category: "abandoned_invocation_sync_outbox_part",
      object: AGENT_COMPONENT_INVOCATION_SYNC_OUTBOX_TABLE,
      objectType: "table",
    });
  }
}

export function invocationSyncOutboxIntegrityCheck(
  reader: InvocationSyncOutboxIntegrityReader
): StoreIntegrityOptionalCheck {
  return defineStoreIntegrityOptionalCheck({
    name: "invocation_sync_outbox",
    label: "invocation sync outbox timestamp integrity check",
    read: reader.runInvocationSyncOutboxIntegrityCheck
      ? () => Promise.resolve(reader.runInvocationSyncOutboxIntegrityCheck?.())
      : undefined,
    schema: INVOCATION_SYNC_OUTBOX_INTEGRITY_SCHEMA,
    classify: classifyInvocationSyncOutboxIntegrity,
  });
}

async function scanInvocationSyncOutboxRows(
  transaction: DesktopPrismaReader,
  nowMs: number,
  observedThroughMs: number | undefined
): Promise<InvocationSyncOutboxIntegrityResult> {
  const parkedRowFloor = parkedRowFetchFloor(nowMs, observedThroughMs);
  let unreadableCreatedAtRows = 0;
  let recentlyQuarantinedCorruptRows = 0;
  let recentlyAbandonedPartRows = 0;
  let cursor:
    | {
        sourceKey: string;
        externalSessionId: string;
        externalGenerationId: string;
        partIndex: number;
      }
    | undefined;

  while (true) {
    const rows = await transaction.agentComponentInvocationSyncOutbox.findMany({
      where: {
        sourceKey: {
          startsWith: AGENT_COMPONENT_INVOCATION_SYNC_DELIVERY_KEY_PREFIX,
        },
        OR: [
          { status: OutboxStatus.Pending },
          {
            status: OutboxStatus.DeadLettered,
            lastError: { in: REPORTED_DEAD_LETTER_CAUSES },
            ...(parkedRowFloor === undefined
              ? {}
              : { updatedAt: { gte: parkedRowFloor } }),
          },
        ],
      },
      select: {
        sourceKey: true,
        externalSessionId: true,
        externalGenerationId: true,
        partIndex: true,
        status: true,
        lastError: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [
        { sourceKey: "asc" },
        { externalSessionId: "asc" },
        { externalGenerationId: "asc" },
        { partIndex: "asc" },
      ],
      take: INVOCATION_SYNC_OUTBOX_INTEGRITY_PAGE_SIZE,
      ...(cursor
        ? {
            cursor: {
              sourceKey_externalSessionId_externalGenerationId_partIndex:
                cursor,
            },
            skip: 1,
          }
        : {}),
    });
    for (const row of rows) {
      const kind = classifyScannedOutboxRow(row, nowMs, observedThroughMs);
      if (kind === OutboxFindingKind.PendingUnreadable) {
        unreadableCreatedAtRows += 1;
      } else if (kind === OutboxFindingKind.RecentQuarantine) {
        recentlyQuarantinedCorruptRows += 1;
      } else if (kind === OutboxFindingKind.RecentAbandonment) {
        recentlyAbandonedPartRows += 1;
      }
    }
    const last = rows.at(-1);
    if (
      last === undefined ||
      rows.length < INVOCATION_SYNC_OUTBOX_INTEGRITY_PAGE_SIZE
    ) {
      break;
    }
    cursor = {
      sourceKey: last.sourceKey,
      externalSessionId: last.externalSessionId,
      externalGenerationId: last.externalGenerationId,
      partIndex: last.partIndex,
    };
  }

  return {
    unreadableCreatedAtRows,
    recentlyQuarantinedCorruptRows,
    recentlyAbandonedPartRows,
  };
}

function parkedRowFetchFloor(
  nowMs: number,
  observedThroughMs: number | undefined
): string | undefined {
  if (observedThroughMs === undefined) {
    return undefined;
  }
  return new Date(
    Math.min(
      nowMs - INVOCATION_SYNC_OUTBOX_QUARANTINE_REPORT_WINDOW_MS,
      observedThroughMs
    )
  ).toISOString();
}

const OutboxFindingKind = {
  PendingUnreadable: "pending_unreadable",
  RecentQuarantine: "recent_quarantine",
  RecentAbandonment: "recent_abandonment",
} as const;
type OutboxFindingKind =
  (typeof OutboxFindingKind)[keyof typeof OutboxFindingKind];

const DEAD_LETTER_CAUSE_FINDINGS: Record<string, OutboxFindingKind> =
  Object.assign(Object.create(null), {
    [AgentComponentInvocationSyncLocalError.CorruptCreatedAt]:
      OutboxFindingKind.RecentQuarantine,
    [AgentComponentInvocationSyncLocalError.InvalidPersistedDurabilityState]:
      OutboxFindingKind.RecentQuarantine,
    [AgentComponentInvocationSyncLocalError.SessionMissingHorizonExhausted]:
      OutboxFindingKind.RecentAbandonment,
    [AgentComponentInvocationSyncRejectReason.SessionMissing]:
      OutboxFindingKind.RecentAbandonment,
  });

const REPORTED_DEAD_LETTER_CAUSES: string[] = Object.keys(
  DEAD_LETTER_CAUSE_FINDINGS
);

type ScannedOutboxRow = {
  status: string;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

function classifyScannedOutboxRow(
  row: ScannedOutboxRow,
  nowMs: number,
  observedThroughMs: number | undefined
): OutboxFindingKind | null {
  if (row.status === OutboxStatus.Pending) {
    return isReadableRowTimestamp(row.createdAt)
      ? null
      : OutboxFindingKind.PendingUnreadable;
  }
  if (!isReadableRowTimestamp(row.updatedAt)) {
    return null;
  }
  const parkedAtMs = Date.parse(row.updatedAt);
  if (
    !isUnreportedParkedRow(parkedAtMs, observedThroughMs) &&
    nowMs - parkedAtMs >= INVOCATION_SYNC_OUTBOX_QUARANTINE_REPORT_WINDOW_MS
  ) {
    return null;
  }
  return row.lastError === null
    ? null
    : (DEAD_LETTER_CAUSE_FINDINGS[row.lastError] ?? null);
}

function isUnreportedParkedRow(
  parkedAtMs: number,
  observedThroughMs: number | undefined
): boolean {
  return observedThroughMs === undefined || parkedAtMs >= observedThroughMs;
}
