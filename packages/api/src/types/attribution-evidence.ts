export const ATTRIBUTION_CONTRACT_VERSION = 1 as const;

export const OPERATION_ID_PREFIX = "clop_" as const;

export const OperationEvidenceHeader = {
  McpClient: "x-closedloop-client",
  ClientCallId: "x-closedloop-client-call-id",
  RequestFingerprint: "x-closedloop-request-fingerprint",
} as const;

export const MCP_CLIENT_HEADER_VALUE = "mcp" as const;

export const MAX_SYNCED_OPERATION_CLAIMS = 500 as const;

export const AttributionRelationshipKind = {
  Reference: "reference",
  Usage: "usage",
  Creation: "creation",
  Revision: "revision",
  CommentReview: "commentReview",
  Implementation: "implementation",
  Unresolved: "unresolved",
} as const;
export type AttributionRelationshipKind =
  (typeof AttributionRelationshipKind)[keyof typeof AttributionRelationshipKind];

export const OperationReceiptOutcome = {
  Committed: "committed",
  NoOp: "noOp",
  Rejected: "rejected",
} as const;
export type OperationReceiptOutcome =
  (typeof OperationReceiptOutcome)[keyof typeof OperationReceiptOutcome];

export const OperationEvidenceOutcome = {
  ...OperationReceiptOutcome,
  Errored: "errored",
  Canceled: "canceled",
  MissingResult: "missingResult",
  Truncated: "truncated",
  Ambiguous: "ambiguous",
  AwaitingReceipt: "awaitingReceipt",
  DuplicateInLineage: "duplicateInLineage",
} as const;
export type OperationEvidenceOutcome =
  (typeof OperationEvidenceOutcome)[keyof typeof OperationEvidenceOutcome];

export const OperationKind = {
  Read: "read",
  List: "list",
  Search: "search",
  Create: "create",
  CreateVersion: "createVersion",
  UpdateFields: "updateFields",
  Comment: "comment",
  LinkCreate: "linkCreate",
  LinkDelete: "linkDelete",
  Tag: "tag",
  Untag: "untag",
  Attach: "attach",
  Detach: "detach",
  Move: "move",
  ProjectWrite: "projectWrite",
  Delete: "delete",
  Rate: "rate",
  LiveDraftReset: "liveDraftReset",
  DesktopSync: "desktopSync",
  Telemetry: "telemetry",
  SettingsWrite: "settingsWrite",
  OrganizationWrite: "organizationWrite",
  LoopWrite: "loopWrite",
  SessionMeshWrite: "sessionMeshWrite",
  Unsupported: "unsupported",
} as const;
export type OperationKind = (typeof OperationKind)[keyof typeof OperationKind];

export const OperationSource = {
  Mcp: "mcp",
  Api: "api",
  Shell: "shell",
  TranscriptOnly: "transcriptOnly",
  HistoricalRecord: "historicalRecord",
  Repository: "repository",
} as const;
export type OperationSource =
  (typeof OperationSource)[keyof typeof OperationSource];

export const UnresolvedReason = {
  MissingResult: "missingResult",
  SourceTruncated: "sourceTruncated",
  AmbiguousToolId: "ambiguousToolId",
  AwaitingReceipt: "awaitingReceipt",
  UnresolvedTarget: "unresolvedTarget",
  NoSessionOwner: "noSessionOwner",
  MultipleCandidates: "multipleCandidates",
  Errored: "errored",
  Canceled: "canceled",
  Rejected: "rejected",
  NoOp: "noOp",
  DuplicateInLineage: "duplicateInLineage",
  UnsupportedOperation: "unsupportedOperation",
} as const;
export type UnresolvedReason =
  (typeof UnresolvedReason)[keyof typeof UnresolvedReason];

export const UsageTokenCategory = {
  Input: "input",
  Output: "output",
  CacheRead: "cacheRead",
  CacheWrite: "cacheWrite",
} as const;
export type UsageTokenCategory =
  (typeof UsageTokenCategory)[keyof typeof UsageTokenCategory];

export const UsageAssociationMethod = {
  RequestReceipt: "requestReceipt",
  AgentPhaseRun: "agentPhaseRun",
  WorkItemRef: "workItemRef",
} as const;
export type UsageAssociationMethod =
  (typeof UsageAssociationMethod)[keyof typeof UsageAssociationMethod];

export type AttributionArtifactIdentity = {
  organizationId?: string;
  artifactId?: string;
  artifactType?: string;
  observedSlug?: string;
  observedUuid?: string;
};

export type AttributionOperationIdentity = {
  operationId?: string;
  providerCallId?: string;
  source: OperationSource;
  sessionId?: string;
  agentId?: string;
  operationKind: OperationKind;
  outcome: OperationEvidenceOutcome;
};

export type AttributionDurableResult = {
  createdArtifactId?: string;
  versionNumber?: number;
  changedFields?: string[];
  commentId?: string;
  linkId?: string;
  repositoryOutput?: { repository: string; headRef: string };
};

export type AttributionEvidenceAnchor = {
  toolName?: string;
  providerToolUseId?: string;
  recordOrdinal?: number;
};

export type AttributionRelationshipEvidence = {
  evidenceId: string;
  kind: AttributionRelationshipKind;
  target: AttributionArtifactIdentity;
  operation?: AttributionOperationIdentity;
  durableResult?: AttributionDurableResult;
  unresolvedReason?: UnresolvedReason;
  anchors?: AttributionEvidenceAnchor[];
};

export type AttributionUsageIdentity = {
  sourceKey: string;
  sessionId: string;
  agentId?: string;
  model: string;
  category: UsageTokenCategory;
  tokens: number;
  occurredAt: string;
  priced: boolean;
};

export type AttributionUsageAssociation = {
  sourceKey: string;
  recipientKey: string;
  phase: string;
  evidenceId: string;
  method: UsageAssociationMethod;
  limitation?: string;
};

export type AttributionCoverage = {
  measuredTokens: number;
  provenTokens: number;
  estimatedTokens: number;
  unattributedTokens: number;
  unpricedTokens: number;
  allocatedCostMicros?: number;
  sessionCostGapMicros?: number;
  unresolvedOperations: number;
  unsupportedOperations: number;
  extractionComplete: boolean;
};

export type AttributionRevision = {
  contractVersion: number;
  policyVersion: number;
  extractorVersion: number;
  effectiveAt?: string;
};

export type OperationReceipt = {
  operationId: string;
  outcome: string;
};

export type SessionLinkAttributionEvidence = {
  contractVersion: number;
  policyVersion: number;
  extractorVersion: number;
  relationshipKind: AttributionRelationshipKind;
  operations: SessionLinkAttributionOperation[];
};

export type SessionLinkAttributionOperation = {
  operationId?: string;
  relationshipKind: AttributionRelationshipKind;
  operationKind: OperationKind;
  outcome: OperationEvidenceOutcome;
  durableResult?: AttributionDurableResult;
};

const OPERATION_ID_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function formatOperationId(receiptId: string): string {
  return `${OPERATION_ID_PREFIX}${receiptId}`;
}

export function parseOperationId(value: string): string | null {
  if (!value.startsWith(OPERATION_ID_PREFIX)) {
    return null;
  }
  const receiptId = value.slice(OPERATION_ID_PREFIX.length).toLowerCase();
  return OPERATION_ID_UUID.test(receiptId) ? receiptId : null;
}

const KNOWN_RECEIPT_OUTCOMES: readonly string[] = Object.values(
  OperationReceiptOutcome
);

function isOperationReceiptOutcome(
  value: string
): value is OperationReceiptOutcome {
  return KNOWN_RECEIPT_OUTCOMES.includes(value);
}

export function parseOperationReceiptOutcome(
  value: string
): OperationReceiptOutcome | "unknown" {
  return isOperationReceiptOutcome(value) ? value : "unknown";
}
