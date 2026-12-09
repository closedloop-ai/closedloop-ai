import { invocationDurationFields } from "@repo/api/src/types/agent-component-invocation-duration";
import "server-only";

import type { SourceOccurrence } from "@repo/api/src/types/agent-component";
import { normalizeSourceOccurrenceType } from "@repo/api/src/types/agent-component";
import {
  type AgentComponentFindingsStoredFunnel,
  storedAgentComponentFindingsFunnel,
} from "@repo/api/src/types/agent-component-findings-funnel";
import type {
  AgentComponentInvocationAnchor,
  AgentComponentInvocationReadPage,
  AgentComponentInvocationReadRow,
} from "@repo/api/src/types/agent-component-invocation";
import {
  AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionSource,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
  normalizeAgentComponentInvocationKey,
} from "@repo/api/src/types/agent-component-invocation";
import type { AgentComponentInvocationAncestry } from "@repo/api/src/types/agent-component-invocation-ancestry";
import { agentComponentInvocationFindingsFields } from "@repo/api/src/types/agent-component-invocation-findings";
import {
  type AgentComponentInvocationTelemetrySource,
  agentComponentInvocationTelemetryFields,
} from "@repo/api/src/types/agent-component-invocation-telemetry";
import type { Prisma, withDb } from "@repo/database";
import type { InvocationReadCursor } from "../invocation-read-cursor";
import {
  decodeInvocationReadCursor,
  encodeInvocationReadCursor,
  invocationReadCursorWhere,
} from "../invocation-read-cursor";
import { loadInvocationAncestries } from "./invocation-ancestry";

type InvocationReadInput = {
  organizationId: string;
  kind: string;
  key: string;
  inventoryIds: string[];
  cursor?: string | null;
};

type InvocationReadDbRow = Prisma.AgentComponentInvocationGetPayload<{
  select: typeof INVOCATION_READ_SELECT;
}> &
  InvocationFindingsColumns;

type InvocationFindingsColumns = {
  findingsEmitted?: bigint | number | null;
  findingsInvalidated?: bigint | number | null;
  findingsDisposition?: string | null;
};

export type InvocationSourceOccurrenceDbRow =
  Prisma.SourceOccurrenceGetPayload<{
    select: typeof INVOCATION_SOURCE_OCCURRENCE_SELECT;
  }>;

export async function loadAgentComponentInvocationReadPage(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  input: InvocationReadInput
): Promise<AgentComponentInvocationReadPage> {
  const where = invocationReadWhere(input);
  const cursor = resolveInvocationReadCursor(input.cursor);
  const pageWhere =
    cursor === null
      ? where
      : { AND: [where, invocationReadCursorWhere(cursor)] };
  const [windowRows, statusCounts] = await Promise.all([
    db.agentComponentInvocation.findMany({
      where: pageWhere,
      select: INVOCATION_READ_SELECT,
      orderBy: [
        { invokedAt: { sort: "desc", nulls: "last" } },
        { generationId: "asc" },
        { sequence: "asc" },
        { externalInvocationId: "asc" },
        { id: "asc" },
      ],
      take: AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS + 1,
    }),
    db.agentComponentInvocation.groupBy({
      by: ["attributionStatus"],
      where,
      _count: { _all: true },
    }),
  ]);
  const hasMore = windowRows.length > AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS;
  const rows = hasMore
    ? windowRows.slice(0, AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS)
    : windowRows;
  const lastOnPage = rows.at(-1);
  const nextCursor =
    hasMore && lastOnPage
      ? encodeInvocationReadCursor({
          invokedAtMs: lastOnPage.invokedAt?.getTime() ?? null,
          generationId: lastOnPage.generationId,
          sequence: lastOnPage.sequence,
          externalInvocationId: lastOnPage.externalInvocationId,
        })
      : null;
  const countByStatus = new Map(
    statusCounts.map((group) => [group.attributionStatus, group._count._all])
  );
  const total = statusCounts.reduce(
    (count, group) => count + group._count._all,
    0
  );
  const sourceOccurrenceIds = Array.from(
    new Set(
      rows.flatMap((row) =>
        row.sourceOccurrenceId === null ? [] : [row.sourceOccurrenceId]
      )
    )
  );
  const sourceOccurrences =
    sourceOccurrenceIds.length === 0
      ? []
      : await db.sourceOccurrence.findMany({
          where: {
            organizationId: input.organizationId,
            id: { in: sourceOccurrenceIds },
          },
          select: INVOCATION_SOURCE_OCCURRENCE_SELECT,
        });
  const sourceOccurrenceById = new Map(
    sourceOccurrences.map((occurrence) => [occurrence.id, occurrence])
  );
  const ancestryByRowId = await loadInvocationAncestries(db, rows);
  return {
    items: rows.map((row) =>
      toInvocationReadRow(row, sourceOccurrenceById, ancestryByRowId)
    ),
    total,
    hasMore,
    ...(nextCursor === null ? {} : { nextCursor }),
    unmatchedCount:
      countByStatus.get(AgentComponentInvocationAttributionStatus.Unmatched) ??
      0,
    ambiguousCount:
      countByStatus.get(AgentComponentInvocationAttributionStatus.Ambiguous) ??
      0,
  };
}

function invocationReadWhere(
  input: InvocationReadInput
): Prisma.AgentComponentInvocationWhereInput {
  const fallback = {
    agentComponentId: null,
    componentKind: input.kind,
    componentKeyNormalized: normalizeAgentComponentInvocationKey(input.key),
  };
  return {
    generation: {
      activeAt: { not: null },
      completedAt: { not: null },
      session: { artifact: { organizationId: input.organizationId } },
    },
    OR:
      input.inventoryIds.length === 0
        ? [fallback]
        : [{ agentComponentId: { in: input.inventoryIds } }, fallback],
  };
}

export function toInvocationReadRow(
  row: InvocationReadDbRow,
  sourceOccurrenceById: ReadonlyMap<string, InvocationSourceOccurrenceDbRow>,
  ancestryByRowId: ReadonlyMap<string, AgentComponentInvocationAncestry>
): AgentComponentInvocationReadRow {
  const ancestry = ancestryByRowId.get(row.id);
  const sourceOccurrence = row.sourceOccurrenceId
    ? sourceOccurrenceById.get(row.sourceOccurrenceId)
    : undefined;
  return {
    id: row.id,
    externalInvocationId: row.externalInvocationId,
    sessionId: row.generation.agentSessionId,
    externalSessionId: row.generation.session.externalSessionId,
    sourceSessionId: row.sourceSessionId,
    ...(row.childSessionId === null
      ? {}
      : { childSessionId: row.childSessionId }),
    ...(row.parentExternalInvocationId === null
      ? {}
      : { parentExternalInvocationId: row.parentExternalInvocationId }),
    ...(row.externalAgentId === null
      ? {}
      : { externalAgentId: row.externalAgentId }),
    kind: invocationContractValue(
      row.componentKind,
      AgentComponentInvocationKind,
      "kind"
    ),
    componentKey: row.componentKey,
    ...(row.rawName === null ? {} : { rawName: row.rawName }),
    ...(row.normalizedName === null
      ? {}
      : { normalizedName: row.normalizedName }),
    relationship: invocationContractValue(
      row.relationship,
      AgentComponentInvocationRelationship,
      "relationship"
    ),
    invokedAt: row.invokedAt?.toISOString() ?? null,
    sequence: row.sequence,
    anchor: invocationReadAnchor(row.anchor),
    ...(row.providerInvocationId === null
      ? {}
      : { providerInvocationId: row.providerInvocationId }),
    status: invocationContractValue(
      row.attributionStatus,
      AgentComponentInvocationAttributionStatus,
      "status"
    ),
    evidenceClass: invocationContractValue(
      row.evidenceClass,
      AgentComponentInvocationEvidenceClass,
      "evidenceClass"
    ),
    ...invocationReadAttributionSource(row.attributionSource),
    ...invocationReadDefinitionProvenance(row, sourceOccurrence),
    ...(ancestry === undefined ? {} : { ancestry }),
    ...agentComponentInvocationFindingsFields(invocationFindingsSource(row)),
    ...agentComponentInvocationTelemetryFields(invocationTelemetrySource(row)),
    ...invocationDurationFields(row.durationMs),
  };
}

function invocationTelemetrySource(
  row: InvocationReadDbRow
): AgentComponentInvocationTelemetrySource {
  return {
    kind: row.componentKind,
    model: row.model,
    inputTokens: invocationReadBigInt(row.inputTokens),
    outputTokens: invocationReadBigInt(row.outputTokens),
    cacheReadTokens: invocationReadBigInt(row.cacheReadTokens),
    cacheWriteTokens: invocationReadBigInt(row.cacheWriteTokens),
    estimatedCost: invocationReadDecimal(row.estimatedCost),
    footprintTokens: invocationReadBigInt(row.footprintTokens),
    usageMeasurement: row.usageMeasurement,
    succeeded: row.succeeded,
  };
}

function invocationReadBigInt(value: bigint | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function invocationReadDecimal(
  value: { toNumber: () => number } | null | undefined
): number | null {
  return value === null || value === undefined ? null : value.toNumber();
}

function invocationFindingsSource(row: InvocationFindingsColumns): {
  funnel: AgentComponentFindingsStoredFunnel | null;
  disposition: unknown;
} {
  return {
    funnel: storedAgentComponentFindingsFunnel(
      row.findingsEmitted,
      row.findingsInvalidated
    ),
    disposition: row.findingsDisposition,
  };
}

function invocationSourceOccurrence(
  row: InvocationSourceOccurrenceDbRow
): SourceOccurrence {
  return {
    occurrenceType: normalizeSourceOccurrenceType(row.occurrenceType),
    accessState: row.accessState,
    repoFullName: row.repoFullName,
    repoPath: row.repoPath,
    repoCommit: row.repoCommit,
    computeTargetId: row.computeTargetId,
    localPath: row.localPath,
    packId: row.packId,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
  };
}

function invocationContractValue<T extends string>(
  value: string,
  contract: Record<string, T>,
  field: string
): T {
  const matched = Object.values(contract).find(
    (candidate) => candidate === value
  );
  if (matched === undefined) {
    throw new Error(`Invalid persisted invocation ${field}: ${value}`);
  }
  return matched;
}

function invocationReadAnchor(
  value: Prisma.JsonValue
): AgentComponentInvocationAnchor {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid persisted invocation anchor");
  }
  const record = value as Record<string, Prisma.JsonValue>;
  switch (record.kind) {
    case AgentComponentInvocationAnchorKind.Event:
      return {
        kind: AgentComponentInvocationAnchorKind.Event,
        eventId: requiredAnchorString(record.eventId),
        ...(typeof record.providerToolUseId === "string"
          ? { providerToolUseId: record.providerToolUseId }
          : {}),
      };
    case AgentComponentInvocationAnchorKind.Agent:
      return {
        kind: AgentComponentInvocationAnchorKind.Agent,
        agentId: requiredAnchorString(record.agentId),
        ...(typeof record.externalAgentId === "string"
          ? { externalAgentId: record.externalAgentId }
          : {}),
        ...(typeof record.transcriptFileId === "string"
          ? { transcriptFileId: record.transcriptFileId }
          : {}),
      };
    case AgentComponentInvocationAnchorKind.UserTurn:
      return {
        kind: AgentComponentInvocationAnchorKind.UserTurn,
        userTurnId: requiredAnchorString(record.userTurnId),
      };
    case AgentComponentInvocationAnchorKind.Timestamp:
      return {
        kind: AgentComponentInvocationAnchorKind.Timestamp,
        timestamp: requiredAnchorString(record.timestamp),
        ordinal: requiredAnchorNumber(record.ordinal),
      };
    case AgentComponentInvocationAnchorKind.Session:
      return { kind: AgentComponentInvocationAnchorKind.Session };
    default:
      throw new Error("Invalid persisted invocation anchor kind");
  }
}

function requiredAnchorString(value: Prisma.JsonValue | undefined): string {
  if (typeof value !== "string") {
    throw new Error("Invalid persisted invocation anchor string");
  }
  return value;
}

function requiredAnchorNumber(value: Prisma.JsonValue | undefined): number {
  if (typeof value !== "number") {
    throw new Error("Invalid persisted invocation anchor number");
  }
  return value;
}

export const INVOCATION_READ_SELECT = {
  id: true,
  externalInvocationId: true,
  generationId: true,
  sourceSessionId: true,
  childSessionId: true,
  parentExternalInvocationId: true,
  externalAgentId: true,
  componentKind: true,
  componentKey: true,
  rawName: true,
  normalizedName: true,
  relationship: true,
  invokedAt: true,
  sequence: true,
  anchor: true,
  providerInvocationId: true,
  attributionStatus: true,
  evidenceClass: true,
  attributionSource: true,
  definitionHash: true,
  normalizerContractVersion: true,
  definitionVersionId: true,
  sourceOccurrenceId: true,
  sourcePath: true,
  sourceModifiedAt: true,
  capturedAt: true,
  repositoryFullName: true,
  repositoryCommit: true,
  packId: true,
  branchName: true,
  model: true,
  inputTokens: true,
  outputTokens: true,
  cacheReadTokens: true,
  cacheWriteTokens: true,
  estimatedCost: true,
  durationMs: true,
  footprintTokens: true,
  usageMeasurement: true,
  succeeded: true,
  findingsEmitted: true,
  findingsInvalidated: true,
  findingsDisposition: true,
  generation: {
    select: {
      agentSessionId: true,
      session: { select: { externalSessionId: true } },
    },
  },
} satisfies Prisma.AgentComponentInvocationSelect;

export const INVOCATION_SOURCE_OCCURRENCE_SELECT = {
  id: true,
  occurrenceType: true,
  accessState: true,
  repoFullName: true,
  repoPath: true,
  repoCommit: true,
  computeTargetId: true,
  localPath: true,
  packId: true,
  firstSeenAt: true,
  lastSeenAt: true,
} satisfies Prisma.SourceOccurrenceSelect;

function resolveInvocationReadCursor(
  raw: string | null | undefined
): InvocationReadCursor | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const cursor = decodeInvocationReadCursor(raw);
  if (cursor === null) {
    throw new Error("Invalid invocation read cursor");
  }
  return cursor;
}

function invocationReadDefinitionProvenance(
  row: InvocationReadDbRow,
  sourceOccurrence: InvocationSourceOccurrenceDbRow | undefined
): Partial<AgentComponentInvocationReadRow> {
  return {
    ...(row.definitionHash === null
      ? {}
      : { definitionHash: row.definitionHash }),
    ...(row.normalizerContractVersion === null
      ? {}
      : { normalizerContractVersion: row.normalizerContractVersion }),
    ...(row.definitionVersionId === null
      ? {}
      : { definitionVersionId: row.definitionVersionId }),
    ...(sourceOccurrence
      ? { sourceOccurrence: invocationSourceOccurrence(sourceOccurrence) }
      : {}),
    ...(row.sourcePath === null ? {} : { sourcePath: row.sourcePath }),
    ...(row.sourceModifiedAt === null
      ? {}
      : { sourceModifiedAt: row.sourceModifiedAt.toISOString() }),
    ...(row.capturedAt === null
      ? {}
      : { capturedAt: row.capturedAt.toISOString() }),
    ...(row.repositoryFullName === null
      ? {}
      : { repositoryFullName: row.repositoryFullName }),
    ...(row.repositoryCommit === null
      ? {}
      : { repositoryCommit: row.repositoryCommit }),
    ...(row.packId === null ? {} : { packId: row.packId }),
    ...(row.branchName === null ? {} : { branchName: row.branchName }),
  };
}

function invocationReadAttributionSource(value: string | null | undefined): {
  attributionSource?: AgentComponentInvocationAttributionSource;
} {
  if (value === null || value === undefined) {
    return {};
  }
  return {
    attributionSource: invocationContractValue(
      value,
      AgentComponentInvocationAttributionSource,
      "attributionSource"
    ),
  };
}
