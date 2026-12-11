import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import type { Units } from "./model.ts";
import type { UsageBreakdown } from "./usage-breakdown.ts";

export const Remainder = { Other: "Other", Unknown: "Unknown" } as const;
export type Remainder = (typeof Remainder)[keyof typeof Remainder];
type EvidenceRecipient = Artifact | { kind: Remainder };
type PaidArtifact = Artifact & {
  kind:
    | typeof ArtifactKind.Branch
    | typeof ArtifactKind.Document
    | typeof ArtifactKind.Issue;
};
export type Recipient = PaidArtifact | { kind: Remainder };

export const Basis = {
  Effect: "effect",
  Use: "use",
  Trace: "trace",
  Scope: "scope",
  Request: "request",
  Segment: "segment",
  Launch: "launch",
  Remainder: "remainder",
} as const;
export type Basis = (typeof Basis)[keyof typeof Basis];

export const Reason = {
  ConfirmedEffect: "confirmed_effect",
  TracedUse: "traced_use",
  TaskPreparation: "task_preparation",
  TaskFollowup: "task_followup",
  ClosedBeforeCommit: "closed_before_commit",
  ExactObject: "exact_object",
  ExplicitTask: "explicit_task",
  Worktree: "worktree",
  WorkingArtifact: "working_artifact",
  CompleteWitness: "complete_output_witness",
  PaidAction: "paid_action",
  ChildDeliverable: "child_deliverable",
  PeerWork: "peer_work",
  NoArtifact: "established_local_work",
  Orchestration: "orchestration",
  MissingEvidence: "missing_recipient_evidence",
  Conflict: "conflicting_recipient_evidence",
  UnverifiedEffect: "unverified_effect",
  MissingLaunch: "missing_launch_evidence",
  UnmeasuredWeights: "unmeasured_multiple_consumers",
  WorkspaceWrite: "workspace_write",
  WorkspaceIdentity: "workspace_identity",
  WorkspaceSplit: "workspace_even_split",
} as const;
export type Reason = (typeof Reason)[keyof typeof Reason];

export type Decision = {
  basis: Basis;
  reason: Reason;
  recipient: EvidenceRecipient;
  weight: number;
  scopeFallback?: true;
};
export type Allocation = Omit<
  Decision,
  "weight" | "scopeFallback" | "recipient"
> & {
  recipient: Recipient;
  units: Units;
  usageBreakdown?: UsageBreakdown;
  cardAdmitted: boolean;
};

export function paidRecipient(
  recipient: EvidenceRecipient
): recipient is Recipient {
  return (
    recipient.kind !== ArtifactKind.Commit &&
    recipient.kind !== ArtifactKind.PullRequest
  );
}

export function artifactRecipient(
  recipient: EvidenceRecipient
): Artifact | undefined {
  return "id" in recipient ? recipient : undefined;
}

export function recipientKey(recipient: EvidenceRecipient): string {
  const artifact = artifactRecipient(recipient);
  return artifact ? artifactKey(artifact) : recipient.kind;
}

export function decided(
  recipient: EvidenceRecipient,
  basis: Basis,
  reason: Reason
): Decision {
  return { recipient, basis, reason, weight: 1 };
}

export function unknown(reason: Reason = Reason.MissingEvidence): Decision {
  return decided({ kind: Remainder.Unknown }, Basis.Remainder, reason);
}
