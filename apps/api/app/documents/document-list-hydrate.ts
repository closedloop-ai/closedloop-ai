import {
  CustomFieldEntityType,
  type CustomFieldValueDetail,
} from "@repo/api/src/types/custom-field";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { customFieldValuesService } from "@/app/custom-fields/values-service";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";
import type { CompiledListQuery } from "@/lib/list-compiler/compile-list-query";
import { orderRowsBy } from "@/lib/order-rows-by";
import { readDocumentListDependencyCounts } from "./document-list-dependency-counts";
import { readDocumentListCandidateIds } from "./document-list-offset-read";
import { readDocumentListParentIds } from "./document-list-parent-ids";
import { attachCustomFieldValues } from "./document-list-query";
import {
  documentListIncludeWithContext,
  type RawDocumentWithContext,
  toDocumentWithProject,
} from "./document-utils";

export const DOCUMENT_HYDRATION_CHUNK = 1000;

export async function hydrateDocumentList(
  ids: readonly string[],
  organizationId: string,
  options: {
    withCustomFields: boolean;
    withDependencyCounts: boolean;
    withParentIds: boolean;
    admittedBy?: CompiledListQuery;
  }
): Promise<DocumentWithProject[]> {
  if (ids.length === 0) {
    return [];
  }
  const rows: RawDocumentWithContext[] = [];
  const values: CustomFieldValueDetail[] = [];
  const dependencyCounts = new Map<string, number>();
  const parentIds = new Map<string, string>();
  for (let start = 0; start < ids.length; start += DOCUMENT_HYDRATION_CHUNK) {
    const chunk = ids.slice(start, start + DOCUMENT_HYDRATION_CHUNK);
    const [chunkRows, chunkCounts, chunkValues, chunkParents] =
      await Promise.all([
        withDb((db) =>
          db.artifact.findMany({
            where: {
              id: { in: chunk },
              organizationId,
              AND: [sourceVisibleArtifactWhere(organizationId)],
            },
            include: documentListIncludeWithContext,
          })
        ),
        options.withDependencyCounts
          ? readDocumentListDependencyCounts(organizationId, chunk)
          : undefined,
        options.withCustomFields
          ? customFieldValuesService.getValuesForEntity(
              CustomFieldEntityType.Document,
              chunk,
              organizationId
            )
          : undefined,
        options.withParentIds
          ? readDocumentListParentIds(organizationId, chunk)
          : undefined,
      ]);
    rows.push(...chunkRows);
    for (const [id, parentId] of chunkParents ?? []) {
      parentIds.set(id, parentId);
    }
    for (const [id, count] of chunkCounts ?? []) {
      dependencyCounts.set(id, count);
    }
    for (const value of chunkValues ?? []) {
      values.push(value);
    }
  }
  const admitted =
    options.admittedBy &&
    new Set(
      await readDocumentListCandidateIds(
        options.admittedBy,
        rows.map((row) => row.id)
      )
    );
  const order = admitted ? ids.filter((id) => admitted.has(id)) : [...ids];
  const documents = orderRowsBy(rows, order).map((row) =>
    withParentArtifactId(
      withDependencyCount(toDocumentWithProject(row), dependencyCounts),
      parentIds
    )
  );
  return options.withCustomFields
    ? attachCustomFieldValues(documents, values)
    : documents;
}

function withDependencyCount(
  document: DocumentWithProject,
  counts: ReadonlyMap<string, number>
): DocumentWithProject {
  const dependencyCount = counts.get(document.id);
  return dependencyCount === undefined
    ? document
    : { ...document, dependencyCount };
}

function withParentArtifactId(
  document: DocumentWithProject,
  parents: ReadonlyMap<string, string>
): DocumentWithProject {
  const parentArtifactId = parents.get(document.id);
  return parentArtifactId === undefined
    ? document
    : { ...document, parentArtifactId };
}
