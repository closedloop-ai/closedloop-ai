import { isSessionOwnerBasis } from "@repo/api/src/types/session-owner-basis";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import { prepareAgentSessionPayload } from "../agent-sync/agent-session-sync-payload.js";
import type { SyncedSessionLoadOptions } from "../agent-sync/agent-session-sync-source.js";
import { resolveBillingModeForRow } from "../agent-sync/agent-session-token-cost-resolution.js";
import { parseJsonObjectText } from "../agent-sync/agent-sync-json-text.js";
import { EVENT_INSERT_PARAM_CAP } from "./db-constants.js";
import { localTimeZone } from "./db-helpers.js";
import type { SqliteSessionRow } from "./db-row-types.js";
import { priorityColumnSql } from "./priority-upload-marker.js";
import type { DesktopPrisma, DesktopPrismaReader } from "./prisma-client.js";
import { parseSessionDefinitionWrites } from "./session-definition-writes.js";
import { selectRowsByIds } from "./session-detail-mappers.js";
import { sessionMetadataSelectExpression } from "./session-metadata-projection.js";

export function selectSessionRows(
  reader: DesktopPrismaReader,
  ids: string[],
  options?: SessionRowSelectOptions
): Promise<SqliteSessionRow[]> {
  const metadataColumn = sessionRowMetadataColumn(options);
  return selectRowsByIds<SqliteSessionRow>(
    reader,
    `
      SELECT
        id,
        name,
        name_override,
        ${priorityColumnSql(null, options?.priorityProjection)} AS priority,
        status,
        cwd,
        repo_full_name,
        model,
        started_at,
        updated_at,
        last_activity_at,
        ended_at,
        awaiting_input_since,
        ends_with_error,
        ${metadataColumn} AS metadata,
        harness,
        billing_mode,
        user_id,
        organization_id,
        owner_basis,
        definition_write_hashes,
        cost_usd_estimated,
        -- ISS-7229: Claude's own reported total, rolled up from the OTel capture
        -- table. Projected here so the sync payload can carry it; NULL for a
        -- session with no captured cost events.
        authoritative_cost_usd,
        cost_currency,
        cost_source,
        data_revision,
        created_at
      FROM sessions
      WHERE id IN (__IDS__)
    `,
    ids
  );
}

export async function findSqliteExistingSessionIds(
  prisma: DesktopPrisma,
  ids: string[]
): Promise<string[]> {
  if (ids.length === 0) {
    return [];
  }
  const present: string[] = [];
  for (let start = 0; start < ids.length; start += EVENT_INSERT_PARAM_CAP) {
    const chunk = ids.slice(start, start + EVENT_INSERT_PARAM_CAP);
    const rows = await prisma.read((reader) =>
      selectRowsByIds<{ id: string }>(
        reader,
        "SELECT id FROM sessions WHERE id IN (__IDS__)",
        chunk
      )
    );
    for (const row of rows) {
      present.push(row.id);
    }
  }
  return present;
}

export async function findSqliteLocallyOversizedSessions(
  prisma: DesktopPrisma,
  ids: string[],
  maxBytes: number
): Promise<{ id: string; payloadBytes: number }[]> {
  if (ids.length === 0) {
    return [];
  }

  const sessionRows = await prisma.read((reader) =>
    selectSessionRows(reader, ids, { omitPreviewStrippedMetadata: true })
  );
  const sessionsById = new Map(sessionRows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = sessionsById.get(id);
    if (!row) {
      return [];
    }
    const prepared = prepareAgentSessionPayload(
      buildMinimalSyncSession(row),
      maxBytes
    );
    return prepared.kind === "dead-letter"
      ? [{ id, payloadBytes: prepared.payloadBytes }]
      : [];
  });
}

export function sqliteFlagToNullableBoolean(
  value: number | null
): boolean | null {
  return value == null ? null : value === 1;
}

export function toSyncedSessionHead(
  row: SqliteSessionRow
): Pick<
  SyncedAgentSession,
  | "createdAt"
  | "externalSessionId"
  | "name"
  | "nameOverride"
  | "ownerBasis"
  | "priority"
  | "status"
> {
  return {
    externalSessionId: row.id,
    name: row.name,
    ...(row.name_override ? { nameOverride: row.name_override } : {}),
    priority: row.priority,
    status: row.status,
    ...(row.created_at ? { createdAt: row.created_at } : {}),
    ...(isSessionOwnerBasis(row.owner_basis)
      ? { ownerBasis: row.owner_basis }
      : {}),
  };
}

export function buildMinimalSyncSession(
  row: SqliteSessionRow
): SyncedAgentSession {
  const metadata = parseJsonObjectText(row.metadata);
  return {
    ...toSyncedSessionSyncHead(row),
    harness: row.harness,
    billingMode: resolveBillingModeForRow(row),
    cwd: row.cwd,
    model: row.model,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at,
    awaitingInputSince: row.awaiting_input_since,
    endsWithError: sqliteFlagToNullableBoolean(row.ends_with_error),
    metadata,
    ...(row.user_id ? { userId: row.user_id } : {}),
    ...(row.organization_id ? { organizationId: row.organization_id } : {}),
    deviceTimeZone: localTimeZone(),
    dataRevision: row.data_revision,
    agents: [],
    events: [],
    tokenUsageByModel: [],
  };
}

type SessionRowSelectOptions = Pick<
  SyncedSessionLoadOptions,
  "omitPreviewStrippedMetadata" | "priorityProjection"
> & {
  omitMetadata?: boolean;
  diffStatsOnly?: boolean;
};

function sessionRowMetadataColumn(options?: SessionRowSelectOptions): string {
  if (options?.omitMetadata) {
    return "NULL";
  }
  if (options?.diffStatsOnly) {
    return `CASE WHEN json_valid(metadata)
      THEN (
        SELECT CASE WHEN type IN ('object', 'array')
          THEN json_object('diffStats', json(value))
          ELSE json_object('diffStats', value) END
        FROM json_each(metadata)
        WHERE key = 'diffStats'
        ORDER BY id DESC LIMIT 1
      )
      ELSE NULL END`;
  }
  return sessionMetadataSelectExpression(
    options?.omitPreviewStrippedMetadata === true
  );
}

export function toSyncedSessionSyncHead(
  row: SqliteSessionRow
): ReturnType<typeof toSyncedSessionHead> &
  Pick<SyncedAgentSession, "definitionWriteHashes" | "definitionWriteTimes"> {
  return {
    ...toSyncedSessionHead(row),
    ...parseSessionDefinitionWrites(row.definition_write_hashes),
  };
}
