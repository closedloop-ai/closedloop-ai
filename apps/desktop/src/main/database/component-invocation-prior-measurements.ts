import { AgentComponentFindingsDisposition } from "@repo/api/src/types/agent-component-findings-disposition";
import { storedAgentComponentFindingsFunnel } from "@repo/api/src/types/agent-component-findings-funnel";
import type { PriorInvocationEvidenceRow } from "./component-invocation-identity-restore.js";
import type { AgentComponentInvocationCandidate } from "./component-invocation-row-writer.js";

export function preserveMeasuredTelemetry(
  candidate: AgentComponentInvocationCandidate,
  previous: PriorInvocationEvidenceRow
): void {
  if (
    candidateMeasuredTurnUsage(candidate) ||
    !priorMeasuredTurnUsage(previous)
  ) {
    return;
  }
  candidate.model = previous.model;
  candidate.inputTokens = optionalStoredCount(previous.input_tokens);
  candidate.outputTokens = optionalStoredCount(previous.output_tokens);
  candidate.cacheReadTokens = optionalStoredCount(previous.cache_read_tokens);
  candidate.cacheWriteTokens = optionalStoredCount(previous.cache_write_tokens);
  candidate.estimatedCost = previous.estimated_cost;
  withholdFootprintUnderForeignLabel(candidate, previous.usage_measurement);
  candidate.usageMeasurement = previous.usage_measurement;
}

function withholdFootprintUnderForeignLabel(
  candidate: AgentComponentInvocationCandidate,
  incomingLabel: string | null
): void {
  if (
    candidate.footprintTokens === null ||
    incomingLabel === null ||
    incomingLabel === candidate.usageMeasurement
  ) {
    return;
  }
  candidate.footprintTokens = null;
  candidate.footprintRefusedUnlabelled = true;
}

function candidateMeasuredTurnUsage(
  candidate: AgentComponentInvocationCandidate
): boolean {
  return (
    candidate.model !== null ||
    candidate.inputTokens !== null ||
    candidate.outputTokens !== null ||
    candidate.cacheReadTokens !== null ||
    candidate.cacheWriteTokens !== null
  );
}

function priorMeasuredTurnUsage(previous: PriorInvocationEvidenceRow): boolean {
  return (
    previous.model !== null ||
    previous.input_tokens !== null ||
    previous.output_tokens !== null ||
    previous.cache_read_tokens !== null ||
    previous.cache_write_tokens !== null
  );
}

function optionalStoredCount(value: bigint | null): number | null {
  return value === null ? null : Number(value);
}

export function preserveMeasuredFindings(
  candidate: AgentComponentInvocationCandidate,
  previous: PriorInvocationEvidenceRow
): void {
  if (
    candidate.findingsEmitted !== null ||
    candidate.findingsInvalidated !== null
  ) {
    return;
  }
  const funnel = storedAgentComponentFindingsFunnel(
    previous.findings_emitted,
    previous.findings_invalidated
  );
  if (funnel === null) {
    return;
  }
  candidate.findingsEmitted = funnel.findingsEmitted;
  candidate.findingsInvalidated = funnel.findingsInvalidated;
  candidate.findingsDisposition =
    AgentComponentFindingsDisposition.CarriedForward;
}
