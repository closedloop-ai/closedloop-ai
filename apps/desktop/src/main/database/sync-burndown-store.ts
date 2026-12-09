import { SyncLaneRemainderBasis } from "../../shared/sync-burndown-contract.js";
import {
  asOutboxStatus,
  OutboxStatus,
} from "../../shared/sync-lane-contract.js";
import {
  asTranscriptSyncStatus,
  TranscriptSyncStatus,
} from "../../shared/transcript-sync-status-contract.js";
import { buildAgentComponentInvocationSyncSourceKey } from "../agent-sync/agent-component-invocation-sync-constants.js";
import { splitAgentSessionSyncSourceKey } from "../agent-sync/agent-session-sync-source.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import { componentCursorCanonicalRankSql } from "./component-cursor-rank.js";
import {
  loadPendingInvocationTemplates,
  NO_DELIVERY_TARGET_SOURCE_KEY,
} from "./invocation-sync-pending-templates.js";
import { PARKED_OUTBOX_KEY_SEGMENT } from "./outbox-environment-partition.js";
import type { DesktopPrisma, DesktopPrismaReader } from "./prisma-client.js";
import {
  CANONICAL_UTC_TIMESTAMP_GLOB_SQL,
  isRealInstantSql,
} from "./session-timestamp-form.js";
import type { OutboxBurndownCounts } from "./sync-burndown-outbox-counts.js";
import {
  strandedCloudAckWhere,
  strandedCursorWhere,
} from "./transcript-sync-settle.js";

export type { OutboxBurndownCounts } from "./sync-burndown-outbox-counts.js";

export const PENDING_TEMPLATE_PROBE_LIMIT = 200;

const READY_ROWS_SQL = `SUM(
              CASE WHEN next_attempt_at IS NULL OR next_attempt_at <= $2
                   THEN 1 ELSE 0 END
            )`;

function oldestCanonicalStampSql(column: string): string {
  return `CASE
  WHEN SUM(CASE
    WHEN ${column} GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
      AND ${isRealInstantSql(column)}
      AND strftime('%Y-%m-%dT%H:%M:%fZ', ${column}) = ${column}
    THEN 0 ELSE 1 END) = 0
  THEN MIN(${column}) ELSE NULL END`;
}

const OLDEST_PENDING_SINCE_SQL = oldestCanonicalStampSql("pending_since");

const TRANSCRIPT_IN_FLIGHT_STATUSES: readonly string[] = [
  TranscriptSyncStatus.Queued,
  TranscriptSyncStatus.Uploading,
  TranscriptSyncStatus.Failed,
];

export type SyncBurndownQuery = {
  sessionSourceKey: string | null;
  invocationSourceKey: string | null;
  invocationTemplateSourceKey: string;
  componentSourceKey: string | null;
  transcriptComputeTargetId: string | null;
  identity: SignedInUserIdentity | null;
  nowIso: string;
};

export type SessionOutboxBurndownCounts = OutboxBurndownCounts & {
  parkedPending: number;
};

export type InvocationBurndownCounts = OutboxBurndownCounts & {
  pendingSessions: number;
  pendingParts: number;
  pendingPayloadBytes: number;
  pendingTemplateSessions: number;
  pendingTemplateSessionsTruncated: boolean;
};

export type TranscriptBurndownCounts = {
  inFlightFiles: number;
  strandedIdleFiles: number;
  deadFiles: number;
  bytesRemaining: number;
  oldestInFlightUpdatedAtIso: string | null;
  unmeasuredRows: number;
};

export type DurableCursorRow = {
  sourceKey: string;
  observedTopUpdatedAt: string | null;
  updatedAt: string;
  dataRevision: number;
  observedIdsAtTopUpdatedAt: readonly string[];
  deadLetteredIds: readonly string[];
};

export type ComponentInventoryBurndownCounts = {
  rowsRemaining: number | null;
  deadLetteredCount: number;
  remainderBasis: SyncLaneRemainderBasis;
};

export type SyncBurndownStoreSample = {
  sessionOutbox: SessionOutboxBurndownCounts;
  invocationOutbox: InvocationBurndownCounts;
  transcript: TranscriptBurndownCounts;
  componentInventory: ComponentInventoryBurndownCounts;
  cursorsBySourceKey: Record<string, DurableCursorRow>;
};

export type SyncBurndownReaders = {
  readSyncBurndown(query: SyncBurndownQuery): Promise<SyncBurndownStoreSample>;
};

type OutboxStatusGroupRow = {
  status: string;
  n: number | bigint;
  oldest: string | null;
  ready: number | bigint | null;
};

type InvocationStatusGroupRow = OutboxStatusGroupRow & {
  bytes: number | bigint | null;
};

type TranscriptStatusGroupRow = {
  status: string;
  n: number | bigint;
  oldest: string | null;
};

type TranscriptBytesRow = { bytes: number | bigint | null };

type CountRow = { n: number | bigint };

type SyncStateRow = {
  source_key: string;
  observed_top_updated_at: string | null;
  observed_ids_at_top_updated_at: unknown;
  dead_lettered_ids: unknown;
  updated_at: string;
  data_revision: number | bigint;
};

const EMPTY_OUTBOX_COUNTS: OutboxBurndownCounts = {
  remainderBasis: SyncLaneRemainderBasis.Unqueried,
  pending: 0,
  readyPending: 0,
  deadLettered: 0,
  withheld: 0,
  oldestPendingSinceIso: null,
  unmeasuredRows: 0,
};

const EMPTY_INVOCATION_COUNTS: InvocationBurndownCounts = {
  ...EMPTY_OUTBOX_COUNTS,
  pendingSessions: 0,
  pendingParts: 0,
  pendingPayloadBytes: 0,
  pendingTemplateSessions: 0,
  pendingTemplateSessionsTruncated: false,
};

function toCount(value: number | bigint | null | undefined): number {
  if (value === null || value === undefined) {
    return 0;
  }
  const numeric = typeof value === "bigint" ? Number(value) : value;
  if (!Number.isFinite(numeric) || numeric < 0) {
    return 0;
  }
  return Math.floor(numeric);
}

function foldOutboxGroups(
  rows: OutboxStatusGroupRow[],
  remainderBasis: SyncLaneRemainderBasis
): OutboxBurndownCounts {
  const counts: OutboxBurndownCounts = {
    ...EMPTY_OUTBOX_COUNTS,
    remainderBasis,
  };
  for (const row of rows) {
    const status = asOutboxStatus(row.status);
    if (status === null) {
      foldUnaccountedRow(counts, row);
      continue;
    }
    foldOutboxStatusGroup(counts, status, row);
  }
  return counts;
}

function foldOutboxStatusGroup(
  counts: OutboxBurndownCounts,
  status: OutboxStatus,
  row: OutboxStatusGroupRow
): void {
  switch (status) {
    case OutboxStatus.Pending:
      counts.pending = toCount(row.n);
      counts.readyPending = Math.min(toCount(row.n), toCount(row.ready));
      counts.oldestPendingSinceIso = row.oldest;
      return;
    case OutboxStatus.DeadLettered:
      counts.deadLettered = toCount(row.n);
      return;
    case OutboxStatus.Withheld:
      counts.withheld = toCount(row.n);
      return;
    default:
      foldUnaccountedRow(counts, row, status);
      return;
  }
}

function foldUnaccountedRow(
  counts: OutboxBurndownCounts,
  row: OutboxStatusGroupRow,
  _unhandled?: never
): void {
  counts.unmeasuredRows += toCount(row.n);
}

function readSessionParked(
  reader: DesktopPrismaReader,
  sourceKey: string
): Promise<CountRow[]> {
  const lane = splitAgentSessionSyncSourceKey(sourceKey);
  if (!lane) {
    return Promise.resolve([]);
  }
  const parkedPrefix = `${lane.lanePrefix}:${PARKED_OUTBOX_KEY_SEGMENT}:`;
  return reader.$queryRawUnsafe<CountRow[]>(
    `SELECT COUNT(*) AS n
       FROM agent_session_sync_outbox
      WHERE substr(source_key, 1, length($1)) = $1
        AND status = $2`,
    parkedPrefix,
    OutboxStatus.Pending
  );
}

function readSessionOutbox(
  reader: DesktopPrismaReader,
  sourceKey: string,
  nowIso: string
): Promise<OutboxStatusGroupRow[]> {
  return reader.$queryRawUnsafe<OutboxStatusGroupRow[]>(
    `SELECT status,
            COUNT(*) AS n,
            ${OLDEST_PENDING_SINCE_SQL} AS oldest,
            ${READY_ROWS_SQL} AS ready
       FROM agent_session_sync_outbox
      WHERE source_key = $1
      GROUP BY status`,
    sourceKey,
    nowIso
  );
}

function readInvocationOutbox(
  reader: DesktopPrismaReader,
  sourceKey: string,
  nowIso: string
): Promise<InvocationStatusGroupRow[]> {
  return reader.$queryRawUnsafe<InvocationStatusGroupRow[]>(
    `SELECT status,
            COUNT(*) AS n,
            ${OLDEST_PENDING_SINCE_SQL} AS oldest,
            SUM(LENGTH(payload)) AS bytes,
            ${READY_ROWS_SQL} AS ready
       FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1
      GROUP BY status`,
    sourceKey,
    nowIso
  );
}

function readInvocationPendingSessions(
  reader: DesktopPrismaReader,
  sourceKey: string
): Promise<CountRow[]> {
  return reader.$queryRawUnsafe<CountRow[]>(
    `SELECT COUNT(DISTINCT external_session_id) AS n
       FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1 AND status = $2`,
    sourceKey,
    OutboxStatus.Pending
  );
}

function readTranscriptGroups(
  reader: DesktopPrismaReader
): Promise<TranscriptStatusGroupRow[]> {
  return reader.$queryRawUnsafe<TranscriptStatusGroupRow[]>(
    `SELECT status, COUNT(*) AS n, MIN(updated_at) AS oldest
       FROM transcript_sync_state
      GROUP BY status`
  );
}

function readTranscriptBytes(
  reader: DesktopPrismaReader
): Promise<TranscriptBytesRow[]> {
  const placeholders = TRANSCRIPT_IN_FLIGHT_STATUSES.map(
    (_status, index) => `$${index + 1}`
  ).join(", ");
  return reader.$queryRawUnsafe<TranscriptBytesRow[]>(
    `SELECT SUM(MAX(COALESCE(last_size, 0) - synced_byte_offset, 0)) AS bytes
       FROM transcript_sync_state
      WHERE status IN (${placeholders})`,
    ...TRANSCRIPT_IN_FLIGHT_STATUSES
  );
}

function readCursors(
  reader: DesktopPrismaReader,
  sourceKeys: string[]
): Promise<SyncStateRow[]> {
  const placeholders = sourceKeys
    .map((_key, index) => `$${index + 1}`)
    .join(", ");
  return reader.$queryRawUnsafe<SyncStateRow[]>(
    `SELECT source_key, observed_top_updated_at, observed_ids_at_top_updated_at,
            dead_lettered_ids, updated_at, data_revision
       FROM sync_state
      WHERE source_key IN (${placeholders})`,
    ...sourceKeys
  );
}

function parseIdArray(value: unknown): readonly string[] {
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string");
  }
  if (typeof value !== "string" || value.length === 0) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((entry): entry is string => typeof entry === "string");
  } catch {
    return [];
  }
}

const COMPONENT_CURSOR_CANONICAL_RANK_SQL =
  componentCursorCanonicalRankSql("last_seen_at");

function readComponentRowsRemaining(
  reader: DesktopPrismaReader,
  watermark: string,
  lastId: string
): Promise<CountRow[]> {
  return reader.$queryRawUnsafe<CountRow[]>(
    `SELECT COUNT(*) AS n
       FROM agent_components
      WHERE ${COMPONENT_CURSOR_CANONICAL_RANK_SQL} > $1
         OR (${COMPONENT_CURSOR_CANONICAL_RANK_SQL} = $1 AND id > $2)`,
    watermark,
    lastId
  );
}

function readStrandedIdleTranscripts(
  reader: DesktopPrismaReader,
  computeTargetId: string | null
): Promise<number> {
  return reader.transcriptSyncState.count({
    where: {
      status: TranscriptSyncStatus.Idle,
      AND: [
        strandedCloudAckWhere(computeTargetId),
        strandedCursorWhere(computeTargetId),
      ],
    },
  });
}

function foldTranscriptGroups(
  rows: TranscriptStatusGroupRow[],
  bytesRows: TranscriptBytesRow[],
  strandedIdleFiles: number
): TranscriptBurndownCounts {
  let inFlightFiles = 0;
  let deadFiles = 0;
  let unmeasuredRows = 0;
  let oldestInFlightUpdatedAtIso: string | null = null;
  for (const row of rows) {
    const status = asTranscriptSyncStatus(row.status);
    if (status === TranscriptSyncStatus.Dead) {
      deadFiles = toCount(row.n);
      continue;
    }
    if (status === null) {
      unmeasuredRows += toCount(row.n);
      continue;
    }
    if (!TRANSCRIPT_IN_FLIGHT_STATUSES.includes(status)) {
      continue;
    }
    inFlightFiles += toCount(row.n);
    if (
      row.oldest !== null &&
      (oldestInFlightUpdatedAtIso === null ||
        row.oldest < oldestInFlightUpdatedAtIso)
    ) {
      oldestInFlightUpdatedAtIso = row.oldest;
    }
  }
  return {
    inFlightFiles,
    strandedIdleFiles,
    deadFiles,
    bytesRemaining: toCount(bytesRows[0]?.bytes),
    oldestInFlightUpdatedAtIso,
    unmeasuredRows,
  };
}

async function hasPromotedInvocationDeliveryCursor(
  reader: DesktopPrismaReader,
  pairedComputeTargetId: string | null
): Promise<boolean> {
  if (pairedComputeTargetId === null) {
    return false;
  }
  const rows = await reader.$queryRawUnsafe<{ one: number }[]>(
    `SELECT 1 AS one
       FROM agent_component_invocation_sync_cursors
      WHERE source_key = $1
      LIMIT 1`,
    buildAgentComponentInvocationSyncSourceKey(pairedComputeTargetId)
  );
  return rows.length > 0;
}

function pairedComputeTargetIdFrom(query: SyncBurndownQuery): string | null {
  if (query.sessionSourceKey === null) {
    return null;
  }
  return (
    splitAgentSessionSyncSourceKey(query.sessionSourceKey)?.computeTargetId ??
    null
  );
}

async function readInvocationCounts(
  reader: DesktopPrismaReader,
  query: SyncBurndownQuery
): Promise<InvocationBurndownCounts> {
  if (query.invocationSourceKey === null) {
    if (
      await hasPromotedInvocationDeliveryCursor(
        reader,
        pairedComputeTargetIdFrom(query)
      )
    ) {
      return {
        ...EMPTY_INVOCATION_COUNTS,
        remainderBasis: SyncLaneRemainderBasis.Unqueried,
      };
    }
    const templates = await loadPendingInvocationTemplates(
      reader,
      NO_DELIVERY_TARGET_SOURCE_KEY,
      query.invocationTemplateSourceKey,
      "",
      PENDING_TEMPLATE_PROBE_LIMIT,
      query.identity
    );
    return {
      ...EMPTY_INVOCATION_COUNTS,
      remainderBasis: SyncLaneRemainderBasis.Counted,
      pendingTemplateSessions: templates.length,
      pendingTemplateSessionsTruncated:
        templates.length >= PENDING_TEMPLATE_PROBE_LIMIT,
    };
  }
  const [groups, sessions, templates] = await Promise.all([
    readInvocationOutbox(reader, query.invocationSourceKey, query.nowIso),
    readInvocationPendingSessions(reader, query.invocationSourceKey),
    loadPendingInvocationTemplates(
      reader,
      query.invocationSourceKey,
      query.invocationTemplateSourceKey,
      "",
      PENDING_TEMPLATE_PROBE_LIMIT,
      query.identity
    ),
  ]);
  const base = foldOutboxGroups(groups, SyncLaneRemainderBasis.Counted);
  let pendingPayloadBytes = 0;
  for (const row of groups) {
    if (asOutboxStatus(row.status) === OutboxStatus.Pending) {
      pendingPayloadBytes = toCount(row.bytes);
    }
  }
  return {
    ...base,
    pendingSessions: toCount(sessions[0]?.n),
    pendingParts: base.pending,
    pendingPayloadBytes,
    pendingTemplateSessions: templates.length,
    pendingTemplateSessionsTruncated:
      templates.length >= PENDING_TEMPLATE_PROBE_LIMIT,
  };
}

async function readComponentInventoryCounts(
  reader: DesktopPrismaReader,
  componentSourceKey: string | null,
  cursorsBySourceKey: Record<string, DurableCursorRow>
): Promise<ComponentInventoryBurndownCounts> {
  if (componentSourceKey === null) {
    return {
      rowsRemaining: null,
      deadLetteredCount: 0,
      remainderBasis: SyncLaneRemainderBasis.Unqueried,
    };
  }
  const cursor = cursorsBySourceKey[componentSourceKey];
  const rows = await readComponentRowsRemaining(
    reader,
    cursor?.observedTopUpdatedAt ?? "",
    cursor?.observedIdsAtTopUpdatedAt[0] ?? ""
  );
  return {
    rowsRemaining: toCount(rows[0]?.n),
    deadLetteredCount: cursor?.deadLetteredIds.length ?? 0,
    remainderBasis: SyncLaneRemainderBasis.Counted,
  };
}

export function createSyncBurndownReaders(
  prisma: DesktopPrisma
): SyncBurndownReaders {
  return {
    readSyncBurndown(
      query: SyncBurndownQuery
    ): Promise<SyncBurndownStoreSample> {
      const cursorKeys = [query.sessionSourceKey, query.componentSourceKey]
        .filter((key): key is string => key !== null)
        .filter((key) => key.length > 0);
      return prisma.read((client) =>
        client.$transaction(async (tx) => {
          const sessionSourceKey = query.sessionSourceKey;
          const [
            sessionGroups,
            sessionParkedRows,
            invocationCounts,
            transcriptGroups,
            transcriptBytes,
            strandedIdleTranscripts,
            cursorRows,
          ] = await Promise.all([
            sessionSourceKey === null
              ? Promise.resolve<OutboxStatusGroupRow[]>([])
              : readSessionOutbox(tx, sessionSourceKey, query.nowIso),
            sessionSourceKey === null
              ? Promise.resolve<CountRow[]>([])
              : readSessionParked(tx, sessionSourceKey),
            readInvocationCounts(tx, query),
            readTranscriptGroups(tx),
            readTranscriptBytes(tx),
            readStrandedIdleTranscripts(tx, query.transcriptComputeTargetId),
            cursorKeys.length === 0
              ? Promise.resolve<SyncStateRow[]>([])
              : readCursors(tx, cursorKeys),
          ]);
          const cursorsBySourceKey: Record<string, DurableCursorRow> =
            Object.create(null);
          for (const row of cursorRows) {
            cursorsBySourceKey[row.source_key] = {
              sourceKey: row.source_key,
              observedTopUpdatedAt: row.observed_top_updated_at,
              observedIdsAtTopUpdatedAt: parseIdArray(
                row.observed_ids_at_top_updated_at
              ),
              deadLetteredIds: parseIdArray(row.dead_lettered_ids),
              updatedAt: row.updated_at,
              dataRevision: toCount(row.data_revision),
            };
          }
          const componentInventory = await readComponentInventoryCounts(
            tx,
            query.componentSourceKey,
            cursorsBySourceKey
          );
          return {
            sessionOutbox: {
              ...foldOutboxGroups(
                sessionGroups,
                sessionSourceKey === null
                  ? SyncLaneRemainderBasis.Unqueried
                  : SyncLaneRemainderBasis.Counted
              ),
              parkedPending: toCount(sessionParkedRows[0]?.n),
            },
            invocationOutbox: invocationCounts,
            transcript: foldTranscriptGroups(
              transcriptGroups,
              transcriptBytes,
              strandedIdleTranscripts
            ),
            componentInventory,
            cursorsBySourceKey,
          };
        })
      );
    },
  };
}
