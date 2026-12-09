import { storedAgentComponentFindingsWireProjection } from "@repo/api/src/types/agent-component-findings-funnel";
import {
  AGENT_COMPONENT_INVOCATION_MAX_COST,
  AGENT_COMPONENT_INVOCATION_MAX_TOKENS,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionSource,
  AgentComponentInvocationEvidenceClass,
  type AgentComponentInvocationKind,
  type AgentComponentInvocationSyncItem,
  AgentComponentInvocationUsageMeasurement,
  agentComponentInvocationContractVersion,
  canonicalAgentComponentInvocationCost,
  LINE_BEARING_INVOCATION_KINDS,
  SUCCESS_BEARING_INVOCATION_KINDS,
  USAGE_BEARING_INVOCATION_KINDS,
} from "@repo/api/src/types/agent-component-invocation";
import { invocationDurationFields } from "@repo/api/src/types/agent-component-invocation-duration";
import { isValidInvocationLineCount } from "@repo/api/src/types/agent-component-invocation-lines";
import type { EvidencePointer } from "./component-invocation-row-writer.js";
import type { Prisma } from "./generated/client.js";

const MAX_SAFE_TOKEN_COUNT = BigInt(AGENT_COMPONENT_INVOCATION_MAX_TOKENS);

export type StoredInvocationRow = {
  session_id: string;
  external_invocation_id: string;
  external_source_id: string | null;
  child_session_id: string | null;
  agent_id: string | null;
  parent_agent_id: string | null;
  component_kind: AgentComponentInvocationKind;
  component_key: string;
  raw_name: string | null;
  normalized_name: string | null;
  relationship: string;
  invoked_at: string | null;
  durationMs?: bigint | number | null;
  sequence: number;
  anchor_kind: string;
  anchor_value: string;
  provider_tool_use_id: string | null;
  attribution_status: string;
  evidence_class: AgentComponentInvocationEvidenceClass;
  evidence_pointer: string | EvidencePointer | null;
  definition_hash: string | null;
  normalizer_contract_version: number | null;
  definition_content: string | null;
  git_branch: string | null;
  repository_full_name: string | null;
  model: string | null;
  input_tokens: bigint | null;
  output_tokens: bigint | null;
  cache_read_tokens: bigint | null;
  cache_write_tokens: bigint | null;
  estimated_cost: number | null;
  footprint_tokens: bigint | null;
  usage_measurement: string | null;
  lines_added: number | bigint | null;
  lines_removed: number | bigint | null;
  succeeded: boolean | number | null;
  findings_emitted: bigint | null;
  findings_invalidated: bigint | null;
  findings_disposition: string | null;
  attribution_source: string | null;
};

export function readStoredInvocationRows(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  sessionId: string
): Promise<StoredInvocationRow[]> {
  return tx.$queryRawUnsafe<StoredInvocationRow[]>(
    `SELECT session_id, external_invocation_id, external_source_id, child_session_id,
            agent_id, parent_agent_id, component_kind, component_key, raw_name,
            normalized_name, relationship, invoked_at, duration_ms AS durationMs, sequence, anchor_kind,
            anchor_value, provider_tool_use_id, attribution_status,
            evidence_class, evidence_pointer, definition_hash,
            normalizer_contract_version, definition_content, git_branch,
            repository_full_name, model, input_tokens, output_tokens,
            cache_read_tokens, cache_write_tokens, estimated_cost,
            footprint_tokens, usage_measurement, lines_added, lines_removed,
            succeeded, findings_emitted, findings_invalidated,
            findings_disposition, attribution_source
       FROM agent_component_invocations
      WHERE session_id = $1
      ORDER BY sequence, external_invocation_id`,
    sessionId
  );
}

export function storedRowToSyncItem(
  row: StoredInvocationRow
): AgentComponentInvocationSyncItem {
  const pointer = parseEvidencePointer(row.evidence_pointer);
  const anchor = storedAnchor(row, pointer);
  return {
    externalInvocationId: row.external_invocation_id,
    sourceSessionId: row.session_id,
    ...(row.child_session_id ? { childSessionId: row.child_session_id } : {}),
    ...(pointer?.parentExternalInvocationId
      ? { parentExternalInvocationId: pointer.parentExternalInvocationId }
      : {}),
    ...(pointer?.externalAgentId
      ? { externalAgentId: pointer.externalAgentId }
      : {}),
    kind: row.component_kind,
    componentKey: row.component_key,
    ...(row.raw_name ? { rawName: row.raw_name } : {}),
    ...(row.normalized_name ? { normalizedName: row.normalized_name } : {}),
    relationship:
      row.relationship as AgentComponentInvocationSyncItem["relationship"],
    invokedAt: row.invoked_at,
    ...invocationDurationFields(row.durationMs),
    sequence: Number(row.sequence),
    anchor,
    ...(row.provider_tool_use_id
      ? { providerInvocationId: row.provider_tool_use_id }
      : {}),
    status:
      row.attribution_status as AgentComponentInvocationSyncItem["status"],
    evidenceClass: row.evidence_class,
    ...(row.definition_hash ? { definitionHash: row.definition_hash } : {}),
    ...storedContractVersion(row.normalizer_contract_version),
    ...(row.definition_content
      ? { definitionContent: row.definition_content }
      : {}),
    ...(pointer?.definitionFormat
      ? { definitionFormat: pointer.definitionFormat }
      : {}),
    ...(pointer?.sourcePath ? { sourcePath: pointer.sourcePath } : {}),
    ...(pointer?.sourceModifiedAt
      ? { sourceModifiedAt: pointer.sourceModifiedAt }
      : {}),
    ...(pointer?.capturedAt ? { capturedAt: pointer.capturedAt } : {}),
    ...storedRepositoryFields(row, pointer),
    ...(row.git_branch ? { branchName: row.git_branch } : {}),
    ...storedSubagentUsage(row),
    ...storedFootprint(row),
    ...storedInvocationLines(row),
    ...storedSucceeded(row),
    ...storedFindingsDisposition(row),
    ...storedAttributionSource(row.attribution_source),
  };
}

function storedInvocationLines(
  row: StoredInvocationRow
): Partial<AgentComponentInvocationSyncItem> {
  if (!LINE_BEARING_INVOCATION_KINDS.has(row.component_kind)) {
    return {};
  }
  const added = normalizeStoredLineCount(row.lines_added);
  const removed = normalizeStoredLineCount(row.lines_removed);
  if (added === undefined || removed === undefined) {
    return {};
  }
  return { linesAdded: added, linesRemoved: removed };
}

function normalizeStoredLineCount(
  value: number | bigint | null
): number | undefined {
  if (value === null) {
    return;
  }
  const candidate = typeof value === "bigint" ? Number(value) : value;
  return isValidInvocationLineCount(candidate) ? candidate : undefined;
}

function storedFindingsDisposition(
  row: StoredInvocationRow
): Partial<AgentComponentInvocationSyncItem> {
  return storedAgentComponentFindingsWireProjection(
    row.findings_emitted,
    row.findings_invalidated,
    row.findings_disposition
  );
}

function storedAttributionSource(
  value: string | null
): Partial<AgentComponentInvocationSyncItem> {
  const known = Object.values(AgentComponentInvocationAttributionSource).find(
    (source) => source === value
  );
  return known ? { attributionSource: known } : {};
}

function storedSubagentUsage(
  row: StoredInvocationRow
): Partial<AgentComponentInvocationSyncItem> {
  if (!USAGE_BEARING_INVOCATION_KINDS.has(row.component_kind)) {
    return {};
  }
  const usage = {
    ...(row.model ? { model: row.model } : {}),
    ...storedTokenCount("inputTokens", row.input_tokens),
    ...storedTokenCount("outputTokens", row.output_tokens),
    ...storedTokenCount("cacheReadTokens", row.cache_read_tokens),
    ...storedTokenCount("cacheWriteTokens", row.cache_write_tokens),
    ...storedEstimatedCost(row.estimated_cost),
  };
  if (Object.keys(usage).length === 0) {
    return usage;
  }
  const measurement = storedUsageMeasurement(row.usage_measurement);
  if (row.usage_measurement !== null && Object.keys(measurement).length === 0) {
    return {};
  }
  return { ...usage, ...measurement };
}

function storedUsageMeasurement(
  value: string | null
): Partial<AgentComponentInvocationSyncItem> {
  const known = Object.values(AgentComponentInvocationUsageMeasurement).find(
    (measurement) => measurement === value
  );
  return known ? { usageMeasurement: known } : {};
}

function storedSucceeded(
  row: StoredInvocationRow
): Partial<AgentComponentInvocationSyncItem> {
  if (!SUCCESS_BEARING_INVOCATION_KINDS.has(row.component_kind)) {
    return {};
  }
  const value = row.succeeded;
  if (typeof value === "boolean") {
    return { succeeded: value };
  }
  if (value === 1 || value === 0) {
    return { succeeded: value === 1 };
  }
  return {};
}

function storedAnchor(
  row: StoredInvocationRow,
  pointer: EvidencePointer | null
): AgentComponentInvocationSyncItem["anchor"] {
  if (row.anchor_kind === AgentComponentInvocationAnchorKind.Event) {
    return {
      kind: AgentComponentInvocationAnchorKind.Event,
      eventId: row.anchor_value,
      ...(row.provider_tool_use_id
        ? { providerToolUseId: row.provider_tool_use_id }
        : {}),
    };
  }
  if (row.anchor_kind === AgentComponentInvocationAnchorKind.Agent) {
    return {
      kind: AgentComponentInvocationAnchorKind.Agent,
      agentId: row.anchor_value,
      ...(pointer?.transcriptFileId
        ? { transcriptFileId: pointer.transcriptFileId }
        : {}),
    };
  }
  if (row.anchor_kind === AgentComponentInvocationAnchorKind.UserTurn) {
    return {
      kind: AgentComponentInvocationAnchorKind.UserTurn,
      userTurnId: row.anchor_value,
    };
  }
  if (row.anchor_kind === AgentComponentInvocationAnchorKind.Timestamp) {
    const parsed = parseTimestampAnchor(row.anchor_value);
    return {
      kind: AgentComponentInvocationAnchorKind.Timestamp,
      timestamp: parsed.timestamp,
      ordinal: parsed.ordinal,
    };
  }
  return { kind: AgentComponentInvocationAnchorKind.Session };
}

function parseTimestampAnchor(value: string): {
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

export function parseEvidencePointer(
  value: string | EvidencePointer | null
): EvidencePointer | null {
  if (!value) {
    return null;
  }
  if (typeof value === "object") {
    return value;
  }
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object"
      ? (parsed as EvidencePointer)
      : null;
  } catch {
    return null;
  }
}

function storedTokenCount(
  key:
    | "inputTokens"
    | "outputTokens"
    | "cacheReadTokens"
    | "cacheWriteTokens"
    | "footprintTokens",
  value: bigint | null
): Partial<AgentComponentInvocationSyncItem> {
  if (value === null || value < 0n || value > MAX_SAFE_TOKEN_COUNT) {
    return {};
  }
  return { [key]: Number(value) };
}

function storedEstimatedCost(
  value: number | null
): Partial<AgentComponentInvocationSyncItem> {
  if (value === null || !Number.isFinite(value) || value < 0) {
    return {};
  }
  const canonical = canonicalAgentComponentInvocationCost(value);
  return canonical > AGENT_COMPONENT_INVOCATION_MAX_COST
    ? {}
    : { estimatedCost: canonical };
}

function storedContractVersion(
  value: number | null
): Partial<AgentComponentInvocationSyncItem> {
  const version = agentComponentInvocationContractVersion(value);
  return version === undefined ? {} : { normalizerContractVersion: version };
}

function storedFootprint(
  row: StoredInvocationRow
): Partial<AgentComponentInvocationSyncItem> {
  const footprint = storedTokenCount("footprintTokens", row.footprint_tokens);
  if (Object.keys(footprint).length === 0) {
    return {};
  }
  const measurement = storedUsageMeasurement(row.usage_measurement);
  if (Object.keys(measurement).length === 0) {
    return {};
  }
  return { ...footprint, ...measurement };
}

function storedRepositoryFields(
  row: StoredInvocationRow,
  pointer: EvidencePointer | null
): Partial<AgentComponentInvocationSyncItem> {
  const definitionRepository = definitionRepositoryFields(
    row.evidence_class,
    pointer
  );
  if (definitionRepository) {
    return definitionRepository;
  }
  return row.repository_full_name
    ? { repositoryFullName: row.repository_full_name }
    : {};
}

export function definitionRepositoryFields(
  evidenceClass: string,
  pointer: Readonly<Record<string, unknown>> | null
): { repositoryFullName: string; repositoryCommit: string } | null {
  const repositoryFullName = pointer?.repositoryFullName;
  const repositoryCommit = pointer?.repositoryCommit;
  if (
    evidenceClass === AgentComponentInvocationEvidenceClass.RepositoryCommit &&
    isNonEmptyString(repositoryFullName) &&
    isNonEmptyString(repositoryCommit)
  ) {
    return { repositoryFullName, repositoryCommit };
  }
  return null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
