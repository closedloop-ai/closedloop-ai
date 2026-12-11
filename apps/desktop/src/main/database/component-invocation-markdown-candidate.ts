import {
  embeddedBodyDigest,
  harnessEmbeddedDefinitionBody,
} from "@repo/api/src/agent-component-embedded-body";
import {
  AGENT_COMPONENT_FOOTPRINT_SOURCE,
  type AgentComponentFootprint,
  AgentComponentFootprintSource,
  resolveAgentComponentFootprint,
} from "@repo/api/src/types/agent-component-footprint";
import {
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import type {
  NormalizedComponentUsage,
  NormalizedDefinitionSnapshot,
  NormalizedInvocationDefinitionEvidence,
  NormalizedSession,
  NormalizedTokenRecord,
  NormalizedToolUse,
} from "@repo/lib/harness/types";
import {
  type AgentComponentInvocationCandidate,
  type EvidencePointer,
  invocationFootprintColumns,
  invocationLineColumns,
  invocationTelemetryColumns,
  NO_INVOCATION_FINDINGS,
} from "./component-invocation-row-writer.js";

type InvocationKind =
  (typeof AgentComponentInvocationKind)[keyof typeof AgentComponentInvocationKind];
type EvidenceClass =
  (typeof AgentComponentInvocationEvidenceClass)[keyof typeof AgentComponentInvocationEvidenceClass];

export type MarkdownCandidateInput = {
  session: NormalizedSession;
  mainAgentId: string;
  externalInvocationId: string;
  externalSourceId: string | null;
  providerToolUseId: string | null;
  childSessionId?: string | null;
  componentKind: InvocationKind;
  componentKey: string;
  rawName: string;
  normalizedName: string;
  invokedAt: string | null;
  sourceOrder: number;
  agentId: string | null;
  parentAgentId: string | null;
  relationship: string;
  anchorKind: string;
  anchorValue: string;
  snapshot: NormalizedDefinitionSnapshot | undefined;
  focusedEvidence: NormalizedInvocationDefinitionEvidence | undefined;
  externalAgentId: string | null;
  transcriptFileId?: string | null;
  parentExternalInvocationId: string | null;
  succeeded?: boolean | null;
  footprint?: AgentComponentFootprint;
  usage?: NormalizedComponentUsage;
  usageRecords?: readonly NormalizedTokenRecord[];
  now: string;
};

export type MarkdownCandidateFn = (
  input: MarkdownCandidateInput
) => AgentComponentInvocationCandidate;

export function markdownCandidate(
  input: MarkdownCandidateInput
): AgentComponentInvocationCandidate {
  const evidence = exactEvidence(
    input.snapshot,
    input.focusedEvidence,
    input.componentKind,
    input.componentKey
  );
  return baseCandidate({
    session: input.session,
    externalInvocationId: input.externalInvocationId,
    externalSourceId: input.externalSourceId,
    childSessionId: input.childSessionId,
    componentKind: input.componentKind,
    componentKey: input.componentKey,
    rawName: input.rawName,
    normalizedName: input.normalizedName,
    invokedAt: input.invokedAt,
    sourceOrder: input.sourceOrder,
    agentId: input.agentId,
    parentAgentId: input.parentAgentId,
    relationship: input.relationship,
    anchorKind: input.anchorKind,
    anchorValue: input.anchorValue,
    providerToolUseId: input.providerToolUseId,
    attributionStatus: evidence?.definitionHash
      ? AgentComponentInvocationAttributionStatus.Matched
      : AgentComponentInvocationAttributionStatus.Unresolved,
    evidenceClass:
      evidence?.evidenceClass ?? AgentComponentInvocationEvidenceClass.None,
    evidencePointer:
      evidence ||
      input.externalAgentId ||
      input.transcriptFileId ||
      input.parentExternalInvocationId
        ? {
            ...(evidence?.pointer ?? {}),
            ...(input.externalAgentId
              ? { externalAgentId: input.externalAgentId }
              : {}),
            ...(input.transcriptFileId
              ? { transcriptFileId: input.transcriptFileId }
              : {}),
            ...(input.parentExternalInvocationId
              ? {
                  parentExternalInvocationId: input.parentExternalInvocationId,
                }
              : {}),
          }
        : null,
    definitionHash: evidence?.definitionHash ?? null,
    normalizerContractVersion: evidence?.normalizerContractVersion ?? null,
    definitionContent: evidence?.content ?? null,
    succeeded: input.succeeded ?? null,
    ...footprintFor(input, evidence?.content ?? null),
    ...(input.usage ? { usage: input.usage } : {}),
    ...(input.usageRecords ? { usageRecords: input.usageRecords } : {}),
    now: input.now,
  });
}

export function baseCandidate(input: {
  session: NormalizedSession;
  externalInvocationId: string;
  externalSourceId: string | null;
  childSessionId?: string | null;
  componentKind: InvocationKind;
  componentKey: string;
  rawName: string | null;
  normalizedName: string | null;
  invokedAt: string | null;
  sourceOrder: number;
  agentId: string | null;
  parentAgentId: string | null;
  relationship: string;
  anchorKind: string;
  anchorValue: string;
  providerToolUseId: string | null;
  attributionStatus?: string;
  evidenceClass?: EvidenceClass;
  evidencePointer?: EvidencePointer | null;
  definitionHash?: string | null;
  normalizerContractVersion?: number | null;
  definitionContent?: string | null;
  gitBranch?: string | null;
  succeeded?: boolean | null;
  durationMs?: number;
  durationRefusedInvalidEvidence?: true;
  footprint?: AgentComponentFootprint;
  usage?: NormalizedComponentUsage;
  usageRecords?: readonly NormalizedTokenRecord[];
  diffDelta?: { add: number; del: number };
  now: string;
}): AgentComponentInvocationCandidate {
  return {
    attributionSource: null,
    externalInvocationId: input.externalInvocationId,
    externalSourceId: input.externalSourceId,
    childSessionId: input.childSessionId ?? null,
    agentId: input.agentId,
    parentAgentId: input.parentAgentId,
    componentKind: input.componentKind,
    componentKey: input.componentKey,
    rawName: input.rawName,
    normalizedName: input.normalizedName,
    relationship: input.relationship,
    invokedAt: input.invokedAt,
    ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
    ...(input.durationRefusedInvalidEvidence
      ? { durationRefusedInvalidEvidence: true }
      : {}),
    sourceOrder: input.sourceOrder,
    sequence: 0,
    anchorKind: input.anchorKind,
    anchorValue: input.anchorValue,
    providerToolUseId: input.providerToolUseId,
    attributionStatus:
      input.attributionStatus ??
      AgentComponentInvocationAttributionStatus.Unresolved,
    evidenceClass:
      input.evidenceClass ?? AgentComponentInvocationEvidenceClass.None,
    evidencePointer: input.evidencePointer ?? null,
    definitionHash: input.definitionHash ?? null,
    normalizerContractVersion: input.normalizerContractVersion ?? null,
    definitionContent: input.definitionContent ?? null,
    localComponentId: null,
    localComponentVersionId: null,
    gitBranch: input.gitBranch ?? null,
    repositoryFullName: null,
    succeeded: input.succeeded ?? null,
    ...withFootprint(
      invocationTelemetryColumns({
        usage: input.usage,
        usageRecords: input.usageRecords,
        invokedAt: input.invokedAt,
        sessionId: input.session.sessionId,
      }),
      input.footprint
    ),
    ...invocationLineColumns({
      componentKind: input.componentKind,
      diffDelta: input.diffDelta,
    }),
    ...NO_INVOCATION_FINDINGS,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

function exactEvidence(
  snapshot: NormalizedDefinitionSnapshot | undefined,
  focused: NormalizedInvocationDefinitionEvidence | undefined,
  expectedKind: InvocationKind,
  expectedComponentKey: string
): {
  evidenceClass: EvidenceClass;
  pointer: EvidencePointer;
  content: string | null;
  definitionHash: string | null;
  normalizerContractVersion: number | null;
} | null {
  const file = focusedMatches(focused, expectedKind, expectedComponentKey)
    ? focused
    : null;
  if (
    snapshot?.kind === expectedKind &&
    snapshot.normalizedName === expectedComponentKey
  ) {
    const embeddedBodyHash = embeddedBodyDigest(
      snapshot.content,
      snapshot.kind
    );
    if (
      file &&
      embeddedBodyDigest(
        harnessEmbeddedDefinitionBody(file.content),
        file.kind
      ) === embeddedBodyHash
    ) {
      return collectorEvidence(file);
    }
    return {
      evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
      pointer: {
        definitionFormat: "md",
        ...(snapshot.capturedAt ? { capturedAt: snapshot.capturedAt } : {}),
        embeddedBodyHash,
      },
      content: null,
      definitionHash: null,
      normalizerContractVersion: null,
    };
  }
  return file ? collectorEvidence(file) : null;
}

function footprintFor(
  input: MarkdownCandidateInput,
  definitionContent: string | null
): { footprint?: AgentComponentFootprint } {
  if (input.footprint) {
    return { footprint: input.footprint };
  }
  if (
    AGENT_COMPONENT_FOOTPRINT_SOURCE[input.componentKind] !==
    AgentComponentFootprintSource.DefinitionBody
  ) {
    return {};
  }
  const footprint = resolveAgentComponentFootprint({
    text: definitionContent ?? injectedDefinitionBody(input),
  });
  return footprint ? { footprint } : {};
}

function injectedDefinitionBody(input: MarkdownCandidateInput): string | null {
  return input.snapshot?.kind === input.componentKind
    ? (input.snapshot.content ?? null)
    : null;
}

function withFootprint(
  telemetry: ReturnType<typeof invocationTelemetryColumns>,
  footprint: AgentComponentFootprint | undefined
) {
  return {
    ...telemetry,
    ...invocationFootprintColumns({ footprint, telemetry }),
  };
}

export function classifyToolInvocationKind(
  toolUse: NormalizedToolUse,
  isMcp: boolean
): InvocationKind {
  if (isMcp) {
    return AgentComponentInvocationKind.Mcp;
  }
  if (toolUse.kind === "harness") {
    return AgentComponentInvocationKind.Orchestration;
  }
  return AgentComponentInvocationKind.Tool;
}

function focusedMatches(
  focused: NormalizedInvocationDefinitionEvidence | undefined,
  expectedKind: InvocationKind,
  expectedComponentKey: string
): focused is NormalizedInvocationDefinitionEvidence {
  return (
    focused !== undefined &&
    focused.kind === expectedKind &&
    focused.normalizedName === expectedComponentKey
  );
}

function collectorEvidence(focused: NormalizedInvocationDefinitionEvidence) {
  const git = focused.gitProvenance;
  return {
    evidenceClass: git
      ? AgentComponentInvocationEvidenceClass.RepositoryCommit
      : AgentComponentInvocationEvidenceClass.CollectorSnapshot,
    pointer: {
      definitionFormat: focused.definitionFormat,
      sourcePath: git ? git.repositoryPath : focused.sourcePath,
      sourceModifiedAt: focused.sourceModifiedAt,
      capturedAt: focused.capturedAt,
      ...(git
        ? {
            repositoryFullName: git.repositoryFullName,
            repositoryCommit: git.repositoryCommit,
          }
        : {}),
    },
    content: focused.content,
    definitionHash: focused.definitionHash,
    normalizerContractVersion: focused.normalizerContractVersion,
  };
}
