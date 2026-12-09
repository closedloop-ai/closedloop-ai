import { storedAgentComponentFindingsWireProjection } from "@repo/api/src/types/agent-component-findings-funnel";
import {
  type AgentComponentInvocationSyncItem,
  agentComponentInvocationGenerationHashPreimage,
  canonicalAgentComponentInvocationCost,
} from "@repo/api/src/types/agent-component-invocation";
import { invocationDurationFields } from "@repo/api/src/types/agent-component-invocation-duration";
import {
  carriesRedactionMarker,
  redactInvocationDefinitionContent,
} from "@repo/lib/security/redact-definition-content";
import {
  countProjected,
  hasProjectedIndexKeyShape,
  indexKeyCandidates,
  projectIndexKey,
  projectNullableIndexKey,
} from "@/lib/index-key-projection";
import {
  optionalDate,
  persistedAnchor,
  type StagedInvocationRow,
  sha256Hex,
  toAttributionSource,
  toAttributionStatus,
  toEvidenceClass,
  toInvocationKind,
  toInvocationRelationship,
  toUsageMeasurement,
} from "./component-invocation-helpers";

export function mapInvocationCreate(
  generationId: string,
  partId: string,
  item: AgentComponentInvocationSyncItem
) {
  return {
    generationId,
    partId,
    ...buildInvocationColumns(item, projectInvocationIndexKeys(item)),
  };
}

export function stagedInvocationRow(
  id: string,
  item: AgentComponentInvocationSyncItem
): StagedInvocationRow {
  return {
    id,
    ...buildInvocationColumns(item, projectInvocationIndexKeys(item)),
  };
}

export function countProjectedIndexKeys(
  items: readonly AgentComponentInvocationSyncItem[]
): number {
  return items.reduce(
    (total, item) => total + projectInvocationIndexKeys(item).projectedCount,
    0
  );
}

export function generationHashIsVerifiable(
  rows: readonly StagedInvocationRow[]
): boolean {
  return rows.every(
    (row) =>
      !(
        hasProjectedIndexKeyShape(row.externalInvocationId) ||
        hasProjectedIndexKeyShape(row.componentKey) ||
        (row.branchName !== null && hasProjectedIndexKeyShape(row.branchName))
      )
  );
}

export function storedExternalInvocationIds(
  externalInvocationId: string
): string[] {
  return indexKeyCandidates(externalInvocationId);
}

export function toSyncItem(
  row: StagedInvocationRow
): AgentComponentInvocationSyncItem {
  return {
    externalInvocationId: row.externalInvocationId,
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
    kind: toInvocationKind(row.componentKind),
    componentKey: row.componentKey,
    ...(row.rawName === null ? {} : { rawName: row.rawName }),
    ...(row.normalizedName === null
      ? {}
      : { normalizedName: row.normalizedName }),
    relationship: toInvocationRelationship(row.relationship),
    ...invocationDurationFields(row.durationMs),
    invokedAt: row.invokedAt?.toISOString() ?? null,
    sequence: row.sequence,
    anchor: persistedAnchor(row.anchor),
    ...(row.providerInvocationId === null
      ? {}
      : { providerInvocationId: row.providerInvocationId }),
    status: toAttributionStatus(row.attributionStatus),
    evidenceClass: toEvidenceClass(row.evidenceClass),
    ...(row.definitionHash === null
      ? {}
      : { definitionHash: row.definitionHash }),
    ...(row.normalizerContractVersion === null
      ? {}
      : { normalizerContractVersion: row.normalizerContractVersion }),
    ...(row.definitionContent === null
      ? {}
      : { definitionContent: row.definitionContent }),
    ...(row.definitionFormat === null
      ? {}
      : { definitionFormat: row.definitionFormat }),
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
    ...(row.model === null ? {} : { model: row.model }),
    ...persistedTokenCount("inputTokens", row.inputTokens),
    ...persistedTokenCount("outputTokens", row.outputTokens),
    ...persistedTokenCount("cacheReadTokens", row.cacheReadTokens),
    ...persistedTokenCount("cacheWriteTokens", row.cacheWriteTokens),
    ...(row.estimatedCost === null
      ? {}
      : {
          estimatedCost: canonicalAgentComponentInvocationCost(
            Number(row.estimatedCost)
          ),
        }),
    ...persistedTokenCount("footprintTokens", row.footprintTokens),
    ...persistedUsageMeasurement(row.usageMeasurement),
    ...persistedInvocationLines(row),
    ...persistedSucceeded(row.succeeded),
    ...persistedFindingsDisposition(row),
    ...persistedAttributionSource(row.attributionSource),
  };
}

function persistedInvocationLines(row: {
  linesAdded: number | null;
  linesRemoved: number | null;
}): Partial<AgentComponentInvocationSyncItem> {
  if (row.linesAdded === null || row.linesRemoved === null) {
    return {};
  }
  return { linesAdded: row.linesAdded, linesRemoved: row.linesRemoved };
}

function optionalTokenCount(value: number | undefined): bigint | null {
  return value === undefined ? null : BigInt(value);
}

function persistedSucceeded(
  value: boolean | null
): Partial<AgentComponentInvocationSyncItem> {
  return value === null ? {} : { succeeded: value };
}

function persistedFindingsDisposition(row: {
  findingsEmitted: bigint | null;
  findingsInvalidated: bigint | null;
  findingsDisposition: string | null;
}): Partial<AgentComponentInvocationSyncItem> {
  return storedAgentComponentFindingsWireProjection(
    row.findingsEmitted,
    row.findingsInvalidated,
    row.findingsDisposition
  );
}

function persistedAttributionSource(
  value: string | null
): Partial<AgentComponentInvocationSyncItem> {
  return value === null
    ? {}
    : { attributionSource: toAttributionSource(value) };
}

function persistedUsageMeasurement(
  value: string | null
): Partial<AgentComponentInvocationSyncItem> {
  return value === null ? {} : { usageMeasurement: toUsageMeasurement(value) };
}

function persistedTokenCount(
  key:
    | "inputTokens"
    | "outputTokens"
    | "cacheReadTokens"
    | "cacheWriteTokens"
    | "footprintTokens",
  value: bigint | null
): Partial<AgentComponentInvocationSyncItem> {
  return value === null ? {} : { [key]: Number(value) };
}

function projectInvocationIndexKeys(item: AgentComponentInvocationSyncItem) {
  const externalInvocationId = projectIndexKey(item.externalInvocationId);
  const componentKey = projectIndexKey(item.componentKey);
  const branchName = projectNullableIndexKey(item.branchName);
  return {
    externalInvocationId: externalInvocationId.value,
    componentKey: componentKey.value,
    branchName: branchName.value,
    projectedCount: countProjected(
      externalInvocationId,
      componentKey,
      branchName
    ),
  };
}

function buildInvocationColumns(
  item: AgentComponentInvocationSyncItem,
  keys: ReturnType<typeof projectInvocationIndexKeys>
) {
  const definition = redactInvocationDefinitionContent(item);
  return {
    externalInvocationId: keys.externalInvocationId,
    sourceSessionId: item.sourceSessionId,
    childSessionId: item.childSessionId ?? null,
    parentExternalInvocationId: item.parentExternalInvocationId ?? null,
    externalAgentId: item.externalAgentId ?? null,
    componentKind: item.kind,
    componentKey: keys.componentKey,
    rawName: item.rawName ?? null,
    normalizedName: item.normalizedName ?? null,
    relationship: item.relationship,
    invokedAt: item.invokedAt === null ? null : new Date(item.invokedAt),
    sequence: item.sequence,
    anchor: JSON.parse(JSON.stringify(item.anchor)),
    providerInvocationId: item.providerInvocationId ?? null,
    attributionStatus: item.status,
    evidenceClass: item.evidenceClass,
    definitionHash: definition.definitionHash ?? null,
    normalizerContractVersion: definition.normalizerContractVersion ?? null,
    definitionContent: definition.definitionContent ?? null,
    definitionFormat: item.definitionFormat ?? null,
    sourcePath: item.sourcePath ?? null,
    sourceModifiedAt: optionalDate(item.sourceModifiedAt),
    capturedAt: optionalDate(item.capturedAt),
    repositoryFullName: item.repositoryFullName ?? null,
    repositoryCommit: item.repositoryCommit ?? null,
    packId: item.packId ?? null,
    branchName: keys.branchName,
    ...invocationMeasurementColumns(item),
  };
}

function invocationMeasurementColumns(item: AgentComponentInvocationSyncItem) {
  return {
    durationMs: item.durationMs === undefined ? null : BigInt(item.durationMs),
    model: item.model ?? null,
    inputTokens: optionalTokenCount(item.inputTokens),
    outputTokens: optionalTokenCount(item.outputTokens),
    cacheReadTokens: optionalTokenCount(item.cacheReadTokens),
    cacheWriteTokens: optionalTokenCount(item.cacheWriteTokens),
    estimatedCost: item.estimatedCost ?? null,
    footprintTokens: optionalTokenCount(item.footprintTokens),
    usageMeasurement: item.usageMeasurement ?? null,
    linesAdded: item.linesAdded ?? null,
    linesRemoved: item.linesRemoved ?? null,
    succeeded: item.succeeded ?? null,
    findingsEmitted: optionalTokenCount(item.findingsEmitted),
    findingsInvalidated: optionalTokenCount(item.findingsInvalidated),
    attributionSource: item.attributionSource ?? null,
    findingsDisposition: item.findingsDisposition ?? null,
  };
}

export const GenerationHashVerdict = {
  Verified: "verified",
  Conflict: "conflict",
  Unverifiable: "unverifiable",
} as const;
export type GenerationHashVerdict =
  (typeof GenerationHashVerdict)[keyof typeof GenerationHashVerdict];

export function generationHashVerdict(input: {
  externalSessionId: string;
  externalGenerationId: string;
  expectedPartCount: number;
  wireItems: AgentComponentInvocationSyncItem[];
  rows: readonly StagedInvocationRow[];
}): GenerationHashVerdict {
  const matches = (items: AgentComponentInvocationSyncItem[]): boolean =>
    sha256Hex(
      agentComponentInvocationGenerationHashPreimage({
        externalSessionId: input.externalSessionId,
        items,
      })
    ) === input.externalGenerationId;
  if (generationHashIsVerifiable(input.rows)) {
    if (matches(input.rows.map(toSyncItem))) {
      return GenerationHashVerdict.Verified;
    }
    if (!input.rows.some(carriesRedactedDefinition)) {
      return GenerationHashVerdict.Conflict;
    }
  }
  if (input.expectedPartCount === 1) {
    return matches(input.wireItems)
      ? GenerationHashVerdict.Verified
      : GenerationHashVerdict.Conflict;
  }
  return GenerationHashVerdict.Unverifiable;
}

function carriesRedactedDefinition(row: StagedInvocationRow): boolean {
  return (
    row.definitionContent !== null &&
    carriesRedactionMarker(row.definitionContent)
  );
}
