export const ProvenanceRelationshipKind = {
  Contribution: "contribution",
  Comment: "comment",
  Invocation: "invocation",
  Usage: "usage",
  Production: "production",
  Reference: "reference",
} as const;
export type ProvenanceRelationshipKind =
  (typeof ProvenanceRelationshipKind)[keyof typeof ProvenanceRelationshipKind];

export const PROVENANCE_RELATIONSHIP_KIND_LABELS: Record<
  ProvenanceRelationshipKind,
  string
> = {
  [ProvenanceRelationshipKind.Contribution]: "Contributed",
  [ProvenanceRelationshipKind.Comment]: "Commented",
  [ProvenanceRelationshipKind.Invocation]: "Invoked",
  [ProvenanceRelationshipKind.Usage]: "Used",
  [ProvenanceRelationshipKind.Production]: "Produced",
  [ProvenanceRelationshipKind.Reference]: "Referenced",
};

export const RELATED_SESSION_ELIGIBLE_KINDS: readonly ProvenanceRelationshipKind[] =
  [ProvenanceRelationshipKind.Contribution, ProvenanceRelationshipKind.Comment];

export const ARTIFACT_SESSIONS_TAB_ELIGIBLE_KINDS: readonly ProvenanceRelationshipKind[] =
  [
    ProvenanceRelationshipKind.Contribution,
    ProvenanceRelationshipKind.Comment,
    ProvenanceRelationshipKind.Invocation,
    ProvenanceRelationshipKind.Usage,
    ProvenanceRelationshipKind.Production,
    ProvenanceRelationshipKind.Reference,
  ];

export function isRelatedSessionEligibleKind(
  kind: ProvenanceRelationshipKind
): boolean {
  return RELATED_SESSION_ELIGIBLE_KINDS.includes(kind);
}
