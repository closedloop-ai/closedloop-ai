import {
  DocumentStatus,
  DocumentType,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { ArtifactType, withDb } from "@repo/database";
import { generateSlug } from "@/app/documents/document-utils";

export function seedTemplateRow(
  organizationId: string,
  createdById: string,
  name = "Org standalone template"
) {
  return withDb((db) =>
    db.artifact.create({
      data: {
        type: ArtifactType.DOCUMENT,
        subtype: DocumentType.Template,
        templateForType: DocumentType.Prd,
        organizationId,
        projectId: null,
        createdById,
        name,
        slug: generateSlug(),
        status: DocumentStatus.Draft,
        document: {
          create: {
            templateForType: DocumentType.Prd,
            latestVersion: 1,
            repositorySnapshot: {
              repositories: [],
              source: SnapshotSource.None,
            },
          },
        },
      },
      select: { id: true, projectId: true },
    })
  );
}
