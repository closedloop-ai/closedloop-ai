import {
  type CustomFieldReferenceTarget,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import { documentCustomFieldIdFromColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import {
  ARTIFACT_GROUP_NO_VALUE,
  artifactGroupDefinitions,
  orderOwnerGroupDefinitions,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import type {
  ArtifactGroupOrder,
  ArtifactListColumnExtension,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import {
  ArtifactKind,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { pagedListCellId } from "@repo/app/shared/hooks/use-paged-list-cells";
import type { PagedListCellState } from "@repo/app/shared/lib/paged-list-source";
import { orderGroupEntries } from "@repo/app/shared/lib/table-grouping";
import {
  getUserDisplayName,
  UNASSIGNED_ASSIGNEE_LABEL,
} from "@repo/app/shared/lib/user-utils";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";

export type KeysetGroupLabel = {
  key: string;
  label: string;
};

export function buildDocumentsKeysetGroups({
  headers,
  cells,
  artifactsById,
  primaryLabels,
  secondaryLabels,
  showEmptyGroups,
  showEmptySubgroups,
  groupOrder,
  secondaryGroupOrder,
}: {
  headers: readonly ListGroupHeader[];
  cells: Readonly<Record<string, PagedListCellState<DocumentWithProject>>>;
  artifactsById: ReadonlyMap<string, GenericArtifact>;
  primaryLabels: readonly KeysetGroupLabel[];
  secondaryLabels: readonly KeysetGroupLabel[];
  showEmptyGroups: boolean;
  showEmptySubgroups: boolean;
  groupOrder?: ArtifactGroupOrder;
  secondaryGroupOrder?: ArtifactGroupOrder;
}): GridTableV2Group<GenericArtifact>[] {
  const primaryNames = new Map(
    primaryLabels.map((label) => [label.key, label.label])
  );
  const secondaryNames = new Map(
    secondaryLabels.map((label) => [label.key, label.label])
  );
  const present = new Set(headers.map((header) => groupKeyForUi(header.key)));
  const expandedHeaders = [...headers];
  if (showEmptyGroups) {
    for (const label of primaryLabels) {
      if (!present.has(label.key)) {
        expandedHeaders.push({ key: label.key, count: 0 });
      }
    }
  }
  const headerEntries = expandedHeaders.map(
    (header) =>
      [
        groupKeyForUi(header.key),
        {
          ...header,
          label:
            primaryNames.get(groupKeyForUi(header.key)) ??
            groupKeyForUi(header.key),
        },
      ] as const
  );
  const orderedHeaders =
    groupOrder === undefined
      ? headerEntries
      : orderGroupEntries(
          headerEntries,
          groupOrder,
          primaryLabels.map((label) => label.key)
        );
  return orderedHeaders.map(([, header]) => {
    const key = groupKeyForUi(header.key);
    const label = primaryNames.get(key) ?? key;
    if (header.subgroups === undefined) {
      return {
        key,
        label,
        count: header.count,
        items: cellArtifacts(
          cells[pagedListCellId(header.key, null)],
          artifactsById
        ),
      };
    }
    const subgroups = [...header.subgroups];
    const presentSubgroups = new Set(
      subgroups.map((subgroup) => groupKeyForUi(subgroup.key))
    );
    if (showEmptySubgroups) {
      for (const definition of secondaryLabels) {
        if (!presentSubgroups.has(definition.key)) {
          subgroups.push({ key: definition.key, count: 0 });
        }
      }
    }
    const mappedSubgroups = subgroups.map((subgroup) => {
      const subgroupKey = groupKeyForUi(subgroup.key);
      return {
        key: subgroupKey,
        label: secondaryNames.get(subgroupKey) ?? subgroupKey,
        count: subgroup.count,
        items: cellArtifacts(
          cells[pagedListCellId(header.key, subgroup.key)],
          artifactsById
        ),
      };
    });
    const subgroupEntries = mappedSubgroups.map(
      (subgroup) => [subgroup.key, subgroup] as const
    );
    const orderedSubgroups = (
      secondaryGroupOrder === undefined
        ? subgroupEntries
        : orderGroupEntries(
            subgroupEntries,
            secondaryGroupOrder,
            secondaryLabels.map((label) => label.key)
          )
    ).map(([, subgroup]) => subgroup);
    return {
      key,
      label,
      count: header.count,
      items: orderedSubgroups.flatMap((subgroup) => subgroup.items),
      subgroups: orderedSubgroups,
    };
  });
}

function groupKeyForUi(key: string | null): string {
  return key ?? ARTIFACT_GROUP_NO_VALUE;
}

function cellArtifacts(
  cell: PagedListCellState<DocumentWithProject> | undefined,
  artifactsById: ReadonlyMap<string, GenericArtifact>
): GenericArtifact[] {
  return (
    cell?.items.flatMap((document) => {
      const artifact = artifactsById.get(document.id);
      return artifact ? [artifact] : [];
    }) ?? []
  );
}

export function documentsKeysetGroupLabels({
  field,
  artifactKind = ArtifactKind.Document,
  artifacts,
  documents,
  customFields,
  extensionColumns = [],
  headerKeys = [],
  headerLabels = EMPTY_HEADER_LABELS,
  references = [],
  includeUnknownStatus = false,
  users,
}: {
  field: string;
  artifactKind?: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  artifacts: readonly GenericArtifact[];
  documents: readonly DocumentWithProject[];
  customFields: readonly CustomFieldWithOptions[];
  extensionColumns?: readonly ArtifactListColumnExtension[];
  headerKeys?: readonly (string | null)[];
  headerLabels?: ReadonlyMap<string, string>;
  references?: readonly CustomFieldReferenceTarget[];
  includeUnknownStatus?: boolean;
  users: readonly { id: string; name: string }[];
}): KeysetGroupLabel[] {
  if (field === "status") {
    return artifactGroupDefinitions(
      field,
      [artifactKind],
      includeUnknownStatus,
      artifacts
    );
  }
  if (field === "owner") {
    const loadedOwners = artifacts.flatMap((artifact) =>
      artifact.ownerId ? [{ id: artifact.ownerId, name: artifact.owner }] : []
    );
    const named = new Set([
      ...users.map((user) => user.id),
      ...headerLabels.keys(),
    ]);
    return orderOwnerGroupDefinitions(
      [
        ...headerOrderedLabels(headerKeys, users, loadedOwners, {
          named: headerLabels,
          unnamed: () => NAMELESS_USER_LABEL,
        }),
        { key: ARTIFACT_GROUP_NO_VALUE, label: UNASSIGNED_ASSIGNEE_LABEL },
      ],
      (label) => named.has(label.key)
    );
  }
  const customId = documentCustomFieldIdFromColumnId(field);
  if (customId === null) {
    return extensionGroupLabels(
      field,
      extensionColumns,
      headerKeys,
      artifacts,
      headerLabels
    );
  }
  const definition = customFields.find((item) => item.id === customId);
  if (!definition) {
    return [];
  }
  if (
    definition.fieldType === CustomFieldType.Enum ||
    definition.fieldType === CustomFieldType.MultiEnum
  ) {
    return definition.enumOptions.map((option) => ({
      key: option.id,
      label: option.name,
    }));
  }
  if (definition.fieldType === CustomFieldType.People) {
    return users.map((user) => ({ key: user.id, label: user.name }));
  }
  if (
    definition.fieldType === CustomFieldType.Reference ||
    definition.fieldType === CustomFieldType.ReferenceMulti
  ) {
    const loadedTargets = documents.flatMap((document) =>
      (document.customFields ?? [])
        .filter((value) => value.customFieldId === customId)
        .flatMap((value) => value.referenceValues)
    );
    return headerOrderedLabels(headerKeys, references, loadedTargets);
  }
  return [];
}

function extensionGroupLabels(
  field: string,
  extensionColumns: readonly ArtifactListColumnExtension[],
  headerKeys: readonly (string | null)[],
  artifacts: readonly GenericArtifact[],
  headerLabels: ReadonlyMap<string, string>
): KeysetGroupLabel[] {
  const column = extensionColumns.find((candidate) => candidate.id === field);
  if (!column?.valueLabel) {
    return [];
  }
  const valueLabel = column.valueLabel;
  return [
    ...new Set(headerKeys.filter((key): key is string => key !== null)),
  ].map((key) => ({
    key,
    label: headerLabels.get(key) ?? valueLabel(key, artifacts),
  }));
}

function headerOrderedLabels(
  headerKeys: readonly (string | null)[],
  known: readonly { id: string; name: string }[],
  loaded: readonly { id: string; name: string }[],
  server: {
    named?: ReadonlyMap<string, string>;
    unnamed?: (key: string) => string;
  } = {}
): KeysetGroupLabel[] {
  const names = new Map([
    ...[...loaded, ...known].map((record) => [record.id, record.name] as const),
    ...(server.named ?? EMPTY_HEADER_LABELS),
  ]);
  const unnamed = server.unnamed ?? ((key: string) => key);
  const keys = new Set([
    ...headerKeys.filter((key): key is string => key !== null),
    ...known.map((record) => record.id),
    ...loaded.map((record) => record.id),
  ]);
  return [...keys].map((key) => ({
    key,
    label: names.get(key) ?? unnamed(key),
  }));
}

const NAMELESS_USER_LABEL = getUserDisplayName({
  firstName: null,
  lastName: null,
});

const EMPTY_HEADER_LABELS: ReadonlyMap<string, string> = new Map();
