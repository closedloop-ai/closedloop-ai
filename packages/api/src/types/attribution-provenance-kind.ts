import { AttributionRelationshipKind } from "./attribution-evidence";
import { ProvenanceRelationshipKind } from "./provenance-relationship";

export const RELATIONSHIP_STRENGTH: readonly AttributionRelationshipKind[] = [
  AttributionRelationshipKind.Creation,
  AttributionRelationshipKind.Revision,
  AttributionRelationshipKind.Implementation,
  AttributionRelationshipKind.CommentReview,
  AttributionRelationshipKind.Usage,
  AttributionRelationshipKind.Reference,
  AttributionRelationshipKind.Unresolved,
];

export const EVIDENCE_TO_PROVENANCE_KIND: Record<
  AttributionRelationshipKind,
  ProvenanceRelationshipKind
> = {
  [AttributionRelationshipKind.Creation]:
    ProvenanceRelationshipKind.Contribution,
  [AttributionRelationshipKind.Revision]:
    ProvenanceRelationshipKind.Contribution,
  [AttributionRelationshipKind.Implementation]:
    ProvenanceRelationshipKind.Contribution,
  [AttributionRelationshipKind.CommentReview]:
    ProvenanceRelationshipKind.Comment,
  [AttributionRelationshipKind.Usage]: ProvenanceRelationshipKind.Usage,
  [AttributionRelationshipKind.Reference]: ProvenanceRelationshipKind.Reference,
  [AttributionRelationshipKind.Unresolved]:
    ProvenanceRelationshipKind.Reference,
};

const KNOWN_EVIDENCE_KINDS: readonly string[] = Object.values(
  AttributionRelationshipKind
);

function isEvidenceKind(value: string): value is AttributionRelationshipKind {
  return KNOWN_EVIDENCE_KINDS.includes(value);
}

export function evidenceProvenanceKind(
  relationshipKind: string
): ProvenanceRelationshipKind | undefined {
  return isEvidenceKind(relationshipKind)
    ? EVIDENCE_TO_PROVENANCE_KIND[relationshipKind]
    : undefined;
}

export function provenanceKindStrength(
  kind: ProvenanceRelationshipKind
): number {
  const index = RELATIONSHIP_STRENGTH.findIndex(
    (relationship) => EVIDENCE_TO_PROVENANCE_KIND[relationship] === kind
  );
  return index === -1 ? RELATIONSHIP_STRENGTH.length : index;
}
