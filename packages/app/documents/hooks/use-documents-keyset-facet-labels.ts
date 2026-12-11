"use client";

import {
  type CustomFieldReferenceResolveResponse,
  CustomFieldType,
  type CustomFieldWithOptions,
  REFERENCE_RESOLVE_MAX_IDS,
} from "@repo/api/src/types/custom-field";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import type {
  ListFacetCounts,
  ListGroupHeader,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_MAX_CLAUSES,
  LIST_QUERY_MAX_VALUES_PER_CLAUSE,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import {
  documentCustomFieldColumnId,
  documentCustomFieldIdFromColumnId,
} from "@repo/app/documents/components/documents-prototype-custom-fields";
import { projectKeys } from "@repo/app/projects/hooks/project-keys";
import { useApiClientOptional } from "@repo/app/shared/api/use-api-client-optional";
import { useOptionalAuthSnapshot } from "@repo/app/shared/auth/use-auth-snapshot";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import type { CustomFieldFilter } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { tagsListQuery } from "@repo/app/tags/hooks/use-tags";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { documentKeys } from "./document-keys";

export function useDocumentsKeysetFacetLabels({
  customFields,
  facets,
  groups,
  groupBy,
  secondaryGroupBy,
  extensionFilters,
}: {
  customFields: readonly CustomFieldWithOptions[];
  facets: ListFacetCounts | undefined;
  groups?: readonly ListGroupHeader[];
  groupBy: string;
  secondaryGroupBy: string;
  extensionFilters: Readonly<Record<string, CustomFieldFilter>>;
}) {
  const client = useApiClientOptional();
  const { orgId } = useOptionalAuthSnapshot();
  const facetEnabled = facets !== undefined || groups !== undefined;
  const tags = useQuery({
    ...tagsListQuery(client),
    enabled: facetEnabled && client !== null,
  });
  const projects = useQuery({
    queryKey: projectKeys.list({ status: ALL_PROJECT_STATUSES }),
    queryFn: client
      ? () =>
          client.get<ProjectWithDetails[]>(
            `/projects?status=${ALL_PROJECT_STATUSES.join(",")}`
          )
      : skipToken,
    enabled: facetEnabled && facets?.[DocumentListField.Project] !== undefined,
  });
  const referenceIds = useMemo(
    () =>
      referenceFacetIds(
        facets,
        customFields,
        {
          groups,
          groupBy,
          secondaryGroupBy,
        },
        extensionFilters
      ),
    [facets, customFields, groups, groupBy, secondaryGroupBy, extensionFilters]
  );
  const references = useQuery({
    queryKey: [
      ...documentKeys.lists(),
      "keyset-reference-labels",
      orgId,
      referenceIds,
    ],
    queryFn: async () => {
      if (client === null) {
        throw new Error("Reference labels require an API client");
      }
      const targets: CustomFieldReferenceResolveResponse["targets"] = [];
      for (
        let offset = 0;
        offset < referenceIds.length;
        offset += REFERENCE_RESOLVE_MAX_IDS
      ) {
        const response = await client.post<CustomFieldReferenceResolveResponse>(
          "/custom-fields/references/resolve",
          {
            targetIds: referenceIds.slice(
              offset,
              offset + REFERENCE_RESOLVE_MAX_IDS
            ),
          }
        );
        targets.push(...response.targets);
      }
      return targets;
    },
    enabled: facetEnabled && client !== null && referenceIds.length > 0,
  });
  const selectedReferenceValues = useMemo(
    () =>
      customFields.flatMap((field) => {
        if (!isReferenceField(field)) {
          return [];
        }
        const selectedValues =
          extensionFilters[documentCustomFieldColumnId(field.id)]
            ?.selectedValues ?? [];
        const values = selectedValues.filter(
          (value) => value !== ARTIFACT_GROUP_NO_VALUE
        );
        return values.length > 0
          ? [
              {
                fieldId: field.id,
                values: [...new Set(values)],
                isSearchable: field.isSearchable,
              },
            ]
          : [];
      }),
    [customFields, extensionFilters]
  );
  const selectedReferences = useQuery({
    queryKey: [
      ...documentKeys.lists(),
      "keyset-selected-reference-values",
      orgId,
      selectedReferenceValues,
    ],
    queryFn: async () => {
      if (client === null) {
        throw new Error("Reference labels require an API client");
      }
      return await resolveSelectedReferences(client, selectedReferenceValues);
    },
    enabled: client !== null && selectedReferenceValues.length > 0,
  });
  const selectedReferenceFieldIds = useMemo(
    () => selectedReferenceValues.map((selection) => selection.fieldId),
    [selectedReferenceValues]
  );
  return {
    tags: tags.data ?? [],
    projects: projects.data ?? EMPTY_PROJECTS,
    references: references.data ?? [],
    resolvedReferenceValues:
      selectedReferences.data ?? EMPTY_RESOLVED_REFERENCE_VALUES,
    selectedReferenceFieldIds,
    isLoading:
      (facetEnabled &&
        (tags.isLoading ||
          (referenceIds.length > 0 && references.isLoading))) ||
      (selectedReferenceValues.length > 0 && selectedReferences.isLoading),
    isError:
      (facetEnabled && (tags.isError || references.isError)) ||
      selectedReferences.isError,
  };
}

const REFERENCE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_PROJECTS: readonly ProjectWithDetails[] = [];
const EMPTY_RESOLVED_REFERENCE_VALUES: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {};

export function referenceFacetIds(
  facets: ListFacetCounts | undefined,
  customFields: readonly CustomFieldWithOptions[],
  grouping?: {
    groups?: readonly ListGroupHeader[];
    groupBy: string;
    secondaryGroupBy: string;
  },
  selectedFilters?: Readonly<
    Record<string, { selectedValues?: readonly string[] }>
  >
): string[] {
  const ids = new Set<string>();
  const referenceFields = customFields.filter(isReferenceField);
  for (const field of referenceFields) {
    const facet = facets?.[`${LIST_QUERY_CUSTOM_FIELD_PREFIX}${field.id}`];
    for (const option of facet?.options ?? []) {
      if (option.value) {
        ids.add(option.value);
      }
    }
    for (const value of selectedFilters?.[documentCustomFieldColumnId(field.id)]
      ?.selectedValues ?? []) {
      if (REFERENCE_ID_PATTERN.test(value)) {
        ids.add(value);
      }
    }
  }
  if (referenceFields.length === 0 || (grouping?.groups?.length ?? 0) === 0) {
    return [...ids];
  }
  for (const id of referenceGroupIds(grouping, referenceFields)) {
    ids.add(id);
  }
  return [...ids];
}

function isReferenceField(field: CustomFieldWithOptions): boolean {
  return (
    field.fieldType === CustomFieldType.Reference ||
    field.fieldType === CustomFieldType.ReferenceMulti
  );
}

function referenceGroupIds(
  grouping:
    | {
        groups?: readonly ListGroupHeader[];
        groupBy: string;
        secondaryGroupBy: string;
      }
    | undefined,
  referenceFields: readonly CustomFieldWithOptions[]
): string[] {
  const fields = new Set(referenceFields.map((field) => field.id));
  const groups = grouping?.groups ?? [];
  const primaryId = documentCustomFieldIdFromColumnId(grouping?.groupBy ?? "");
  const secondaryId = documentCustomFieldIdFromColumnId(
    grouping?.secondaryGroupBy ?? ""
  );
  return [
    ...(fields.has(primaryId ?? "") ? groups.map((group) => group.key) : []),
    ...(fields.has(secondaryId ?? "")
      ? groups.flatMap((group) =>
          (group.subgroups ?? []).map((subgroup) => subgroup.key)
        )
      : []),
  ].filter((id): id is string => Boolean(id));
}

type SelectedReferenceValues = {
  fieldId: string;
  values: string[];
  isSearchable: boolean;
};

async function resolveSelectedReferences(
  client: NonNullable<ReturnType<typeof useApiClientOptional>>,
  selections: readonly SelectedReferenceValues[]
): Promise<Record<string, Record<string, string>>> {
  const resolvedValues: Record<string, Record<string, string>> = Object.create(
    null
  );
  if (selections.length > LIST_QUERY_MAX_CLAUSES) {
    return resolvedValues;
  }
  for (const selection of selections) {
    if (
      !selection.isSearchable ||
      selection.values.length > LIST_QUERY_MAX_VALUES_PER_CLAUSE
    ) {
      continue;
    }
    const targetIds = selection.values.filter((value) =>
      REFERENCE_ID_PATTERN.test(value)
    );
    const response = await client.post<CustomFieldReferenceResolveResponse>(
      "/custom-fields/references/resolve",
      { targetIds, fieldId: selection.fieldId, labels: selection.values }
    );
    if (
      response.ambiguousLabels === undefined ||
      response.labelMatches === undefined
    ) {
      continue;
    }
    resolvedValues[selection.fieldId] = resolvedReferenceValues(
      selection.values,
      response
    );
  }
  return resolvedValues;
}

function resolvedReferenceValues(
  values: readonly string[],
  response: CustomFieldReferenceResolveResponse
): Record<string, string> {
  const validIds = new Set(response.targets.map((target) => target.id));
  const labelIds = new Map(
    response.labelMatches?.map((match) => [match.label, match.id])
  );
  const ambiguousLabels = new Set(response.ambiguousLabels);
  const fieldValues: Record<string, string> = Object.create(null);
  for (const value of values) {
    if (ambiguousLabels.has(value)) {
      continue;
    }
    const id =
      REFERENCE_ID_PATTERN.test(value) && validIds.has(value.toLowerCase())
        ? value.toLowerCase()
        : undefined;
    const labelId = labelIds.get(value);
    if (id !== undefined && labelId !== undefined && id !== labelId) {
      continue;
    }
    const resolved = id ?? labelId;
    if (resolved !== undefined) {
      fieldValues[value] = resolved;
    }
  }
  return fieldValues;
}

const ALL_PROJECT_STATUSES: ProjectStatus[] =
  Object.values(ProjectStatus).sort();
