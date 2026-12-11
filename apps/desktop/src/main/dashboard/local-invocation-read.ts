import { normalizeComponentKey } from "@repo/api/src/types/agent-component-analytics";
import {
  AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS,
  type AgentComponentInvocationAnchor,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionSource,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  type AgentComponentInvocationReadPage,
  type AgentComponentInvocationReadRow,
  AgentComponentInvocationRelationship,
  agentComponentInvocationContractVersion,
} from "@repo/api/src/types/agent-component-invocation";
import type { AgentComponentInvocationAncestry } from "@repo/api/src/types/agent-component-invocation-ancestry";
import { invocationDurationFields } from "@repo/api/src/types/agent-component-invocation-duration";
import { agentComponentInvocationFindingsFields } from "@repo/api/src/types/agent-component-invocation-findings";
import {
  type AgentComponentInvocationTelemetrySource,
  agentComponentInvocationTelemetryFields,
} from "@repo/api/src/types/agent-component-invocation-telemetry";
import { definitionRepositoryFields } from "../database/component-invocation-sync-item.js";
import { numberOrZero as toNumber } from "../database/db-helpers.js";
import type { DbHostPrisma } from "../database/prisma-client.js";
import { loadLocalInvocationAncestries } from "./local-invocation-ancestry.js";
import type { LocalInvocationReadCursor } from "./local-invocation-read-cursor.js";
import {
  decodeLocalInvocationReadCursor,
  encodeLocalInvocationReadCursor,
  localInvocationReadCursorSql,
} from "./local-invocation-read-cursor.js";

type InvocationReadPrisma = Pick<DbHostPrisma, "client">;

export type LocalInvocationReadDbRow = {
  id: string;
  session_id: string;
  external_invocation_id: string;
  child_session_id: string | null;
  component_kind: string;
  component_key: string;
  raw_name: string | null;
  normalized_name: string | null;
  relationship: string;
  invoked_at: string | null;
  durationMs?: bigint | number | null;
  sequence: bigint | number;
  anchor_kind: string;
  anchor_value: string;
  provider_tool_use_id: string | null;
  attribution_status: string;
  evidence_class: string;
  attribution_source: string | null;
  evidence_pointer: string | Record<string, unknown> | null;
  definition_hash: string | null;
  normalizer_contract_version: bigint | number | null;
  local_component_version_id: string | null;
  repository_full_name: string | null;
  model: string | null;
  input_tokens: bigint | number | null;
  output_tokens: bigint | number | null;
  cache_read_tokens: bigint | number | null;
  cache_write_tokens: bigint | number | null;
  estimated_cost: number | null;
  footprint_tokens: bigint | number | null;
  usage_measurement: string | null;
  succeeded: boolean | number | null;
  findings_emitted?: bigint | number | null;
  findings_invalidated?: bigint | number | null;
  findings_disposition?: string | null;
};

type LocalInvocationStatusCounts = {
  total: bigint | number | null;
  unmatched_count: bigint | number | null;
  ambiguous_count: bigint | number | null;
};

type LocalInvocationIdentitySql = {
  clause: string;
  params: string[];
};

export async function readAgentComponentInvocationPage(
  prisma: InvocationReadPrisma,
  kind: string,
  normalizedKey: string,
  inventoryIds: string[],
  cursor?: string | null
): Promise<AgentComponentInvocationReadPage | undefined> {
  const position = resolveLocalInvocationReadCursor(cursor);
  const rawKeyRows = await prisma.client.$queryRawUnsafe<
    { component_key: string }[]
  >(
    `SELECT DISTINCT component_key
       FROM agent_component_invocations
      WHERE local_component_id IS NULL AND component_kind = ?`,
    kind
  );
  const fallbackKeys = rawKeyRows
    .map((row) => row.component_key)
    .filter((key) => normalizeComponentKey(key) === normalizedKey);
  const identity = localInvocationIdentitySql(inventoryIds, kind, fallbackKeys);
  if (identity.clause === "1 = 0") {
    return undefined;
  }

  const pageSql =
    position === null
      ? { clause: identity.clause, params: [...identity.params] }
      : localInvocationPageSql(identity, position);

  const [windowRows, countRows] = await Promise.all([
    prisma.client.$queryRawUnsafe<LocalInvocationReadDbRow[]>(
      `SELECT ${LOCAL_INVOCATION_READ_COLUMNS}
         FROM agent_component_invocations
        WHERE ${pageSql.clause}
        ORDER BY invoked_at IS NULL ASC, invoked_at DESC, session_id ASC,
                 sequence ASC, external_invocation_id ASC, id ASC
        LIMIT ${AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS + 1}`,
      ...pageSql.params
    ),
    prisma.client.$queryRawUnsafe<LocalInvocationStatusCounts[]>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN attribution_status = ? THEN 1 ELSE 0 END)
                AS unmatched_count,
              SUM(CASE WHEN attribution_status = ? THEN 1 ELSE 0 END)
                AS ambiguous_count
         FROM agent_component_invocations
        WHERE ${identity.clause}`,
      AgentComponentInvocationAttributionStatus.Unmatched,
      AgentComponentInvocationAttributionStatus.Ambiguous,
      ...identity.params
    ),
  ]);
  const hasMore = windowRows.length > AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS;
  const rows = hasMore
    ? windowRows.slice(0, AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS)
    : windowRows;
  const counts = countRows[0];
  const total = toNumber(counts?.total);
  if (total === 0 && rows.length === 0) {
    return undefined;
  }
  const ancestryByRowId = await loadLocalInvocationAncestries(prisma, rows);
  const lastOnPage = rows.at(-1);
  const nextCursor =
    hasMore && lastOnPage
      ? encodeLocalInvocationReadCursor({
          invokedAt: lastOnPage.invoked_at,
          sessionId: lastOnPage.session_id,
          sequence: toNumber(lastOnPage.sequence),
          externalInvocationId: lastOnPage.external_invocation_id,
        })
      : undefined;
  return {
    items: rows.map((row) => toLocalInvocationReadRow(row, ancestryByRowId)),
    total,
    hasMore,
    unmatchedCount: toNumber(counts?.unmatched_count),
    ambiguousCount: toNumber(counts?.ambiguous_count),
    ...(nextCursor === undefined ? {} : { nextCursor }),
  };
}

function localInvocationIdentitySql(
  inventoryIds: string[],
  kind: string,
  fallbackKeys: string[]
): LocalInvocationIdentitySql {
  const clauses: string[] = [];
  const params: string[] = [];
  if (inventoryIds.length > 0) {
    clauses.push(
      `local_component_id IN (${inventoryIds.map(() => "?").join(", ")})`
    );
    params.push(...inventoryIds);
  }
  if (fallbackKeys.length > 0) {
    clauses.push(
      `(local_component_id IS NULL AND component_kind = ? AND component_key IN (${fallbackKeys
        .map(() => "?")
        .join(", ")}))`
    );
    params.push(kind, ...fallbackKeys);
  }
  return clauses.length === 0
    ? { clause: "1 = 0", params: [] }
    : { clause: `(${clauses.join(" OR ")})`, params };
}

export function toLocalInvocationReadRow(
  row: LocalInvocationReadDbRow,
  ancestryByRowId: ReadonlyMap<string, AgentComponentInvocationAncestry>
): AgentComponentInvocationReadRow {
  const ancestry = ancestryByRowId.get(row.id);
  const pointer = parseLocalInvocationEvidencePointer(row.evidence_pointer);
  const externalAgentId = localInvocationPointerString(
    pointer,
    "externalAgentId"
  );
  const parentExternalInvocationId = localInvocationPointerString(
    pointer,
    "parentExternalInvocationId"
  );
  const transcriptFileId = localInvocationPointerString(
    pointer,
    "transcriptFileId"
  );
  const sourcePath = localInvocationPointerString(pointer, "sourcePath");
  const sourceModifiedAt = localInvocationPointerString(
    pointer,
    "sourceModifiedAt"
  );
  const capturedAt = localInvocationPointerString(pointer, "capturedAt");
  const normalizerContractVersion = agentComponentInvocationContractVersion(
    row.normalizer_contract_version
  );
  return {
    id: row.id,
    externalInvocationId: row.external_invocation_id,
    sessionId: row.session_id,
    externalSessionId: row.session_id,
    sourceSessionId: row.session_id,
    ...(row.child_session_id === null
      ? {}
      : { childSessionId: row.child_session_id }),
    ...(parentExternalInvocationId === undefined
      ? {}
      : { parentExternalInvocationId }),
    ...(externalAgentId === undefined ? {} : { externalAgentId }),
    kind: localInvocationContractValue(
      row.component_kind,
      AgentComponentInvocationKind,
      "kind"
    ),
    componentKey: row.component_key,
    ...(row.raw_name === null ? {} : { rawName: row.raw_name }),
    ...(row.normalized_name === null
      ? {}
      : { normalizedName: row.normalized_name }),
    relationship: localInvocationContractValue(
      row.relationship,
      AgentComponentInvocationRelationship,
      "relationship"
    ),
    invokedAt: row.invoked_at,
    ...invocationDurationFields(row.durationMs),
    sequence: toNumber(row.sequence),
    anchor: localInvocationReadAnchor(row, externalAgentId, transcriptFileId),
    ...(row.provider_tool_use_id === null
      ? {}
      : { providerInvocationId: row.provider_tool_use_id }),
    status: localInvocationContractValue(
      row.attribution_status,
      AgentComponentInvocationAttributionStatus,
      "status"
    ),
    evidenceClass: localInvocationContractValue(
      row.evidence_class,
      AgentComponentInvocationEvidenceClass,
      "evidenceClass"
    ),
    ...localInvocationAttributionSource(row.attribution_source),
    ...(row.definition_hash === null
      ? {}
      : { definitionHash: row.definition_hash }),
    ...(normalizerContractVersion === undefined
      ? {}
      : { normalizerContractVersion }),
    ...(row.local_component_version_id === null
      ? {}
      : { definitionVersionId: row.local_component_version_id }),
    ...(sourcePath === undefined ? {} : { sourcePath }),
    ...(sourceModifiedAt === undefined ? {} : { sourceModifiedAt }),
    ...(capturedAt === undefined ? {} : { capturedAt }),
    ...localInvocationRepositoryFields(row, pointer),
    ...(ancestry === undefined ? {} : { ancestry }),
    ...agentComponentInvocationFindingsFields(
      localInvocationFindingsSource(row)
    ),
    ...agentComponentInvocationTelemetryFields(
      localInvocationTelemetrySource(row)
    ),
  };
}

function localInvocationTelemetrySource(
  row: LocalInvocationReadDbRow
): AgentComponentInvocationTelemetrySource {
  return {
    kind: row.component_kind,
    model: row.model,
    inputTokens: localInvocationBigInt(row.input_tokens),
    outputTokens: localInvocationBigInt(row.output_tokens),
    cacheReadTokens: localInvocationBigInt(row.cache_read_tokens),
    cacheWriteTokens: localInvocationBigInt(row.cache_write_tokens),
    estimatedCost: row.estimated_cost,
    footprintTokens: localInvocationBigInt(row.footprint_tokens),
    usageMeasurement: row.usage_measurement,
    succeeded: localInvocationSucceeded(row.succeeded),
  };
}

function localInvocationBigInt(value: bigint | number | null): number | null {
  if (value === null) {
    return null;
  }
  return typeof value === "bigint" ? Number(value) : value;
}

function localInvocationSucceeded(
  value: boolean | number | null
): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }
  if (value === 1 || value === 0) {
    return value === 1;
  }
  return null;
}

function localInvocationFindingsSource(
  row: Pick<
    LocalInvocationReadDbRow,
    "findings_emitted" | "findings_invalidated" | "findings_disposition"
  >
): {
  funnel: { findingsEmitted: number; findingsInvalidated: number } | null;
  disposition: unknown;
} {
  const findingsEmitted = localInvocationFindingsCount(row.findings_emitted);
  const findingsInvalidated = localInvocationFindingsCount(
    row.findings_invalidated
  );
  const disposition = row.findings_disposition;
  if (findingsEmitted === undefined || findingsInvalidated === undefined) {
    return { funnel: null, disposition };
  }
  return { funnel: { findingsEmitted, findingsInvalidated }, disposition };
}

function localInvocationFindingsCount(
  value: bigint | number | null | undefined
): number | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  return typeof value === "bigint" ? Number(value) : value;
}

function localInvocationReadAnchor(
  row: Pick<
    LocalInvocationReadDbRow,
    "anchor_kind" | "anchor_value" | "provider_tool_use_id"
  >,
  externalAgentId: string | undefined,
  transcriptFileId: string | undefined
): AgentComponentInvocationAnchor {
  switch (row.anchor_kind) {
    case AgentComponentInvocationAnchorKind.Event:
      return {
        kind: AgentComponentInvocationAnchorKind.Event,
        eventId: row.anchor_value,
        ...(row.provider_tool_use_id === null
          ? {}
          : { providerToolUseId: row.provider_tool_use_id }),
      };
    case AgentComponentInvocationAnchorKind.Agent:
      return {
        kind: AgentComponentInvocationAnchorKind.Agent,
        agentId: row.anchor_value,
        ...(externalAgentId === undefined ? {} : { externalAgentId }),
        ...(transcriptFileId === undefined ? {} : { transcriptFileId }),
      };
    case AgentComponentInvocationAnchorKind.UserTurn:
      return {
        kind: AgentComponentInvocationAnchorKind.UserTurn,
        userTurnId: row.anchor_value,
      };
    case AgentComponentInvocationAnchorKind.Timestamp:
      return {
        kind: AgentComponentInvocationAnchorKind.Timestamp,
        ...parseLocalTimestampAnchor(row.anchor_value),
      };
    case AgentComponentInvocationAnchorKind.Session:
      return { kind: AgentComponentInvocationAnchorKind.Session };
    default:
      throw new Error(
        `Invalid persisted local invocation anchor kind: ${row.anchor_kind}`
      );
  }
}

function parseLocalTimestampAnchor(value: string): {
  timestamp: string;
  ordinal: number;
} {
  try {
    const parsed = JSON.parse(value) as {
      timestamp?: unknown;
      ordinal?: unknown;
    };
    if (
      typeof parsed.timestamp === "string" &&
      typeof parsed.ordinal === "number"
    ) {
      return { timestamp: parsed.timestamp, ordinal: parsed.ordinal };
    }
  } catch {}
  return { timestamp: value, ordinal: 0 };
}

function parseLocalInvocationEvidencePointer(
  value: LocalInvocationReadDbRow["evidence_pointer"]
): Record<string, unknown> | null {
  if (value === null) {
    return null;
  }
  if (typeof value === "object") {
    return Array.isArray(value) ? null : value;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function localInvocationPointerString(
  pointer: Record<string, unknown> | null,
  key: string
): string | undefined {
  const value = pointer?.[key];
  return typeof value === "string" ? value : undefined;
}

function localInvocationContractValue<T extends string>(
  value: string,
  contract: Record<string, T>,
  field: string
): T {
  const matched = Object.values(contract).find(
    (candidate) => candidate === value
  );
  if (matched === undefined) {
    throw new Error(`Invalid persisted local invocation ${field}: ${value}`);
  }
  return matched;
}

function resolveLocalInvocationReadCursor(
  raw: string | null | undefined
): LocalInvocationReadCursor | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const position = decodeLocalInvocationReadCursor(raw);
  if (position === null) {
    throw new Error("Invalid local invocation read cursor");
  }
  return position;
}

function localInvocationPageSql(
  identity: LocalInvocationIdentitySql,
  position: LocalInvocationReadCursor
): { clause: string; params: (string | number)[] } {
  const after = localInvocationReadCursorSql(position);
  return {
    clause: `${identity.clause} AND ${after.clause}`,
    params: [...identity.params, ...after.params],
  };
}

export const LOCAL_INVOCATION_READ_COLUMNS = `id, session_id, external_invocation_id, child_session_id,
       component_kind, component_key, raw_name, normalized_name,
       relationship, invoked_at, duration_ms AS durationMs, sequence, anchor_kind, anchor_value,
       provider_tool_use_id, attribution_status, evidence_class,
       attribution_source,
       evidence_pointer, definition_hash, normalizer_contract_version,
       local_component_version_id, repository_full_name,
       model, input_tokens, output_tokens, cache_read_tokens,
       cache_write_tokens, estimated_cost, footprint_tokens,
       usage_measurement, succeeded,
       findings_emitted, findings_invalidated, findings_disposition`;

function localInvocationAttributionSource(value: string | null | undefined): {
  attributionSource?: AgentComponentInvocationAttributionSource;
} {
  if (value === null || value === undefined) {
    return {};
  }
  return {
    attributionSource: localInvocationContractValue(
      value,
      AgentComponentInvocationAttributionSource,
      "attributionSource"
    ),
  };
}

function localInvocationRepositoryFields(
  row: LocalInvocationReadDbRow,
  pointer: Record<string, unknown> | null
): Partial<AgentComponentInvocationReadRow> {
  const definitionRepository = definitionRepositoryFields(
    row.evidence_class,
    pointer
  );
  if (definitionRepository) {
    return definitionRepository;
  }
  return row.repository_full_name === null
    ? {}
    : { repositoryFullName: row.repository_full_name };
}
