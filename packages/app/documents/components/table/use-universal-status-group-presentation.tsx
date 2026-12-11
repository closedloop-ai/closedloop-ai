"use client";

import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { sectionIcon } from "@repo/app/documents/components/table/group-section-icon";
import { normalizeBranchStatus } from "@repo/app/documents/components/table/row-type-registry";
import type { DocumentGridGroup } from "@repo/app/documents/lib/documents-grid-groups";
import type { GroupSectionDescriptor } from "@repo/app/documents/lib/group-by";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { presentArtifactStatusBand } from "@repo/app/shared/components/artifact-status/artifact-status-group-band";
import {
  artifactStatusFacet,
  documentStatusFacet,
  sessionStatusFacet,
} from "@repo/app/shared/lib/artifact-status-adapter";
import { useMemo } from "react";

export function useUniversalStatusGroupPresentation(
  groupBy: GroupByMode,
  sections: DocumentGridGroup[]
) {
  return useMemo(
    () =>
      sections.map((section) => {
        const facet =
          groupBy === GroupByMode.Status
            ? statusGroupFacet(section.descriptor)
            : null;
        return facet
          ? presentArtifactStatusBand(section, facet)
          : { ...section, icon: sectionIcon(section.descriptor) };
      }),
    [groupBy, sections]
  );
}

function statusGroupFacet(descriptor: GroupSectionDescriptor) {
  if (
    descriptor.mode !== GroupByMode.Status ||
    descriptor.status === undefined
  ) {
    return null;
  }
  const raw = descriptor.status;
  if (raw === IssueStatus.InReview) {
    return documentStatusFacet(DocumentType.Feature, raw);
  }
  switch (descriptor.artifactType) {
    case DocumentType.Feature:
      return documentStatusFacet(DocumentType.Feature, raw);
    case DocumentType.Prd:
    case DocumentType.Doc:
    case DocumentType.ImplementationPlan:
    case DocumentType.Template:
      return documentStatusFacet(descriptor.artifactType, raw);
    case ArtifactType.Branch:
      return artifactStatusFacet(
        ArtifactStatusVocabulary.Branch,
        raw === null ? raw : (normalizeBranchStatus(raw) ?? raw)
      );
    case ArtifactType.Session:
      return sessionStatusFacet(raw);
    default:
      return null;
  }
}
