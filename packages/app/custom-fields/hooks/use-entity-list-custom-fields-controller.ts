"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  type CreateCustomFieldInput,
  type CustomFieldEntityType,
  type CustomFieldReferenceSearchResponse,
  CustomFieldType,
  type CustomFieldValueDetail,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import type { BasicUser } from "@repo/api/src/types/user";
import type { CustomFieldTableValue } from "@repo/app/custom-fields/components/custom-field-table-cell";
import {
  useCreateCustomField,
  useCustomFieldReferenceTargetSearch,
  useCustomFields,
  useUpdateCustomField,
  useUpdateCustomFieldValueForEntityType,
} from "@repo/app/custom-fields/hooks/use-custom-fields";
import { useOrganizationUsers } from "@repo/app/users/hooks/use-users";
import {
  type QueryClient,
  type QueryKey,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo, useRef } from "react";

export type EntityListCustomFieldsController = {
  fields: readonly CustomFieldWithOptions[];
  availableFields?: readonly CustomFieldWithOptions[];
  valuesByEntityId: ReadonlyMap<string, readonly CustomFieldValueDetail[]>;
  peopleOptions?: readonly BasicUser[];
  onCreateField?: (
    input: CreateCustomFieldInput
  ) => Promise<CustomFieldWithOptions> | CustomFieldWithOptions;
  onAddExistingField?: (fieldId: string) => Promise<void> | void;
  onValueChange?: (
    entityId: string,
    field: CustomFieldWithOptions,
    value: CustomFieldTableValue
  ) => Promise<void> | void;
  searchReferenceTargets?: (
    field: CustomFieldWithOptions,
    entityId: string,
    query: string
  ) => Promise<CustomFieldReferenceSearchResponse>;
};

export type EntityListCustomFieldsItem = Readonly<{
  entityId: string;
  customFields?: readonly CustomFieldValueDetail[];
}>;

export function useEntityListCustomFieldsController({
  enabled = true,
  entityType,
  invalidateQueryKeys,
  items,
  queryClient: listQueryClient,
}: {
  enabled?: boolean;
  entityType: CustomFieldEntityType;
  invalidateQueryKeys: readonly QueryKey[];
  items: readonly EntityListCustomFieldsItem[];
  queryClient?: QueryClient;
}): EntityListCustomFieldsController | undefined {
  const valuesAvailable =
    enabled &&
    (items.length === 0 ||
      items.every((item) => Object.hasOwn(item, "customFields")));
  const definitions = useCustomFields({ enabled: valuesAvailable });
  const definitionData = Array.isArray(definitions.data)
    ? definitions.data
    : EMPTY_CUSTOM_FIELD_DEFINITIONS;
  const definitionsAvailable = Array.isArray(definitions.data);
  const fields = useMemo(
    () =>
      definitionData.filter((field) => field.entityTypes.includes(entityType)),
    [definitionData, entityType]
  );
  const availableFields = useMemo(
    () =>
      definitionData.filter(
        (field) =>
          !(field.entityTypes.includes(entityType) && field.showInTable)
      ),
    [definitionData, entityType]
  );
  const valuesByEntityId = useMemo(
    () =>
      new Map(
        items.map((item) => [item.entityId, item.customFields ?? []] as const)
      ),
    [items]
  );
  const { mutateAsync: createField } = useCreateCustomField();
  const { mutateAsync: updateField } = useUpdateCustomField();
  const { mutateAsync: updateValue } = useUpdateCustomFieldValueForEntityType(
    entityType,
    ArtifactStatusEditSurface.InlineCell
  );
  const searchReferenceTargets = useCustomFieldReferenceTargetSearch();
  const valueWriteChain = useRef<Promise<unknown>>(Promise.resolve());
  const needsPeopleOptions = fields.some(
    (field) => field.fieldType === CustomFieldType.People
  );
  const { data: organizationUsers } = useOrganizationUsers({
    enabled: valuesAvailable && definitionsAvailable && needsPeopleOptions,
  });
  const ambientQueryClient = useQueryClient();
  const queryClient = listQueryClient ?? ambientQueryClient;

  return useMemo(() => {
    if (!(valuesAvailable && definitionsAvailable)) {
      return undefined;
    }

    return {
      fields,
      availableFields,
      valuesByEntityId,
      peopleOptions: organizationUsers,
      onCreateField: createField,
      onAddExistingField: async (fieldId) => {
        const field = availableFields.find(
          (candidate) => candidate.id === fieldId
        );
        if (!field) {
          return;
        }
        await updateField({
          id: field.id,
          entityTypes: field.entityTypes.includes(entityType)
            ? field.entityTypes
            : [...field.entityTypes, entityType],
          showInTable: true,
        });
      },
      onValueChange: (entityId, field, value) => {
        const write = valueWriteChain.current.then(async () => {
          await updateValue({ entityId, fieldId: field.id, value });
          await Promise.all(
            invalidateQueryKeys.map((queryKey) =>
              queryClient.invalidateQueries({ queryKey })
            )
          );
        });
        valueWriteChain.current = write.catch(() => undefined);
        return write;
      },
      searchReferenceTargets: (field, entityId, query) =>
        searchReferenceTargets(field.id, query, entityId),
    };
  }, [
    availableFields,
    createField,
    definitionsAvailable,
    entityType,
    fields,
    invalidateQueryKeys,
    organizationUsers,
    queryClient,
    searchReferenceTargets,
    updateField,
    updateValue,
    valuesAvailable,
    valuesByEntityId,
  ]);
}

const EMPTY_CUSTOM_FIELD_DEFINITIONS: readonly CustomFieldWithOptions[] = [];
