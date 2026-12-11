import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionSource,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import {
  type OtelInvocationAttributionTally,
  stampOtelInvocationAttribution,
} from "../otel/claude-code-otel-invocation-attribution.js";
import {
  type AgentComponentInvocationCandidate,
  deterministicId,
} from "./component-invocation-row-writer.js";
import type { Prisma } from "./generated/client.js";

const OTEL_SEEDED_SOURCE_ORDER_BASE = 900_000;

export function seededOtelInvocationCandidate(input: {
  sessionId: string;
  componentKind: AgentComponentInvocationKind;
  componentKey: string;
  ordinal: number;
  now: string;
}): AgentComponentInvocationCandidate {
  const externalInvocationId = seededOtelExternalInvocationId(
    input.sessionId,
    input.componentKind,
    input.componentKey
  );
  return {
    externalInvocationId,
    externalSourceId: null,
    childSessionId: null,
    agentId: null,
    parentAgentId: null,
    componentKind: input.componentKind,
    componentKey: input.componentKey,
    rawName: input.componentKey,
    normalizedName: input.componentKey,
    relationship: AgentComponentInvocationRelationship.Direct,
    invokedAt: null,
    sourceOrder: OTEL_SEEDED_SOURCE_ORDER_BASE + input.ordinal,
    sequence: OTEL_SEEDED_SOURCE_ORDER_BASE + input.ordinal,
    anchorKind: AgentComponentInvocationAnchorKind.Session,
    anchorValue: input.sessionId,
    providerToolUseId: null,
    attributionStatus: AgentComponentInvocationAttributionStatus.Matched,
    evidenceClass: AgentComponentInvocationEvidenceClass.OtelCounter,
    evidencePointer: null,
    definitionHash: null,
    normalizerContractVersion: null,
    definitionContent: null,
    localComponentId: null,
    localComponentVersionId: null,
    gitBranch: null,
    repositoryFullName: null,
    succeeded: null,
    model: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    estimatedCost: null,
    usageMeasurement: null,
    footprintTokens: null,
    linesAdded: null,
    linesRemoved: null,
    findingsEmitted: null,
    findingsInvalidated: null,
    findingsDisposition: null,
    attributionSource: AgentComponentInvocationAttributionSource.HarnessOtel,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

const OTEL_SEATABLE_KIND: Record<AgentComponentInvocationKind, boolean> = {
  [AgentComponentInvocationKind.Subagent]: true,
  [AgentComponentInvocationKind.Skill]: false,
  [AgentComponentInvocationKind.Command]: false,
  [AgentComponentInvocationKind.Hook]: false,
  [AgentComponentInvocationKind.Tool]: false,
  [AgentComponentInvocationKind.Mcp]: false,
  [AgentComponentInvocationKind.Orchestration]: false,
};

function isSeatableInvocationKind(
  kind: string
): kind is AgentComponentInvocationKind {
  return OTEL_SEATABLE_KIND[kind as AgentComponentInvocationKind] === true;
}

export async function stampOtelAttributionOnCandidates(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  sessionId: string,
  candidates: AgentComponentInvocationCandidate[],
  now: string,
  log: (message: string) => void
): Promise<OtelInvocationAttributionTally> {
  let ordinal = 0;
  return await stampOtelInvocationAttribution(
    tx,
    sessionId,
    candidates,
    log,
    ({ componentKind, name }) => {
      if (!isSeatableInvocationKind(componentKind)) {
        return;
      }
      const seated = seededOtelInvocationCandidate({
        sessionId,
        componentKind,
        componentKey: name,
        ordinal,
        now,
      });
      ordinal += 1;
      return seated;
    }
  );
}

export function seededOtelExternalInvocationId(
  sessionId: string,
  componentKind: string,
  componentKey: string
): string {
  return deterministicId(
    `otel-attribution|${sessionId}|${componentKind}|${componentKey}`
  );
}
