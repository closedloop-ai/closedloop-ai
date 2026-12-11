"use client";

import {
  CustomFieldType,
  type CustomFieldWithOptions,
  REFERENCE_RESOLVE_MAX_IDS,
} from "@repo/api/src/types/custom-field";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { documentCustomFieldColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import type { DocumentsKeysetViewState } from "@repo/app/documents/lib/documents-keyset-query";
import { useOptionalAuthSnapshot } from "@repo/app/shared/auth/use-auth-snapshot";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { useEffect, useMemo, useRef } from "react";

export function useDocumentsKeysetViewReport({
  artifactKind = ArtifactKind.Document,
  controller,
  currentUserId,
  customFields,
  peopleOptions,
  referenceOptions,
  resolvedReferenceValues,
  selectedReferenceFieldIds,
  resolutionPending,
  onChange,
  sortBy,
  sortDir,
}: {
  artifactKind?: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  controller: ArtifactListShellController;
  currentUserId: string;
  customFields: readonly CustomFieldWithOptions[];
  peopleOptions?: readonly { id: string; name: string }[];
  referenceOptions?: readonly { id: string; name: string }[];
  resolvedReferenceValues?: Readonly<
    Record<string, Readonly<Record<string, string>>>
  >;
  selectedReferenceFieldIds?: readonly string[];
  resolutionPending?: boolean;
  onChange?: (state: DocumentsKeysetViewState | undefined) => void;
  sortBy: string | null;
  sortDir: "asc" | "desc";
}) {
  const { orgId } = useOptionalAuthSnapshot();
  const referenceCache = useRef<{
    identity: string;
    options: readonly { id: string; name: string }[];
  }>({ identity: "", options: [] });
  const identity = `${orgId ?? ""}:${currentUserId}`;
  if (referenceCache.current.identity !== identity) {
    referenceCache.current = { identity, options: [] };
  }
  if (referenceOptions?.length) {
    const merged = new Map(
      referenceCache.current.options.map((option) => [option.id, option])
    );
    let changed = false;
    for (const option of referenceOptions) {
      if (merged.get(option.id)?.name !== option.name) {
        merged.set(option.id, { id: option.id, name: option.name });
        changed = true;
      }
    }
    if (changed) {
      referenceCache.current.options = [...merged.values()].slice(
        -REFERENCE_RESOLVE_MAX_IDS
      );
    }
  }
  const resolvedReferenceOptions = referenceCache.current.options;
  const state = useMemo<DocumentsKeysetViewState>(
    () => ({
      ...(artifactKind === ArtifactKind.Document ? {} : { artifactKind }),
      filters: controller.filters,
      extensionFilters: controller.extensionFilters,
      customFieldTypes: Object.fromEntries(
        customFields.map((field) => [
          documentCustomFieldColumnId(field.id),
          field.fieldType,
        ])
      ),
      customFieldOptions: Object.fromEntries(
        customFields.map((field) => [
          documentCustomFieldColumnId(field.id),
          field.enumOptions,
        ])
      ),
      peopleOptions,
      referenceOptions: resolvedReferenceOptions,
      resolvedReferenceValues,
      selectedReferenceFieldIds,
      resolutionPending,
      groupBy: controller.groupBy,
      secondaryGroupBy: controller.secondaryGroupBy,
      sortBy,
      sortDir,
      currentUserId,
      facetFields: customFields
        .filter(
          (field) =>
            field.isSearchable &&
            SERVER_OPTION_FACET_TYPES.has(field.fieldType) &&
            controller.filterViewModel.additionalFacetGroups?.some(
              (group) => group.id === documentCustomFieldColumnId(field.id)
            )
        )
        .map((field) => `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${field.id}`),
      collapsedGroups: controller.collapsedGroups,
      showEmptyGroups: controller.showEmptyGroups,
      showEmptySubgroups: controller.showEmptySubgroups,
      groupOrder: controller.groupOrder,
      secondaryGroupOrder: controller.secondaryGroupOrder,
      layout: controller.layout,
    }),
    [
      artifactKind,
      controller.filters,
      controller.extensionFilters,
      controller.groupBy,
      controller.secondaryGroupBy,
      controller.collapsedGroups,
      controller.showEmptyGroups,
      controller.showEmptySubgroups,
      controller.groupOrder,
      controller.secondaryGroupOrder,
      controller.layout,
      controller.filterViewModel.additionalFacetGroups,
      sortBy,
      sortDir,
      currentUserId,
      customFields,
      peopleOptions,
      resolvedReferenceOptions,
      resolvedReferenceValues,
      selectedReferenceFieldIds,
      resolutionPending,
    ]
  );
  useEffect(() => {
    onChange?.(controller.routeRestored ? state : undefined);
  }, [onChange, controller.routeRestored, state]);
}

const SERVER_OPTION_FACET_TYPES: ReadonlySet<CustomFieldType> = new Set([
  CustomFieldType.Text,
  CustomFieldType.Enum,
  CustomFieldType.MultiEnum,
  CustomFieldType.People,
  CustomFieldType.Reference,
  CustomFieldType.ReferenceMulti,
]);
