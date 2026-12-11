import {
  ACTIVITY_PHASE,
  type ActivityPhase,
} from "@repo/api/src/types/activity-phase";
import type { UsageAssociationMethod } from "@repo/api/src/types/attribution-evidence";

export type AllocationUnit = {
  sourceKey: string;
  agentId: string | null;
  priceKey: string;
  category: string;
  tokens: number;
};

export type RecipientShare = {
  recipientKey: string;
  provenTokens: number;
  estimatedTokens: number;
  unpricedProvenTokens?: number;
};

export type BucketAllocation = {
  priceKey: string;
  category: string;
  totalTokens: number;
  unattributedTokens: number;
  shares: RecipientShare[];
};

export type Allocation = {
  totalTokens: number;
  unattributedTokens: number;
  buckets: BucketAllocation[];
  recipients: RecipientShare[];
};

export type PricedShare = {
  recipientKey: string;
  provenMicros: number;
  estimatedMicros: number;
};

export type PricedBucket = {
  priceKey: string;
  unattributedMicros: number;
  shares: PricedShare[];
};

export type PricedAllocation = {
  totalMicros: number;
  unattributedMicros: number;
  buckets: PricedBucket[];
  recipients: PricedShare[];
};

export const ReconciliationFailureKind = {
  DuplicateSource: "duplicate_source",
  AmbiguousSource: "ambiguous_source",
  DuplicateRecipient: "duplicate_recipient",
  InvalidTokens: "invalid_tokens",
  UnknownSource: "unknown_source",
  UnknownRecipient: "unknown_recipient",
  ProvenExceedsMeasured: "proven_exceeds_measured",
  InvalidPrice: "invalid_price",
} as const;
export type ReconciliationFailureKind =
  (typeof ReconciliationFailureKind)[keyof typeof ReconciliationFailureKind];

export type ReconciliationFailure = {
  kind: ReconciliationFailureKind;
  sourceKey?: string;
  recipientKey?: string;
  priceKey?: string;
  category?: string;
};

export const UsageOperationClass = {
  Plan: "plan",
  Comment: "comment",
  Implementation: "implementation",
} as const;
export type UsageOperationClass =
  (typeof UsageOperationClass)[keyof typeof UsageOperationClass];

export const PHASE_OPERATION_CLASS: Record<
  ActivityPhase,
  UsageOperationClass | null
> = {
  [ACTIVITY_PHASE.Explore]: null,
  [ACTIVITY_PHASE.Plan]: UsageOperationClass.Plan,
  [ACTIVITY_PHASE.Implement]: UsageOperationClass.Implementation,
  [ACTIVITY_PHASE.Review]: UsageOperationClass.Comment,
  [ACTIVITY_PHASE.Validate]: UsageOperationClass.Implementation,
  [ACTIVITY_PHASE.Rework]: UsageOperationClass.Implementation,
  [ACTIVITY_PHASE.Other]: null,
  [ACTIVITY_PHASE.Idle]: null,
};

export type UsageObservation = AllocationUnit & {
  atMs: number;
  requestKeys: readonly string[];
};

export type AssociationSegment = {
  agentId: string | null;
  phase: string;
  startMs: number;
  endMs: number;
  workItemRef: string | null;
};

export type QualifyingOperation = {
  recipientKey: string;
  operationClass: UsageOperationClass;
  agentId: string | null;
  atMs: number | null;
  requestKey: string | null;
  candidateRequestKeys?: readonly string[];
  requestUnresolved?: boolean;
};

export type UsageProof = {
  sourceKey: string;
  recipientKey: string;
  tokens: number;
  method: UsageAssociationMethod;
};

export type AssociateUsageInput = {
  units: readonly UsageObservation[];
  segments: readonly AssociationSegment[];
  operations: readonly QualifyingOperation[];
  workItemRecipients: ReadonlyMap<string, string>;
};

export const UnprovenUsageReason = {
  MultiTargetRequest: "multiTargetRequest",
  NoQualifyingEvidence: "noQualifyingEvidence",
} as const;
export type UnprovenUsageReason =
  (typeof UnprovenUsageReason)[keyof typeof UnprovenUsageReason];

export type UnprovenUsage = { sourceKey: string; reason: UnprovenUsageReason };
