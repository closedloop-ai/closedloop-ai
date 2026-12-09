import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import { DocumentType } from "@repo/api/src/types/document";
import { DOCUMENT_COST_SUBTYPES } from "@repo/api/src/types/document-costs";
import {
  artifactCostScope,
  artifactSummaryScope,
  MineIdentity,
} from "@repo/app/artifacts/components/artifact-summary-scope";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import type { ProjectArtifactListProps } from "../components/project-artifact-list-props";

type ProjectArtifactCategory = NonNullable<
  ProjectArtifactListProps["category"]
>;

const CATEGORY_TYPES: Readonly<
  Record<ProjectArtifactCategory, readonly DocumentType[]>
> = {
  all: DOCUMENT_COST_SUBTYPES,
  documents: [DocumentType.Prd],
  issues: [DocumentType.Feature],
  plans: [DocumentType.ImplementationPlan],
  branches: [],
};

const KIND_TYPES: Readonly<Record<string, readonly DocumentType[]>> = {
  [ArtifactKind.Document]: [
    DocumentType.Prd,
    DocumentType.ImplementationPlan,
    DocumentType.Doc,
  ],
  [ArtifactKind.Issue]: [DocumentType.Feature],
};

export function projectArtifactCostScope({
  category,
  controller,
  currentUserId,
  customFields,
}: {
  category: ProjectArtifactCategory;
  controller: Pick<
    ArtifactListShellController,
    | "filters"
    | "dateDimension"
    | "customFieldFilters"
    | "extensionFilters"
    | "extensionColumns"
  >;
  currentUserId: string;
  customFields: readonly CustomFieldWithOptions[];
}) {
  const { kinds } = controller.filters;
  const kindTypes = new Set(kinds.flatMap((kind) => KIND_TYPES[kind] ?? []));
  const types = CATEGORY_TYPES[category].filter(
    (type) => kinds.length === 0 || kindTypes.has(type)
  );
  return artifactCostScope(
    artifactSummaryScope(
      { ...controller, filters: { ...controller.filters, kinds: [] } },
      currentUserId,
      { types },
      ArtifactKind.Document,
      customFields,
      MineIdentity.Owner
    )
  );
}
