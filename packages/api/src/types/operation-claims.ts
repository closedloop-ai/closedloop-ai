import type { OperationKind } from "./attribution-evidence.ts";

export const OPERATION_EVIDENCE_EXTRACTOR_VERSION = 4 as const;

export const IMPLEMENTATION_JOIN_EXTRACTOR_VERSION = 3 as const;

export const OPERATION_EVIDENCE_MAX_CLAIM_BYTES = 49_152 as const;

export const MAX_CANDIDATE_REQUEST_KEYS = 50 as const;

export const MAX_UNSUPPORTED_TOOL_NAMES = 50 as const;

export const ToolResultState = {
  Present: "present",
  Error: "error",
  Missing: "missing",
  SourceTruncated: "sourceTruncated",
} as const;
export type ToolResultState =
  (typeof ToolResultState)[keyof typeof ToolResultState];

export const OperationClaimSource = {
  ClosedloopMcp: "closedloopMcp",
  Shell: "shell",
  Reference: "reference",
  ImplementationJoin: "implementationJoin",
} as const;
export type OperationClaimSource =
  (typeof OperationClaimSource)[keyof typeof OperationClaimSource];

export type OperationClaimTarget = {
  key: string;
  slug?: string;
  uuid?: string;
};

export type OperationClaimResultEntity = {
  id?: string;
  slug?: string;
  version?: number;
};

export type OperationClaim = {
  claimKey: string;
  ambiguous?: boolean;
  source: OperationClaimSource;
  toolName?: string;
  operationKind?: OperationKind;
  providerCallId?: string;
  inputTargets?: OperationClaimTarget[];
  relatedTargets?: OperationClaimTarget[];
  resultState?: ToolResultState;
  operationIds?: string[];
  primaryResultEntity?: OperationClaimResultEntity;
  nestedReferenceSlugs?: string[];
  referenceSlug?: string;
  branch?: string;
  requestKeys?: string[];
  agentId?: string;
  requestKey?: string;
  candidateRequestKeys?: string[];
  requestUnresolved?: true;
  invokedAt?: string;
  resultAt?: string;
  requestFingerprint?: string;
};

export type OperationEvidenceCoverage = {
  harness: string;
  harnessVersion?: string;
  evidencePathSupported: boolean;
  closedloopMcpCalls: number;
  shellCallsWithOperationIds: number;
  directApiShellCommands: number;
  unsupportedToolNames: Record<string, number>;
  claimsDroppedByCap: number;
};

export type OperationEvidencePage = {
  index: number;
  total: number;
};

export type SessionOperationEvidence = {
  extractorVersion: number;
  digest: string;
  coverage: OperationEvidenceCoverage;
  claims: OperationClaim[];
  page?: OperationEvidencePage;
};
