import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { DocumentType } from "@repo/api/src/types/document";
import { GenericArtifactKind } from "../components/generic-artifact-surface/generic-artifact-status";
import type { ArtifactBulkRow } from "./registry";

export function documentBulkKind(type: DocumentType): ArtifactBulkKind {
  return type === DocumentType.Feature
    ? ArtifactBulkKind.Issue
    : ArtifactBulkKind.Document;
}

export function genericBulkKind(
  kind: GenericArtifactKind
): ArtifactBulkKind | null {
  return GENERIC_BULK_KIND[kind];
}

export function genericArtifactBulkRow(row: {
  id: string;
  kind: GenericArtifactKind;
  slug: string;
  title: string;
}): ArtifactBulkRow | null {
  const kind = genericBulkKind(row.kind);
  return kind
    ? { id: row.id, kind, label: row.title || row.slug || row.id }
    : null;
}

export function genericBulkPageKinds(): ArtifactBulkKind[] {
  return Object.values(GENERIC_BULK_KIND).flatMap((kind) =>
    kind === null ? [] : [kind]
  );
}

const GENERIC_BULK_KIND = {
  [GenericArtifactKind.Agent]: null,
  [GenericArtifactKind.Branch]: ArtifactBulkKind.Branch,
  [GenericArtifactKind.Document]: ArtifactBulkKind.Document,
  [GenericArtifactKind.Deployment]: ArtifactBulkKind.Deployment,
  [GenericArtifactKind.Issue]: ArtifactBulkKind.Issue,
  [GenericArtifactKind.Prototype]: null,
  [GenericArtifactKind.Session]: ArtifactBulkKind.Session,
} as const satisfies Record<GenericArtifactKind, ArtifactBulkKind | null>;
