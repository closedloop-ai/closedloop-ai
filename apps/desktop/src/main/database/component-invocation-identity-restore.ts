import { NORMALIZER_CONTRACT_VERSION } from "@repo/api/src/definition-fingerprint";
import {
  AgentComponentInvocationEvidenceClass,
  type AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { invocationDurationFields } from "@repo/api/src/types/agent-component-invocation-duration";
import {
  preserveMeasuredFindings,
  preserveMeasuredTelemetry,
} from "./component-invocation-prior-measurements.js";
import {
  type AgentComponentInvocationCandidate,
  type EvidencePointer,
  evidenceRank,
} from "./component-invocation-row-writer.js";
import { parseEvidencePointer } from "./component-invocation-sync-item.js";
import type { Prisma } from "./generated/client.js";

type InvocationKind =
  (typeof AgentComponentInvocationKind)[keyof typeof AgentComponentInvocationKind];
type EvidenceClass =
  (typeof AgentComponentInvocationEvidenceClass)[keyof typeof AgentComponentInvocationEvidenceClass];

export type PriorInvocationEvidenceRow = {
  external_invocation_id: string;
  durationMs?: bigint | number | null;
  durationAmbiguous?: boolean | number | bigint;
  invokedAt?: string | null;
  external_source_id: string | null;
  child_session_id: string | null;
  component_kind: InvocationKind;
  component_key: string;
  relationship: string;
  anchor_kind: string;
  anchor_value: string;
  provider_tool_use_id: string | null;
  attribution_status: string;
  evidence_class: EvidenceClass;
  evidence_pointer: string | EvidencePointer | null;
  definition_hash: string | null;
  normalizer_contract_version: number | null;
  definition_content: string | null;
  local_component_version_id: string | null;
  model: string | null;
  input_tokens: bigint | null;
  output_tokens: bigint | null;
  cache_read_tokens: bigint | null;
  cache_write_tokens: bigint | null;
  estimated_cost: number | null;
  usage_measurement: string | null;
  findings_emitted: bigint | null;
  findings_invalidated: bigint | null;
  created_at: string;
  updated_at: string;
};

export function restoreStableInvocationIdentities(
  candidates: AgentComponentInvocationCandidate[],
  priorRows: PriorInvocationEvidenceRow[]
): void {
  const priorByAnchor = new Map<string, PriorInvocationEvidenceRow[]>();
  const priorIds = new Set<string>();
  for (const row of priorRows) {
    priorIds.add(row.external_invocation_id);
    const key = anchorKey(
      row.anchor_kind,
      row.anchor_value,
      row.component_kind,
      row.component_key
    );
    const rows = priorByAnchor.get(key) ?? [];
    rows.push(row);
    priorByAnchor.set(key, rows);
  }
  const claimedDelegations = claimedDelegationKeys(candidates);
  const claimedPriorIds = new Set<string>();
  for (const candidate of candidates) {
    if (priorIds.has(candidate.externalInvocationId)) {
      claimedPriorIds.add(candidate.externalInvocationId);
      continue;
    }
    const prior = matchingPriorRow(candidate, priorByAnchor, claimedPriorIds);
    if (!prior) {
      continue;
    }
    claimedPriorIds.add(prior.external_invocation_id);
    candidate.externalInvocationId = prior.external_invocation_id;
    candidate.externalSourceId =
      prior.external_source_id ?? candidate.externalSourceId;
    candidate.childSessionId =
      prior.child_session_id ?? candidate.childSessionId;
    candidate.relationship = prior.relationship;
    inheritDelegationClaim(candidate, prior, claimedDelegations);
  }
}

function anchorKey(
  anchorKind: string,
  anchorValue: string,
  componentKind: string,
  componentKey: string
): string {
  return `${anchorKind}\u0000${anchorValue}\u0000${componentKind}\u0000${componentKey}`;
}

function matchingPriorRow(
  candidate: AgentComponentInvocationCandidate,
  priorByAnchor: ReadonlyMap<string, PriorInvocationEvidenceRow[]>,
  claimedPriorIds: ReadonlySet<string>
): PriorInvocationEvidenceRow | undefined {
  const anchorMatches =
    priorByAnchor
      .get(
        anchorKey(
          candidate.anchorKind,
          candidate.anchorValue,
          candidate.componentKind,
          candidate.componentKey
        )
      )
      ?.filter((row) => !claimedPriorIds.has(row.external_invocation_id)) ?? [];
  const sourceMatch = anchorMatches.find(
    (row) =>
      (candidate.externalSourceId !== null &&
        row.external_source_id === candidate.externalSourceId) ||
      (candidate.providerToolUseId !== null &&
        row.provider_tool_use_id === candidate.providerToolUseId)
  );
  return (
    sourceMatch ?? (anchorMatches.length === 1 ? anchorMatches[0] : undefined)
  );
}

function claimedDelegationKeys(
  candidates: readonly AgentComponentInvocationCandidate[]
): Set<string> {
  const claimed = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.providerToolUseId) {
      claimed.add(
        delegationOwnerKey(candidate.componentKind, candidate.providerToolUseId)
      );
    }
  }
  return claimed;
}

function delegationOwnerKey(
  componentKind: string,
  providerToolUseId: string
): string {
  return `${componentKind}\u0000${providerToolUseId}`;
}

function inheritDelegationClaim(
  candidate: AgentComponentInvocationCandidate,
  prior: PriorInvocationEvidenceRow,
  claimedDelegations: Set<string>
): void {
  const inherited = prior.provider_tool_use_id;
  if (candidate.providerToolUseId !== null || inherited === null) {
    return;
  }
  const ownerKey = delegationOwnerKey(candidate.componentKind, inherited);
  if (claimedDelegations.has(ownerKey)) {
    return;
  }
  candidate.providerToolUseId = inherited;
  claimedDelegations.add(ownerKey);
}

export function preserveStrongerEvidence(
  candidate: AgentComponentInvocationCandidate,
  previous: PriorInvocationEvidenceRow | undefined
): void {
  if (!previous) {
    return;
  }
  candidate.createdAt = previous.created_at;
  if (
    candidate.durationMs === undefined &&
    !candidate.durationRefusedInvalidEvidence &&
    previous.provider_tool_use_id === candidate.providerToolUseId
  ) {
    const timing = invocationDurationFields(previous.durationMs);
    if (timing.durationMs !== undefined && previous.invokedAt != null) {
      candidate.durationMs = timing.durationMs;
      candidate.invokedAt = previous.invokedAt;
    }
  }
  preserveMeasuredTelemetry(candidate, previous);
  preserveMeasuredFindings(candidate, previous);
  const previousPointer = parseEvidencePointer(previous.evidence_pointer);
  if (previousPointer) {
    candidate.evidencePointer = {
      ...previousPointer,
      ...(candidate.evidencePointer ?? {}),
    };
  }
  if (
    evidenceRank(previous.evidence_class) <
    evidenceRank(candidate.evidenceClass)
  ) {
    return;
  }
  if (
    previous.evidence_class ===
      AgentComponentInvocationEvidenceClass.TranscriptSnapshot &&
    candidate.definitionHash
  ) {
    return;
  }
  if (
    previous.definition_hash ||
    (previousPointer?.embeddedBodyHash && !candidate.definitionHash)
  ) {
    candidate.attributionStatus = previous.attribution_status;
    candidate.evidenceClass = previous.evidence_class;
    candidate.evidencePointer = parseEvidencePointer(previous.evidence_pointer);
    candidate.definitionHash = previous.definition_hash;
    candidate.normalizerContractVersion = restoredContractVersion(previous);
    candidate.definitionContent = previous.definition_content;
    candidate.localComponentVersionId = previous.local_component_version_id;
  }
}

export function readPriorEvidence(
  tx: Prisma.TransactionClient,
  sessionId: string
): Promise<PriorInvocationEvidenceRow[]> {
  return tx.$queryRawUnsafe<PriorInvocationEvidenceRow[]>(
    `SELECT external_invocation_id, duration_ms AS durationMs, duration_ambiguous AS durationAmbiguous, invoked_at AS invokedAt, external_source_id, child_session_id,
            component_kind, component_key, relationship, anchor_kind,
            anchor_value, provider_tool_use_id, attribution_status,
            evidence_class, evidence_pointer, definition_hash,
            normalizer_contract_version, definition_content,
            local_component_version_id, model, input_tokens, output_tokens,
            cache_read_tokens, cache_write_tokens, estimated_cost,
            usage_measurement, findings_emitted, findings_invalidated,
            created_at, updated_at
       FROM agent_component_invocations
      WHERE session_id = $1`,
    sessionId
  );
}

export function restoreStoredTimingAmbiguity(
  candidates: AgentComponentInvocationCandidate[],
  priorRows: PriorInvocationEvidenceRow[]
): void {
  const ambiguousIds = new Set(
    priorRows
      .filter((row) => Boolean(row.durationAmbiguous))
      .map((row) => row.external_invocation_id)
  );
  for (const candidate of candidates) {
    if (ambiguousIds.has(candidate.externalInvocationId)) {
      candidate.durationMs = null;
    }
  }
}

function restoredContractVersion(
  previous: PriorInvocationEvidenceRow
): number | null {
  if (!previous.definition_hash) {
    return null;
  }
  return previous.normalizer_contract_version == null
    ? NORMALIZER_CONTRACT_VERSION
    : Number(previous.normalizer_contract_version);
}
