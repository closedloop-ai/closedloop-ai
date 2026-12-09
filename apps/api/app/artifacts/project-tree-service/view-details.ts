import type { BranchStatus } from "@repo/api/src/types/branch";
import type { ArtifactViewDetails } from "@repo/api/src/types/project-tree";
import { ArtifactType } from "@repo/database";
import {
  readBranchCanonicalStatusesBestEffort,
  readCommentCountsBestEffort,
} from "@/app/artifacts/project-tree-service/enrichment-reads";
import {
  fetchTagRelationsByArtifact,
  type TagRelationRow,
} from "@/app/artifacts/project-tree-service/tag-relations-read";
import { readDocumentFieldValues } from "@/app/documents/document-field-values-read";
import { fetchDocumentVersionsByArtifact } from "@/app/documents/project-tree-version-read";
import { mapTagRelations } from "@/app/tags/tag-projection-select";

export type BestEffortViewDetails = {
  branchStatuses: Map<string, BranchStatus>;
  commentCounts: Map<string, number>;
};

export async function readBestEffortViewDetails(
  rows: readonly { id: string; type: ArtifactType }[],
  organizationId: string
): Promise<BestEffortViewDetails> {
  const countedIds = rows
    .filter((row) => row.type !== ArtifactType.SESSION)
    .map((row) => row.id);
  const branchIds = rows
    .filter((row) => row.type === ArtifactType.BRANCH)
    .map((row) => row.id);
  const [commentCounts, branchStatuses] = await Promise.all([
    readCommentCountsBestEffort(organizationId, countedIds),
    readBranchCanonicalStatusesBestEffort(organizationId, branchIds),
  ]);
  return { branchStatuses, commentCounts };
}

export function rowViewDetails({
  branchStatus,
  commentCount,
  currentVersion,
  customFieldValues,
  tags,
}: {
  branchStatus: ArtifactViewDetails["branchStatus"];
  commentCount: number | undefined;
  currentVersion: number | undefined;
  customFieldValues: ArtifactViewDetails["customFieldValues"];
  tags: NonNullable<ArtifactViewDetails["tags"]>;
}): ArtifactViewDetails {
  return {
    tags,
    ...(currentVersion === undefined ? {} : { currentVersion }),
    ...(customFieldValues === undefined ? {} : { customFieldValues }),
    ...(commentCount === undefined ? {} : { commentCount }),
    ...(branchStatus === undefined ? {} : { branchStatus }),
  };
}

type ViewDetailRow = { id: string; type: ArtifactType };

export async function buildArtifactViewDetails(
  rows: ViewDetailRow[],
  organizationId: string,
  prefetchedTagRelations?: Map<string, TagRelationRow[]>,
  deferBestEffort = false
): Promise<Map<string, ArtifactViewDetails>> {
  const [required, bestEffort] = await Promise.all([
    readRequiredViewDetails(rows, organizationId, prefetchedTagRelations),
    deferBestEffort
      ? { branchStatuses: new Map(), commentCounts: new Map() }
      : readBestEffortViewDetails(rows, organizationId),
  ]);
  return assembleViewDetails(rows, required, bestEffort);
}

type RequiredViewDetails = {
  fieldValuesByArtifact: Awaited<ReturnType<typeof readDocumentFieldValues>>;
  tagRelationsByArtifact: Map<string, TagRelationRow[]>;
  versionsByArtifact: Awaited<
    ReturnType<typeof fetchDocumentVersionsByArtifact>
  >;
};

export async function readRequiredViewDetails(
  rows: ViewDetailRow[],
  organizationId: string,
  prefetchedTagRelations?: Map<string, TagRelationRow[]>
): Promise<RequiredViewDetails> {
  const documentIds = rows
    .filter((row) => row.type === ArtifactType.DOCUMENT)
    .map((row) => row.id);
  const [tagRelationsByArtifact, versionsByArtifact, fieldValuesByArtifact] =
    await Promise.all([
      prefetchedTagRelations ??
        fetchTagRelationsByArtifact(rows.map((row) => row.id)),
      fetchDocumentVersionsByArtifact(organizationId, documentIds),
      readDocumentFieldValues(organizationId, documentIds),
    ]);
  return { fieldValuesByArtifact, tagRelationsByArtifact, versionsByArtifact };
}

export function assembleViewDetails(
  rows: ViewDetailRow[],
  required: RequiredViewDetails,
  bestEffort: BestEffortViewDetails
): Map<string, ArtifactViewDetails> {
  const detailsById = new Map<string, ArtifactViewDetails>();
  for (const row of rows) {
    const tagRelations = required.tagRelationsByArtifact.get(row.id);
    detailsById.set(
      row.id,
      rowViewDetails({
        branchStatus: bestEffort.branchStatuses.get(row.id),
        commentCount: bestEffort.commentCounts.get(row.id),
        currentVersion: required.versionsByArtifact.get(row.id),
        customFieldValues:
          row.type === ArtifactType.DOCUMENT &&
          required.fieldValuesByArtifact !== null
            ? (required.fieldValuesByArtifact.get(row.id) ?? [])
            : undefined,
        tags: tagRelations ? mapTagRelations(tagRelations) : [],
      })
    );
  }
  return detailsById;
}
