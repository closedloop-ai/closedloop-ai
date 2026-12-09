import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import type { SourceOccurrence } from "./agent-component.ts";
import type { AgentComponentFindingsIngestDisposition } from "./agent-component-findings-disposition.ts";
import { AGENT_COMPONENT_FINDINGS_FUNNEL_COUNT_KEYS } from "./agent-component-findings-funnel.ts";
import type { AgentComponentInvocationAncestry } from "./agent-component-invocation-ancestry.ts";
import type { AgentComponentInvocationDurationFields } from "./agent-component-invocation-duration.ts";
import type { AgentComponentInvocationFindingsReadFields } from "./agent-component-invocation-findings.ts";
import { hasAgentComponentInvocationLines } from "./agent-component-invocation-lines.ts";
import type { AgentComponentInvocationTelemetryReadFields } from "./agent-component-invocation-telemetry.ts";
import { DesktopWriteLaneRejectReason } from "./desktop-write-lane.ts";
import { PR_INT_MAX } from "./session-artifact-link.ts";

export const AgentComponentInvocationKind = {
  Tool: "tool",
  Mcp: "mcp",
  Orchestration: "orchestration",
  Command: "command",
  Skill: "skill",
  Subagent: "subagent",
  Hook: "hook",
} as const;
export type AgentComponentInvocationKind =
  (typeof AgentComponentInvocationKind)[keyof typeof AgentComponentInvocationKind];

export const AgentComponentInvocationAttributionStatus = {
  Matched: "matched",
  Unresolved: "unresolved",
  Unmatched: "unmatched",
  Ambiguous: "ambiguous",
} as const;
export type AgentComponentInvocationAttributionStatus =
  (typeof AgentComponentInvocationAttributionStatus)[keyof typeof AgentComponentInvocationAttributionStatus];

export const AgentComponentInvocationEvidenceClass = {
  TranscriptSnapshot: "transcriptSnapshot",
  CollectorSnapshot: "collectorSnapshot",
  RepositoryCommit: "repositoryCommit",
  PackMembership: "packMembership",
  OtelCounter: "otelCounter",
  None: "none",
} as const;
export type AgentComponentInvocationEvidenceClass =
  (typeof AgentComponentInvocationEvidenceClass)[keyof typeof AgentComponentInvocationEvidenceClass];

export const AgentComponentInvocationAttributionSource = {
  HarnessOtel: "harnessOtel",
} as const;
export type AgentComponentInvocationAttributionSource =
  (typeof AgentComponentInvocationAttributionSource)[keyof typeof AgentComponentInvocationAttributionSource];

export const AgentComponentInvocationRelationship = {
  Direct: "direct",
  ChildSession: "childSession",
  Associated: "associated",
} as const;
export type AgentComponentInvocationRelationship =
  (typeof AgentComponentInvocationRelationship)[keyof typeof AgentComponentInvocationRelationship];

export const AgentComponentInvocationAnchorKind = {
  Event: "event",
  Agent: "agent",
  UserTurn: "userTurn",
  Timestamp: "timestamp",
  Session: "session",
} as const;
export type AgentComponentInvocationAnchorKind =
  (typeof AgentComponentInvocationAnchorKind)[keyof typeof AgentComponentInvocationAnchorKind];

export type AgentComponentInvocationAnchor =
  | {
      kind: typeof AgentComponentInvocationAnchorKind.Event;
      eventId: string;
      providerToolUseId?: string;
    }
  | {
      kind: typeof AgentComponentInvocationAnchorKind.Agent;
      agentId: string;
      externalAgentId?: string;
      transcriptFileId?: string;
    }
  | {
      kind: typeof AgentComponentInvocationAnchorKind.UserTurn;
      userTurnId: string;
    }
  | {
      kind: typeof AgentComponentInvocationAnchorKind.Timestamp;
      timestamp: string;
      ordinal: number;
    }
  | { kind: typeof AgentComponentInvocationAnchorKind.Session };

export const AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION = 1 as const;

export const AGENT_COMPONENT_INVOCATION_SYNC_TELEMETRY_PROTOCOL_VERSION =
  2 as const;

export const AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION =
  3 as const;

export const AGENT_COMPONENT_INVOCATION_SYNC_SUCCEEDED_PROTOCOL_VERSION =
  4 as const;

export const AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_PROTOCOL_VERSION =
  5 as const;

export const AGENT_COMPONENT_INVOCATION_SYNC_LINES_PROTOCOL_VERSION =
  6 as const;

export const AGENT_COMPONENT_INVOCATION_SYNC_OTEL_EVIDENCE_PROTOCOL_VERSION =
  7 as const;

export const AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_DISPOSITION_PROTOCOL_VERSION =
  8 as const;

export const AGENT_COMPONENT_INVOCATION_SYNC_DURATION_PROTOCOL_VERSION =
  9 as const;

export const AGENT_COMPONENT_INVOCATION_SYNC_TOOL_OUTCOME_PROTOCOL_VERSION =
  10 as const;

export const AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS = [
  AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_TELEMETRY_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_SUCCEEDED_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_LINES_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_OTEL_EVIDENCE_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_DISPOSITION_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_DURATION_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_TOOL_OUTCOME_PROTOCOL_VERSION,
] as const;

export type AgentComponentInvocationSyncProtocolVersion =
  (typeof AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS)[number];

export const AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_ITEMS = 25_000;
export const AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_ITEMS = 500;
export const AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_PARTS = 1000;
export const AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES = 98_304;
export const AGENT_COMPONENT_INVOCATION_SYNC_MAX_ITEM_BYTES = 131_072;
export const AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_BYTES = 524_288;
export const AGENT_COMPONENT_INVOCATION_SYNC_MAX_BATCH_BYTES = 1_048_576;
export const AGENT_COMPONENT_INVOCATION_SYNC_MAX_STAGED_BYTES = 52_428_800;
export const AGENT_COMPONENT_INVOCATION_SYNC_MAX_INFLIGHT_GENERATIONS = 5;
export const AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS = 500;

export type AgentComponentInvocationSourceFreshness = {
  sourceUpdatedAt: string;
  dataRevision: number;
  sourceSequence: number;
};

export type AgentComponentInvocationSyncItem = {
  externalInvocationId: string;
  sourceSessionId: string;
  childSessionId?: string;
  parentExternalInvocationId?: string;
  externalAgentId?: string;
  kind: AgentComponentInvocationKind;
  componentKey: string;
  rawName?: string;
  normalizedName?: string;
  relationship: AgentComponentInvocationRelationship;
  invokedAt: string | null;
  sequence: number;
  anchor: AgentComponentInvocationAnchor;
  providerInvocationId?: string;
  status: AgentComponentInvocationAttributionStatus;
  evidenceClass: AgentComponentInvocationEvidenceClass;
  definitionHash?: string;
  normalizerContractVersion?: number;
  definitionContent?: string;
  definitionFormat?: string;
  sourcePath?: string;
  sourceModifiedAt?: string;
  capturedAt?: string;
  repositoryFullName?: string;
  repositoryCommit?: string;
  packId?: string;
  branchName?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  estimatedCost?: number;
  footprintTokens?: number;
  usageMeasurement?: AgentComponentInvocationUsageMeasurement;
  linesAdded?: number;
  linesRemoved?: number;
  succeeded?: boolean;
  findingsEmitted?: number;
  findingsInvalidated?: number;
  findingsDisposition?: AgentComponentFindingsIngestDisposition;
  attributionSource?: AgentComponentInvocationAttributionSource;
} & AgentComponentInvocationDurationFields;

export type AgentComponentInvocationCompleteGeneration =
  AgentComponentInvocationSourceFreshness & {
    externalSessionId: string;
    externalGenerationId: string;
    items: AgentComponentInvocationSyncItem[];
  };

export function agentComponentInvocationGenerationHashPreimage(
  generation: Pick<
    AgentComponentInvocationCompleteGeneration,
    "externalSessionId" | "items"
  >
): string {
  const canonical = {
    externalSessionId: generation.externalSessionId,
    items: generation.items,
  };
  return stableStringify(JSON.parse(JSON.stringify(canonical)));
}

export type AgentComponentInvocationSyncPart =
  AgentComponentInvocationSourceFreshness & {
    protocolVersion: AgentComponentInvocationSyncProtocolVersion;
    externalSessionId: string;
    externalGenerationId: string;
    partIndex: number;
    partCount: number;
    partHash: string;
    items: AgentComponentInvocationSyncItem[];
  };

export type AgentComponentInvocationSyncPartWithoutHash = Omit<
  AgentComponentInvocationSyncPart,
  "partHash"
>;

export function agentComponentInvocationSyncPartHashPreimage(
  part: AgentComponentInvocationSyncPartWithoutHash
): string {
  const canonical = {
    protocolVersion: part.protocolVersion,
    externalSessionId: part.externalSessionId,
    externalGenerationId: part.externalGenerationId,
    sourceUpdatedAt: part.sourceUpdatedAt,
    dataRevision: part.dataRevision,
    sourceSequence: part.sourceSequence,
    partIndex: part.partIndex,
    partCount: part.partCount,
    items: part.items,
  };
  return stableStringify(JSON.parse(JSON.stringify(canonical)));
}

export type AgentComponentInvocationSyncBatch = {
  protocolVersion: AgentComponentInvocationSyncProtocolVersion;
  parts: AgentComponentInvocationSyncPart[];
};

export const AgentComponentInvocationSyncAckState = {
  Staged: "staged",
  Activated: "activated",
  Stale: "stale",
} as const;
export type AgentComponentInvocationSyncAckState =
  (typeof AgentComponentInvocationSyncAckState)[keyof typeof AgentComponentInvocationSyncAckState];

export const AgentComponentInvocationSyncRejectReason = {
  ProtocolUnsupported: DesktopWriteLaneRejectReason.ProtocolUnsupported,
  SessionMissing: DesktopWriteLaneRejectReason.SessionMissing,
  ValidationFailed: DesktopWriteLaneRejectReason.ValidationFailed,
  PartConflict: DesktopWriteLaneRejectReason.PartConflict,
  GenerationConflict: DesktopWriteLaneRejectReason.GenerationConflict,
  IngestionFailed: DesktopWriteLaneRejectReason.IngestionFailed,
  RateLimited: DesktopWriteLaneRejectReason.RateLimited,
} as const;
export type AgentComponentInvocationSyncRejectReason =
  (typeof AgentComponentInvocationSyncRejectReason)[keyof typeof AgentComponentInvocationSyncRejectReason];

export type AgentComponentInvocationSyncAck =
  | {
      accepted: true;
      protocolVersion: AgentComponentInvocationSyncProtocolVersion;
      externalGenerationId: string;
      partIndex: number;
      partHash: string;
      state: AgentComponentInvocationSyncAckState;
    }
  | {
      accepted: false;
      protocolVersion: AgentComponentInvocationSyncProtocolVersion;
      externalGenerationId: string;
      partIndex: number;
      partHash: string;
      reason: AgentComponentInvocationSyncRejectReason;
    };

export type AgentComponentInvocationReadRow = {
  id: string;
  externalInvocationId: string;
  sessionId: string;
  externalSessionId: string;
  sourceSessionId: string;
  childSessionId?: string;
  parentExternalInvocationId?: string;
  externalAgentId?: string;
  kind: AgentComponentInvocationKind;
  componentKey: string;
  rawName?: string;
  normalizedName?: string;
  relationship: AgentComponentInvocationRelationship;
  invokedAt: string | null;
  sequence: number;
  anchor: AgentComponentInvocationAnchor;
  providerInvocationId?: string;
  status: AgentComponentInvocationAttributionStatus;
  evidenceClass: AgentComponentInvocationEvidenceClass;
  definitionHash?: string;
  normalizerContractVersion?: number;
  definitionVersionId?: string;
  sourceOccurrence?: SourceOccurrence;
  sourcePath?: string;
  sourceModifiedAt?: string;
  capturedAt?: string;
  repositoryFullName?: string;
  repositoryCommit?: string;
  packId?: string;
  branchName?: string;
  ancestry?: AgentComponentInvocationAncestry;
  attributionSource?: AgentComponentInvocationAttributionSource;
} & AgentComponentInvocationFindingsReadFields &
  AgentComponentInvocationTelemetryReadFields &
  AgentComponentInvocationDurationFields;

export type AgentComponentInvocationReadPage = {
  items: AgentComponentInvocationReadRow[];
  total: number;
  hasMore: boolean;
  unmatchedCount: number;
  ambiguousCount: number;
  nextCursor?: string;
};

const AGENT_COMPONENT_INVOCATION_COST_SCALE = 6;

export const AGENT_COMPONENT_INVOCATION_MAX_COST = 99_999_999.999_999;

export const AGENT_COMPONENT_INVOCATION_MAX_TOKENS = Number.MAX_SAFE_INTEGER;

export const AGENT_COMPONENT_INVOCATION_COST_FACTOR =
  10 ** AGENT_COMPONENT_INVOCATION_COST_SCALE;

export function canonicalAgentComponentInvocationCost(value: number): number {
  return (
    Math.round(value * AGENT_COMPONENT_INVOCATION_COST_FACTOR) /
    AGENT_COMPONENT_INVOCATION_COST_FACTOR
  );
}

export function isCanonicalAgentComponentInvocationCost(
  value: number
): boolean {
  return (
    Number.isFinite(value) &&
    value >= 0 &&
    value <= AGENT_COMPONENT_INVOCATION_MAX_COST &&
    canonicalAgentComponentInvocationCost(value) === value
  );
}

export const AGENT_COMPONENT_INVOCATION_SUBAGENT_USAGE_KEYS = [
  "model",
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "estimatedCost",
] as const;

export const AGENT_COMPONENT_INVOCATION_TELEMETRY_KEYS = [
  ...AGENT_COMPONENT_INVOCATION_SUBAGENT_USAGE_KEYS,
  "footprintTokens",
] as const;

export const AgentComponentInvocationUsageMeasurement = {
  Measured: "measured",
  Estimated: "estimated",
} as const;

export type AgentComponentInvocationUsageMeasurement =
  (typeof AgentComponentInvocationUsageMeasurement)[keyof typeof AgentComponentInvocationUsageMeasurement];

export function hasAgentComponentInvocationSubagentUsage(
  item: Partial<AgentComponentInvocationSyncItem>
): boolean {
  return AGENT_COMPONENT_INVOCATION_SUBAGENT_USAGE_KEYS.some(
    (key) => item[key] !== undefined
  );
}

export function hasAgentComponentInvocationTelemetry(
  item: Partial<AgentComponentInvocationSyncItem>
): boolean {
  return AGENT_COMPONENT_INVOCATION_TELEMETRY_KEYS.some(
    (key) => item[key] !== undefined
  );
}

function hasAgentComponentInvocationOtelAttribution(
  item: Partial<AgentComponentInvocationSyncItem>
): boolean {
  return (
    item.evidenceClass === AgentComponentInvocationEvidenceClass.OtelCounter ||
    item.attributionSource !== undefined
  );
}

export function agentComponentInvocationSyncUsageProtocolVersionForItems(
  items: readonly Partial<AgentComponentInvocationSyncItem>[]
): AgentComponentInvocationSyncProtocolVersion {
  if (items.some((item) => item.usageMeasurement !== undefined)) {
    return AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION;
  }
  return items.some(hasAgentComponentInvocationTelemetry)
    ? AGENT_COMPONENT_INVOCATION_SYNC_TELEMETRY_PROTOCOL_VERSION
    : AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION;
}

export function agentComponentInvocationSyncProtocolVersionForItems(
  items: readonly Partial<AgentComponentInvocationSyncItem>[]
): AgentComponentInvocationSyncProtocolVersion {
  if (
    items.some(
      (item) =>
        item.succeeded !== undefined &&
        isAgentComponentInvocationKindIn(
          TOOL_RESULT_SUCCESS_BEARING_INVOCATION_KINDS,
          item.kind
        )
    )
  ) {
    return AGENT_COMPONENT_INVOCATION_SYNC_TOOL_OUTCOME_PROTOCOL_VERSION;
  }
  if (items.some((item) => item.durationMs !== undefined)) {
    return AGENT_COMPONENT_INVOCATION_SYNC_DURATION_PROTOCOL_VERSION;
  }
  if (items.some((item) => item.findingsDisposition !== undefined)) {
    return AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_DISPOSITION_PROTOCOL_VERSION;
  }
  if (items.some(hasAgentComponentInvocationOtelAttribution)) {
    return AGENT_COMPONENT_INVOCATION_SYNC_OTEL_EVIDENCE_PROTOCOL_VERSION;
  }
  if (items.some(hasAgentComponentInvocationLines)) {
    return AGENT_COMPONENT_INVOCATION_SYNC_LINES_PROTOCOL_VERSION;
  }
  if (items.some(hasAgentComponentInvocationFindings)) {
    return AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_PROTOCOL_VERSION;
  }
  if (items.some((item) => item.succeeded !== undefined)) {
    return AGENT_COMPONENT_INVOCATION_SYNC_SUCCEEDED_PROTOCOL_VERSION;
  }
  return agentComponentInvocationSyncUsageProtocolVersionForItems(items);
}

export function isSupportedAgentComponentInvocationSyncProtocolVersion(
  value: unknown
): value is AgentComponentInvocationSyncProtocolVersion {
  return AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS.some(
    (version) => version === value
  );
}

export function normalizeAgentComponentInvocationKey(key: string): string {
  return key.toLowerCase();
}

export const USAGE_BEARING_INVOCATION_KINDS: ReadonlySet<AgentComponentInvocationKind> =
  new Set([
    AgentComponentInvocationKind.Subagent,
    AgentComponentInvocationKind.Skill,
    AgentComponentInvocationKind.Command,
  ]);

export const LINE_BEARING_INVOCATION_KINDS: ReadonlySet<AgentComponentInvocationKind> =
  new Set([
    AgentComponentInvocationKind.Tool,
    AgentComponentInvocationKind.Mcp,
    AgentComponentInvocationKind.Orchestration,
  ]);

export const SUCCESS_BEARING_INVOCATION_KINDS: ReadonlySet<AgentComponentInvocationKind> =
  new Set([
    AgentComponentInvocationKind.Hook,
    AgentComponentInvocationKind.Tool,
    AgentComponentInvocationKind.Mcp,
    AgentComponentInvocationKind.Orchestration,
  ]);

export const TOOL_RESULT_SUCCESS_BEARING_INVOCATION_KINDS: ReadonlySet<AgentComponentInvocationKind> =
  new Set(
    [...SUCCESS_BEARING_INVOCATION_KINDS].filter(
      (kind) => kind !== AgentComponentInvocationKind.Hook
    )
  );

export function isAgentComponentInvocationKindIn(
  kinds: ReadonlySet<AgentComponentInvocationKind>,
  value: string | null | undefined
): boolean {
  return Object.values(AgentComponentInvocationKind).some(
    (kind) => kind === value && kinds.has(kind)
  );
}

export function agentComponentInvocationContractVersion(
  value: number | bigint | string | null | undefined
): number | undefined {
  if (value == null) {
    return;
  }
  if (typeof value === "string" && value.trim().length === 0) {
    return;
  }
  const parsed = Number(value);
  const withinWireBounds =
    Number.isSafeInteger(parsed) && parsed > 0 && parsed <= PR_INT_MAX;
  return withinWireBounds ? parsed : undefined;
}

export const AGENT_COMPONENT_INVOCATION_FINDINGS_KEYS =
  AGENT_COMPONENT_FINDINGS_FUNNEL_COUNT_KEYS;

export function hasAgentComponentInvocationFindings(
  item: Partial<AgentComponentInvocationSyncItem>
): boolean {
  return AGENT_COMPONENT_INVOCATION_FINDINGS_KEYS.some(
    (key) => item[key] !== undefined
  );
}
