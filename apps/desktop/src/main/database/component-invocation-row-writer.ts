import { createHash } from "node:crypto";
import {
  type AgentComponentFindingsDisposition,
  isAgentComponentFindingsDispositionConsistentWithFunnel,
  isAgentComponentFindingsIngestDisposition,
} from "@repo/api/src/types/agent-component-findings-disposition";
import {
  AgentComponentFindingsCellsReading,
  readStoredAgentComponentFindingsCells,
} from "@repo/api/src/types/agent-component-findings-funnel";
import type { AgentComponentFootprint } from "@repo/api/src/types/agent-component-footprint";
import {
  AgentComponentInvocationEvidenceClass,
  type AgentComponentInvocationKind,
  AgentComponentInvocationUsageMeasurement,
  LINE_BEARING_INVOCATION_KINDS,
} from "@repo/api/src/types/agent-component-invocation";
import { invocationDurationFields } from "@repo/api/src/types/agent-component-invocation-duration";
import { isValidInvocationLineCount } from "@repo/api/src/types/agent-component-invocation-lines";
import type {
  NormalizedComponentUsage,
  NormalizedTokenRecord,
} from "@repo/lib/harness/types";
import {
  areInvocationUsageCountsValid,
  invocationEstimatedCostUsd,
} from "../cost/invocation-usage-cost.js";
import { recordClaudeCodeAttributionInputs } from "../otel/claude-code-telemetry-attribution-input.js";
import type { Prisma } from "./generated/client.js";

type InvocationKind =
  (typeof AgentComponentInvocationKind)[keyof typeof AgentComponentInvocationKind];
type EvidenceClass =
  (typeof AgentComponentInvocationEvidenceClass)[keyof typeof AgentComponentInvocationEvidenceClass];

export type EvidencePointer = {
  definitionFormat?: string;
  sourcePath?: string;
  sourceModifiedAt?: string;
  capturedAt?: string;
  externalAgentId?: string;
  transcriptFileId?: string;
  parentExternalInvocationId?: string;
  embeddedBodyHash?: string;
  repositoryFullName?: string;
  repositoryCommit?: string;
};

export type AgentComponentInvocationCandidate = {
  externalInvocationId: string;
  externalSourceId: string | null;
  childSessionId: string | null;
  agentId: string | null;
  parentAgentId: string | null;
  componentKind: InvocationKind;
  componentKey: string;
  rawName: string | null;
  normalizedName: string | null;
  relationship: string;
  invokedAt: string | null;
  durationMs?: number | null;
  durationRefusedInvalidEvidence?: true;
  sourceOrder: number;
  sequence: number;
  anchorKind: string;
  anchorValue: string;
  providerToolUseId: string | null;
  attributionStatus: string;
  evidenceClass: EvidenceClass;
  evidencePointer: EvidencePointer | null;
  definitionHash: string | null;
  normalizerContractVersion: number | null;
  definitionContent: string | null;
  localComponentId: string | null;
  localComponentVersionId: string | null;
  gitBranch: string | null;
  repositoryFullName: string | null;
  succeeded: boolean | null;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  estimatedCost: number | null;
  usageMeasurement: string | null;
  footprintTokens: number | null;
  linesAdded: number | null;
  linesRemoved: number | null;
  findingsEmitted: number | null;
  findingsInvalidated: number | null;
  findingsDisposition: AgentComponentFindingsDisposition | null;
  attributionSource: string | null;
  createdAt: string;
  updatedAt: string;
  commandDefinitionWitness?: boolean;
  usageRefusedCorruptCounts?: boolean;
  footprintRefusedUnlabelled?: boolean;
};

const INVOCATION_COLUMNS_PER_ROW = 46;
export const INVOCATION_ROWS_PER_CHUNK = Math.max(
  1,
  Math.floor(900 / INVOCATION_COLUMNS_PER_ROW)
);
const AGENT_ID_LOOKUP_CHUNK = 900;

export function deterministicId(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

export function evidenceRank(value: EvidenceClass): number {
  if (value === AgentComponentInvocationEvidenceClass.OtelCounter) {
    return 0;
  }
  if (value === AgentComponentInvocationEvidenceClass.TranscriptSnapshot) {
    return 4;
  }
  if (value === AgentComponentInvocationEvidenceClass.RepositoryCommit) {
    return 3;
  }
  if (value === AgentComponentInvocationEvidenceClass.CollectorSnapshot) {
    return 2;
  }
  if (value === AgentComponentInvocationEvidenceClass.PackMembership) {
    return 1;
  }
  return 0;
}

export async function insertInvocationRows(
  tx: Prisma.TransactionClient,
  sessionId: string,
  candidates: AgentComponentInvocationCandidate[],
  log: (message: string) => void
): Promise<void> {
  const rows = mergeInvocationRowsByExternalId(candidates);
  reportRefusedCorruptTelemetry(sessionId, rows, log);
  reportWithheldFootprints(sessionId, rows, log);
  reportRefusedInvocationTimings(sessionId, rows, log);
  await nullUnresolvableAgentReferences(tx, sessionId, rows, log);
  for (
    let offset = 0;
    offset < rows.length;
    offset += INVOCATION_ROWS_PER_CHUNK
  ) {
    const chunk = rows.slice(offset, offset + INVOCATION_ROWS_PER_CHUNK);
    const params: unknown[] = [];
    const tuples = chunk.map((candidate) => {
      const values = [
        deterministicId(`${sessionId}|${candidate.externalInvocationId}`),
        sessionId,
        candidate.externalInvocationId,
        candidate.externalSourceId,
        candidate.childSessionId,
        candidate.agentId,
        candidate.parentAgentId,
        candidate.componentKind,
        candidate.componentKey,
        candidate.rawName,
        candidate.normalizedName,
        candidate.relationship,
        candidate.invokedAt,
        invocationDurationFields(candidate.durationMs).durationMs ?? null,
        candidate.durationMs === null ? 1 : 0,
        candidate.sequence,
        candidate.anchorKind,
        candidate.anchorValue,
        candidate.providerToolUseId,
        candidate.attributionStatus,
        candidate.evidenceClass,
        candidate.evidencePointer
          ? JSON.stringify(candidate.evidencePointer)
          : null,
        candidate.definitionHash,
        candidate.normalizerContractVersion,
        candidate.definitionContent,
        candidate.localComponentId,
        candidate.localComponentVersionId,
        candidate.gitBranch,
        candidate.repositoryFullName,
        candidate.succeeded === null ? null : Number(candidate.succeeded),
        candidate.model,
        candidate.inputTokens,
        candidate.outputTokens,
        candidate.cacheReadTokens,
        candidate.cacheWriteTokens,
        candidate.estimatedCost,
        candidate.usageMeasurement,
        candidate.footprintTokens,
        candidate.linesAdded,
        candidate.linesRemoved,
        ...persistableFindings(candidate),
        persistableFindingsDisposition(candidate),
        candidate.attributionSource,
        candidate.createdAt,
        candidate.updatedAt,
      ];
      if (values.length !== INVOCATION_COLUMNS_PER_ROW) {
        throw new Error(
          `component_invocations: bound ${values.length} values per row but INVOCATION_COLUMNS_PER_ROW is ${INVOCATION_COLUMNS_PER_ROW}; update the chunk width with the column list`
        );
      }
      const start = params.length;
      params.push(...values);
      return `(${values.map((_, index) => `$${start + index + 1}`).join(", ")})`;
    });
    await tx.$executeRawUnsafe(
      `INSERT INTO agent_component_invocations
         (id, session_id, external_invocation_id, external_source_id,
          child_session_id, agent_id, parent_agent_id, component_kind,
          component_key, raw_name, normalized_name, relationship, invoked_at, duration_ms, duration_ambiguous,
          sequence, anchor_kind, anchor_value, provider_tool_use_id,
          attribution_status, evidence_class, evidence_pointer, definition_hash,
          normalizer_contract_version, definition_content, local_component_id,
          local_component_version_id, git_branch, repository_full_name,
          succeeded, model, input_tokens, output_tokens, cache_read_tokens,
          cache_write_tokens, estimated_cost, usage_measurement,
          footprint_tokens, lines_added, lines_removed, findings_emitted,
          findings_invalidated, findings_disposition, attribution_source,
          created_at, updated_at)
       VALUES ${tuples.join(", ")}
       ON CONFLICT (session_id, external_invocation_id) DO UPDATE SET
         external_source_id = excluded.external_source_id,
         child_session_id = excluded.child_session_id,
         agent_id = excluded.agent_id,
         parent_agent_id = excluded.parent_agent_id,
         component_kind = excluded.component_kind,
         component_key = excluded.component_key,
         raw_name = excluded.raw_name,
         normalized_name = excluded.normalized_name,
         relationship = excluded.relationship,
         invoked_at = excluded.invoked_at,
         duration_ms = excluded.duration_ms,
         duration_ambiguous = excluded.duration_ambiguous,
         sequence = excluded.sequence,
         anchor_kind = excluded.anchor_kind,
         anchor_value = excluded.anchor_value,
         provider_tool_use_id = excluded.provider_tool_use_id,
         attribution_status = excluded.attribution_status,
         evidence_class = excluded.evidence_class,
         evidence_pointer = excluded.evidence_pointer,
         definition_hash = excluded.definition_hash,
         normalizer_contract_version = excluded.normalizer_contract_version,
         definition_content = excluded.definition_content,
         local_component_id = excluded.local_component_id,
         local_component_version_id = excluded.local_component_version_id,
         git_branch = excluded.git_branch,
         repository_full_name = excluded.repository_full_name,
         succeeded = excluded.succeeded,
         model = excluded.model,
         input_tokens = excluded.input_tokens,
         output_tokens = excluded.output_tokens,
         cache_read_tokens = excluded.cache_read_tokens,
         cache_write_tokens = excluded.cache_write_tokens,
         estimated_cost = excluded.estimated_cost,
         usage_measurement = excluded.usage_measurement,
         footprint_tokens = excluded.footprint_tokens,
         lines_added = excluded.lines_added,
         lines_removed = excluded.lines_removed,
         findings_emitted = excluded.findings_emitted,
         findings_invalidated = excluded.findings_invalidated,
         findings_disposition = excluded.findings_disposition,
         attribution_source = excluded.attribution_source,
         created_at = excluded.created_at,
         updated_at = excluded.updated_at`,
      ...params
    );
  }
  await recordClaudeCodeAttributionInputs(tx, sessionId, rows);
}

export function mergeInvocationRowsByExternalId(
  candidates: AgentComponentInvocationCandidate[]
): AgentComponentInvocationCandidate[] {
  const byExternalId = new Map<string, AgentComponentInvocationCandidate>();
  for (const candidate of candidates) {
    const existing = byExternalId.get(candidate.externalInvocationId);
    if (existing) {
      mergeStrongerEvidenceInto(existing, candidate);
      continue;
    }
    byExternalId.set(candidate.externalInvocationId, candidate);
  }
  const rows = [...byExternalId.values()];
  for (const [sequence, row] of rows.entries()) {
    row.sequence = sequence;
  }
  return rows;
}

function mergeStrongerEvidenceInto(
  survivor: AgentComponentInvocationCandidate,
  candidate: AgentComponentInvocationCandidate
): void {
  if (
    evidenceRank(candidate.evidenceClass) <=
      evidenceRank(survivor.evidenceClass) ||
    (survivor.definitionHash &&
      !candidate.definitionHash &&
      candidate.evidenceClass ===
        AgentComponentInvocationEvidenceClass.TranscriptSnapshot)
  ) {
    return;
  }
  survivor.componentKind = candidate.componentKind;
  survivor.componentKey = candidate.componentKey;
  survivor.rawName = candidate.rawName;
  survivor.normalizedName = candidate.normalizedName;
  survivor.attributionStatus = candidate.attributionStatus;
  survivor.evidenceClass = candidate.evidenceClass;
  survivor.evidencePointer = candidate.evidencePointer;
  survivor.definitionHash = candidate.definitionHash;
  survivor.normalizerContractVersion = candidate.normalizerContractVersion;
  survivor.definitionContent = candidate.definitionContent;
  survivor.localComponentId = candidate.localComponentId;
  survivor.localComponentVersionId = candidate.localComponentVersionId;
  survivor.succeeded = candidate.succeeded;
  survivor.durationMs = candidate.durationMs;
  survivor.durationRefusedInvalidEvidence =
    candidate.durationRefusedInvalidEvidence;
  if (candidate.durationMs != null) {
    survivor.invokedAt = candidate.invokedAt;
  }
  survivor.model = candidate.model;
  survivor.inputTokens = candidate.inputTokens;
  survivor.outputTokens = candidate.outputTokens;
  survivor.cacheReadTokens = candidate.cacheReadTokens;
  survivor.cacheWriteTokens = candidate.cacheWriteTokens;
  survivor.estimatedCost = candidate.estimatedCost;
  survivor.usageMeasurement = candidate.usageMeasurement;
  survivor.footprintTokens = candidate.footprintTokens;
  survivor.linesAdded = candidate.linesAdded;
  survivor.linesRemoved = candidate.linesRemoved;
  survivor.findingsEmitted = candidate.findingsEmitted;
  survivor.findingsInvalidated = candidate.findingsInvalidated;
  survivor.findingsDisposition = candidate.findingsDisposition;
  survivor.usageRefusedCorruptCounts = candidate.usageRefusedCorruptCounts;
  survivor.footprintRefusedUnlabelled = candidate.footprintRefusedUnlabelled;
  survivor.attributionSource = candidate.attributionSource;
}

async function nullUnresolvableAgentReferences(
  tx: Prisma.TransactionClient,
  sessionId: string,
  rows: AgentComponentInvocationCandidate[],
  log: (message: string) => void
): Promise<void> {
  const referenced = new Set<string>();
  for (const row of rows) {
    if (row.agentId) {
      referenced.add(row.agentId);
    }
    if (row.parentAgentId) {
      referenced.add(row.parentAgentId);
    }
  }
  if (referenced.size === 0) {
    return;
  }

  const ids = [...referenced];
  const known = new Set<string>();
  for (let offset = 0; offset < ids.length; offset += AGENT_ID_LOOKUP_CHUNK) {
    const chunk = ids.slice(offset, offset + AGENT_ID_LOOKUP_CHUNK);
    const found = await tx.agent.findMany({
      where: { id: { in: chunk } },
      select: { id: true },
    });
    for (const row of found) {
      known.add(row.id);
    }
  }

  let droppedAgents = 0;
  let droppedParents = 0;
  for (const row of rows) {
    if (row.agentId && !known.has(row.agentId)) {
      row.agentId = null;
      droppedAgents += 1;
    }
    if (row.parentAgentId && !known.has(row.parentAgentId)) {
      row.parentAgentId = null;
      droppedParents += 1;
    }
  }
  if (droppedAgents > 0 || droppedParents > 0) {
    const missing = ids.filter((id) => !known.has(id));
    log(
      `component_invocations ${sessionId}: dropped ${droppedAgents} agent_id and ${droppedParents} parent_agent_id reference(s) with no agents row (would fail the FK); example: ${missing[0]}`
    );
  }
}

export type InvocationTelemetryInput = {
  usage: NormalizedComponentUsage | undefined;
  usageRecords?: readonly NormalizedTokenRecord[];
  invokedAt: string | null;
  sessionId: string;
};

type InvocationTelemetryColumns = Pick<
  AgentComponentInvocationCandidate,
  | "usageRefusedCorruptCounts"
  | "model"
  | "inputTokens"
  | "outputTokens"
  | "cacheReadTokens"
  | "cacheWriteTokens"
  | "estimatedCost"
  | "usageMeasurement"
>;

type InvocationLineColumns = Pick<
  AgentComponentInvocationCandidate,
  "linesAdded" | "linesRemoved"
>;

export const NO_INVOCATION_LINES: InvocationLineColumns = {
  linesAdded: null,
  linesRemoved: null,
};

export function invocationLineColumns(input: {
  componentKind: InvocationKind;
  diffDelta: { add: number; del: number } | undefined;
}): InvocationLineColumns {
  if (
    !(input.diffDelta && LINE_BEARING_INVOCATION_KINDS.has(input.componentKind))
  ) {
    return NO_INVOCATION_LINES;
  }
  const { add, del } = input.diffDelta;
  if (!(isValidInvocationLineCount(add) && isValidInvocationLineCount(del))) {
    return NO_INVOCATION_LINES;
  }
  return { linesAdded: add, linesRemoved: del };
}

function persistableFindings(
  candidate: AgentComponentInvocationCandidate
): [number | null, number | null] {
  const result = readStoredAgentComponentFindingsCells(
    candidate.findingsEmitted,
    candidate.findingsInvalidated
  );
  return result.reading === AgentComponentFindingsCellsReading.Measured
    ? [result.funnel.findingsEmitted, result.funnel.findingsInvalidated]
    : [null, null];
}

function persistableFindingsDisposition(
  candidate: AgentComponentInvocationCandidate
): string | null {
  const disposition = candidate.findingsDisposition;
  if (!isAgentComponentFindingsIngestDisposition(disposition)) {
    return null;
  }
  const [emitted] = persistableFindings(candidate);
  return isAgentComponentFindingsDispositionConsistentWithFunnel(
    disposition,
    emitted !== null
  )
    ? disposition
    : null;
}

function findingsRefusedCorruptPair(
  candidate: AgentComponentInvocationCandidate
): boolean {
  return (
    readStoredAgentComponentFindingsCells(
      candidate.findingsEmitted,
      candidate.findingsInvalidated
    ).reading === AgentComponentFindingsCellsReading.Invalid
  );
}

export const NO_INVOCATION_FINDINGS: Pick<
  AgentComponentInvocationCandidate,
  "findingsEmitted" | "findingsInvalidated" | "findingsDisposition"
> = {
  findingsEmitted: null,
  findingsInvalidated: null,
  findingsDisposition: null,
};

export const NO_INVOCATION_TELEMETRY: InvocationTelemetryColumns = {
  model: null,
  inputTokens: null,
  outputTokens: null,
  cacheReadTokens: null,
  cacheWriteTokens: null,
  estimatedCost: null,
  usageMeasurement: null,
};

export function invocationTelemetryColumns(
  input: InvocationTelemetryInput
): InvocationTelemetryColumns {
  const { usage } = input;
  if (!usage) {
    return NO_INVOCATION_TELEMETRY;
  }
  if (!areInvocationUsageCountsValid(usage)) {
    return { ...NO_INVOCATION_TELEMETRY, usageRefusedCorruptCounts: true };
  }
  return {
    model: usage.model,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    estimatedCost: invocationEstimatedCostUsd({
      usage,
      ...(input.usageRecords ? { usageRecords: input.usageRecords } : {}),
      invokedAt: input.invokedAt,
      sessionId: input.sessionId,
    }),
    usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
  };
}

function reportRefusedCorruptTelemetry(
  sessionId: string,
  rows: readonly AgentComponentInvocationCandidate[],
  log: (message: string) => void
): void {
  const refused = rows.filter((row) => row.usageRefusedCorruptCounts).length;
  if (refused > 0) {
    log(
      `component_invocations ${sessionId}: withheld measured telemetry on ${refused} row(s) whose token counts were not finite and non-negative`
    );
  }
  const refusedFindings = rows.filter(findingsRefusedCorruptPair).length;
  if (refusedFindings > 0) {
    log(
      `component_invocations ${sessionId}: withheld a findings funnel on ${refusedFindings} row(s) whose emitted/invalidated pair was not admissible`
    );
  }
}

export function invocationFootprintColumns(input: {
  footprint: AgentComponentFootprint | undefined;
  telemetry: Pick<InvocationTelemetryColumns, "usageMeasurement">;
}): Pick<
  AgentComponentInvocationCandidate,
  "footprintTokens" | "usageMeasurement"
> &
  Pick<AgentComponentInvocationCandidate, "footprintRefusedUnlabelled"> {
  const { usageMeasurement } = input.telemetry;
  if (!input.footprint) {
    return { footprintTokens: null, usageMeasurement };
  }
  if (
    usageMeasurement !== null &&
    usageMeasurement !== input.footprint.usageMeasurement
  ) {
    return {
      footprintTokens: null,
      usageMeasurement,
      footprintRefusedUnlabelled: true,
    };
  }
  return {
    footprintTokens: input.footprint.footprintTokens,
    usageMeasurement: input.footprint.usageMeasurement,
  };
}

function reportWithheldFootprints(
  sessionId: string,
  rows: readonly AgentComponentInvocationCandidate[],
  log: (message: string) => void
): void {
  const withheld = rows.filter((row) => row.footprintRefusedUnlabelled).length;
  if (withheld > 0) {
    log(
      `component_invocations ${sessionId}: withheld context footprint on ${withheld} row(s) whose usage_measurement column already states a different derivation`
    );
  }
}

export function compareCandidates(
  left: AgentComponentInvocationCandidate,
  right: AgentComponentInvocationCandidate
): number {
  const leftTs = left.invokedAt ?? "";
  const rightTs = right.invokedAt ?? "";
  const byTimestamp = leftTs.localeCompare(rightTs);
  return byTimestamp === 0 ? left.sourceOrder - right.sourceOrder : byTimestamp;
}

function reportRefusedInvocationTimings(
  sessionId: string,
  rows: readonly AgentComponentInvocationCandidate[],
  log: (message: string) => void
): void {
  const refused = rows.filter(
    (row) => row.durationRefusedInvalidEvidence
  ).length;
  if (refused > 0) {
    log(
      `component_invocations ${sessionId}: withheld measured duration on ${refused} row(s) whose call/result timestamps were unreadable or out of order`
    );
  }
}
