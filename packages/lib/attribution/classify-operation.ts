import {
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  UnresolvedReason,
} from "@repo/api/src/types/attribution-evidence";

export const ATTRIBUTION_POLICY_VERSION = 1 as const;

export type OperationClassificationInput = {
  operationKind: OperationKind;
  outcome: OperationEvidenceOutcome;
  targetMatched: boolean;
  contentChanged?: boolean;
  changedFields?: readonly string[];
};

export type OperationClassification = {
  kind: AttributionRelationshipKind;
  unresolvedReason?: UnresolvedReason;
};

const UNRESOLVED_REASON_BY_OUTCOME: Record<
  Exclude<OperationEvidenceOutcome, typeof OperationEvidenceOutcome.Committed>,
  UnresolvedReason
> = {
  [OperationEvidenceOutcome.NoOp]: UnresolvedReason.NoOp,
  [OperationEvidenceOutcome.Rejected]: UnresolvedReason.Rejected,
  [OperationEvidenceOutcome.Errored]: UnresolvedReason.Errored,
  [OperationEvidenceOutcome.Canceled]: UnresolvedReason.Canceled,
  [OperationEvidenceOutcome.MissingResult]: UnresolvedReason.MissingResult,
  [OperationEvidenceOutcome.Truncated]: UnresolvedReason.SourceTruncated,
  [OperationEvidenceOutcome.Ambiguous]: UnresolvedReason.MultipleCandidates,
  [OperationEvidenceOutcome.AwaitingReceipt]: UnresolvedReason.AwaitingReceipt,
  [OperationEvidenceOutcome.DuplicateInLineage]:
    UnresolvedReason.DuplicateInLineage,
};

type CommittedRule = (
  input: OperationClassificationInput
) => OperationClassification;

const usage: CommittedRule = () => ({
  kind: AttributionRelationshipKind.Usage,
});
const unsupported: CommittedRule = () =>
  unresolved(UnresolvedReason.UnsupportedOperation);

const COMMITTED_RULE_BY_KIND: Record<OperationKind, CommittedRule> = {
  [OperationKind.Read]: usage,
  [OperationKind.List]: usage,
  [OperationKind.Search]: usage,
  [OperationKind.Create]: () => ({
    kind: AttributionRelationshipKind.Creation,
  }),
  [OperationKind.CreateVersion]: (input) =>
    input.contentChanged === true
      ? { kind: AttributionRelationshipKind.Revision }
      : unresolved(UnresolvedReason.NoOp),
  [OperationKind.UpdateFields]: (input) =>
    (input.changedFields?.length ?? 0) > 0
      ? { kind: AttributionRelationshipKind.Revision }
      : unresolved(UnresolvedReason.NoOp),
  [OperationKind.Comment]: () => ({
    kind: AttributionRelationshipKind.CommentReview,
  }),
  [OperationKind.LinkCreate]: unsupported,
  [OperationKind.LinkDelete]: unsupported,
  [OperationKind.Tag]: unsupported,
  [OperationKind.Untag]: unsupported,
  [OperationKind.Attach]: unsupported,
  [OperationKind.Detach]: unsupported,
  [OperationKind.Move]: unsupported,
  [OperationKind.ProjectWrite]: unsupported,
  [OperationKind.Delete]: unsupported,
  [OperationKind.Rate]: unsupported,
  [OperationKind.LiveDraftReset]: unsupported,
  [OperationKind.DesktopSync]: unsupported,
  [OperationKind.Telemetry]: unsupported,
  [OperationKind.SettingsWrite]: unsupported,
  [OperationKind.OrganizationWrite]: unsupported,
  [OperationKind.LoopWrite]: unsupported,
  [OperationKind.SessionMeshWrite]: unsupported,
  [OperationKind.Unsupported]: unsupported,
};

export function classifyOperation(
  input: OperationClassificationInput
): OperationClassification {
  if (!input.targetMatched) {
    return { kind: AttributionRelationshipKind.Reference };
  }
  if (input.outcome === OperationEvidenceOutcome.Committed) {
    return COMMITTED_RULE_BY_KIND[input.operationKind](input);
  }
  return unresolved(UNRESOLVED_REASON_BY_OUTCOME[input.outcome]);
}

export function qualifiesForProduction(
  kind: AttributionRelationshipKind
): boolean {
  return kind === AttributionRelationshipKind.Creation;
}

export function qualifiesForWritingCost(
  kind: AttributionRelationshipKind
): boolean {
  return (
    kind === AttributionRelationshipKind.Creation ||
    kind === AttributionRelationshipKind.Revision
  );
}

export function qualifiesForAllocationRecipient(
  kind: AttributionRelationshipKind
): boolean {
  return (
    kind === AttributionRelationshipKind.Implementation ||
    qualifiesForWritingCost(kind)
  );
}

function unresolved(reason: UnresolvedReason): OperationClassification {
  return {
    kind: AttributionRelationshipKind.Unresolved,
    unresolvedReason: reason,
  };
}
