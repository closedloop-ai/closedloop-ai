"use client";

import { DISPLAYED_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status";
import type {
  CustomFieldReferenceTarget,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import {
  buildDocumentsKeysetGroups,
  documentsKeysetGroupLabels,
} from "@repo/app/documents/lib/documents-keyset-groups";
import type {
  ArtifactGroupOrder,
  ArtifactListColumnExtension,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type {
  ArtifactKind,
  GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import type { PagedListCellState } from "@repo/app/shared/lib/paged-list-source";
import { useMemo } from "react";

export function useDocumentsKeysetGroupProjection({
  artifactKind,
  artifacts,
  cells,
  customFields,
  documents,
  extensionColumns,
  groupBy,
  groupOrder,
  headers,
  references,
  secondaryGroupBy,
  secondaryGroupOrder,
  showEmptyGroups,
  showEmptySubgroups,
  users,
}: {
  artifactKind?: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  artifacts: readonly GenericArtifact[];
  cells: Readonly<Record<string, PagedListCellState<DocumentWithProject>>>;
  customFields: readonly CustomFieldWithOptions[];
  documents: readonly DocumentWithProject[];
  extensionColumns?: readonly ArtifactListColumnExtension[];
  groupBy: string;
  groupOrder: ArtifactGroupOrder;
  headers: readonly ListGroupHeader[] | undefined;
  references: readonly CustomFieldReferenceTarget[];
  secondaryGroupBy: string;
  secondaryGroupOrder: ArtifactGroupOrder;
  showEmptyGroups: boolean;
  showEmptySubgroups: boolean;
  users: readonly { id: string; name: string }[] | undefined;
}) {
  return useMemo(() => {
    if (headers === undefined) {
      return undefined;
    }
    const labels = (
      field: string,
      includeUnknownStatus: boolean,
      levelHeaders: readonly ListGroupHeader[]
    ) =>
      documentsKeysetGroupLabels({
        field,
        artifactKind,
        artifacts,
        documents,
        customFields,
        extensionColumns,
        headerKeys: levelHeaders.map((header) => header.key),
        headerLabels: headerLabelMap(levelHeaders),
        includeUnknownStatus,
        references,
        users: users ?? [],
      });
    return buildDocumentsKeysetGroups({
      headers,
      cells,
      artifactsById: new Map(artifacts.map((item) => [item.id, item])),
      primaryLabels: labels(
        groupBy,
        headers.some((header) => isUnknownStatusKey(header.key)),
        headers
      ),
      secondaryLabels: labels(
        secondaryGroupBy,
        headers.some((header) =>
          header.subgroups?.some((subgroup) => isUnknownStatusKey(subgroup.key))
        ),
        headers.flatMap((header) => header.subgroups ?? [])
      ),
      showEmptyGroups,
      showEmptySubgroups,
      groupOrder,
      secondaryGroupOrder,
    });
  }, [
    artifactKind,
    artifacts,
    cells,
    customFields,
    documents,
    extensionColumns,
    groupBy,
    groupOrder,
    headers,
    references,
    secondaryGroupBy,
    secondaryGroupOrder,
    showEmptyGroups,
    showEmptySubgroups,
    users,
  ]);
}

function isUnknownStatusKey(key: string | null): boolean {
  return key === null || key === DISPLAYED_ARTIFACT_STATUS.Unknown;
}

function headerLabelMap(
  headers: readonly ListGroupHeader[]
): ReadonlyMap<string, string> {
  return new Map(
    headers.flatMap((header) =>
      header.key !== null && header.label !== undefined
        ? [[header.key, header.label] as const]
        : []
    )
  );
}
