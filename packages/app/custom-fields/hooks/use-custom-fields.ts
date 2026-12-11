"use client";

import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type {
  CreateCustomFieldInput,
  CreateEnumOptionInput,
  CustomFieldEnumOption,
  CustomFieldReferenceSearchResponse,
  CustomFieldWithOptions,
  UpdateCustomFieldInput,
  UpdateEnumOptionInput,
} from "@repo/api/src/types/custom-field";
import {
  CUSTOM_FIELD_ENTITY_API_SEGMENT,
  CustomFieldEntityType,
} from "@repo/api/src/types/custom-field";

import { invalidateDocumentCustomFieldWriteViewFamilies } from "@repo/app/documents/hooks/bulk-artifact-invalidation";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import { projectKeys } from "@repo/app/projects/hooks/project-keys";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { buildSearchParams } from "@repo/app/shared/lib/format-utils";
import {
  type MutationToastOptions,
  mutationToastMeta,
} from "@repo/app/shared/query/query-client";
import {
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";

export const customFieldKeys = {
  all: ["custom-fields"] as const,
  lists: () => [...customFieldKeys.all, "list"] as const,
  list: (filters: Record<string, unknown>) =>
    [...customFieldKeys.lists(), filters] as const,
  details: () => [...customFieldKeys.all, "detail"] as const,
  detail: (id: string) => [...customFieldKeys.details(), id] as const,
  enumOptions: (fieldId: string) =>
    [...customFieldKeys.detail(fieldId), "enum-options"] as const,
  settings: (entityType: CustomFieldEntityType, entityId: string) =>
    [...customFieldKeys.all, "settings", entityType, entityId] as const,
  values: (entityType: CustomFieldEntityType, entityId: string) =>
    [...customFieldKeys.all, "values", entityType, entityId] as const,
};

export function useCustomFields(
  options?: Omit<
    UseQueryOptions<CustomFieldWithOptions[]>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: customFieldKeys.list({}),
    queryFn: () => apiClient.get<CustomFieldWithOptions[]>("/custom-fields"),
    ...options,
  });
}

export function useCustomFieldEnumOptions(
  fieldId: string,
  options?: Omit<
    UseQueryOptions<CustomFieldEnumOption[]>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: customFieldKeys.enumOptions(fieldId),
    queryFn: () =>
      apiClient.get<CustomFieldEnumOption[]>(
        `/custom-fields/${fieldId}/enum-options`
      ),
    enabled: !!fieldId,
    ...options,
  });
}

export function useCreateCustomField() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input: CreateCustomFieldInput) =>
      apiClient.post<CustomFieldWithOptions>("/custom-fields", input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: customFieldKeys.lists() });
    },
  });
}

export function useUpdateCustomField() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input: UpdateCustomFieldInput) => {
      const { id, ...data } = input;
      return apiClient.put<CustomFieldWithOptions>(
        `/custom-fields/${id}`,
        data
      );
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: customFieldKeys.lists() });
      queryClient.invalidateQueries({
        queryKey: customFieldKeys.detail(result.id),
      });
    },
  });
}

export function useDeleteCustomField(options?: Readonly<MutationToastOptions>) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: (id: string) =>
      apiClient.delete<{ deleted: true }>(`/custom-fields/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: customFieldKeys.all });
    },
  });
}

function getEntityDetailKey(
  entityType: CustomFieldEntityType,
  entityId: string
): readonly unknown[] | null {
  switch (entityType) {
    case CustomFieldEntityType.Project:
      return projectKeys.detail(entityId);
    case CustomFieldEntityType.Document:
      return documentKeys.detail(entityId);
    case CustomFieldEntityType.Session:
    case CustomFieldEntityType.Branch:
      return null;
    default: {
      const exhaustive: never = entityType;
      return exhaustive;
    }
  }
}

export function useUpdateCustomFieldValue(
  entityType: CustomFieldEntityType,
  entityId: string,
  surface?: ArtifactStatusEditSurface
) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: ({
      fieldId,
      value,
    }: {
      fieldId: string;
      value: string | number | string[] | null;
    }) =>
      putCustomFieldValue(
        apiClient,
        entityType,
        entityId,
        fieldId,
        value,
        surface
      ),

    onMutate: () => {
      beginCustomFieldValueWrite(queryClient, entityType, entityId);
      return { entityId, entityType };
    },
    onSettled: (_result, _error, _variables, written) => {
      if (written) {
        endCustomFieldValueWrite(
          queryClient,
          written.entityType,
          written.entityId
        );
      }
    },
  });
}

export function useUpdateCustomFieldValueForEntityType(
  entityType: CustomFieldEntityType,
  surface?: ArtifactStatusEditSurface
) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: ({
      entityId,
      fieldId,
      value,
    }: {
      entityId: string;
      fieldId: string;
      value: string | number | string[] | null;
    }) =>
      putCustomFieldValue(
        apiClient,
        entityType,
        entityId,
        fieldId,
        value,
        surface
      ),
    onSuccess: (_result, { entityId }) => {
      invalidateCustomFieldValueReads(queryClient, entityType, entityId);
    },
  });
}

export function useCustomFieldReferenceTargetSearch() {
  const apiClient = useApiClient();

  return useCallback(
    (fieldId: string, query: string, excludeEntityId?: string) => {
      const search = buildSearchParams({ query, excludeEntityId }).toString();
      return apiClient.get<CustomFieldReferenceSearchResponse>(
        `/custom-fields/${fieldId}/reference-targets?${search}`
      );
    },
    [apiClient]
  );
}

export function useCreateEnumOption(fieldId: string) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input: CreateEnumOptionInput) =>
      apiClient.post<CustomFieldEnumOption>(
        `/custom-fields/${fieldId}/enum-options`,
        input
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: customFieldKeys.detail(fieldId),
      });
      queryClient.invalidateQueries({
        queryKey: customFieldKeys.lists(),
      });
    },
  });
}

export function useUpdateEnumOption(fieldId: string) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: ({
      optionId,
      ...data
    }: UpdateEnumOptionInput & { optionId: string }) =>
      apiClient.put<CustomFieldEnumOption>(
        `/custom-fields/${fieldId}/enum-options/${optionId}`,
        data
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: customFieldKeys.detail(fieldId),
      });
      queryClient.invalidateQueries({
        queryKey: customFieldKeys.lists(),
      });
    },
  });
}

export function useReorderEnumOptions(fieldId: string) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (optionIds: string[]) =>
      apiClient.post(`/custom-fields/${fieldId}/enum-options/reorder`, {
        optionIds,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: customFieldKeys.detail(fieldId),
      });
      queryClient.invalidateQueries({
        queryKey: customFieldKeys.enumOptions(fieldId),
      });
      queryClient.invalidateQueries({
        queryKey: customFieldKeys.lists(),
      });
    },
  });
}

function hasEntityValueSubresource(entityType: CustomFieldEntityType): boolean {
  switch (entityType) {
    case CustomFieldEntityType.Session:
    case CustomFieldEntityType.Branch:
      return true;
    case CustomFieldEntityType.Project:
    case CustomFieldEntityType.Document:
      return false;
    default: {
      const exhaustive: never = entityType;
      return exhaustive;
    }
  }
}

function invalidateEntityDetail(
  queryClient: ReturnType<typeof useQueryClient>,
  entityType: CustomFieldEntityType,
  entityId: string
): void {
  const queryKey = getEntityDetailKey(entityType, entityId);
  if (queryKey) {
    queryClient.invalidateQueries({ queryKey });
  }
}

export function putCustomFieldValue(
  apiClient: ReturnType<typeof useApiClient>,
  entityType: CustomFieldEntityType,
  entityId: string,
  fieldId: string,
  value: string | number | string[] | null,
  surface?: ArtifactStatusEditSurface
) {
  const segment = CUSTOM_FIELD_ENTITY_API_SEGMENT[entityType];

  if (hasEntityValueSubresource(entityType)) {
    return apiClient.put(
      `/${segment}/${entityId}/custom-field-values/${fieldId}`,
      { value, ...(surface === undefined ? {} : { surface }) }
    );
  }
  return apiClient.put(`/${segment}/${entityId}`, {
    customFields: { [fieldId]: value },
    ...(surface === undefined ? {} : { surface }),
  });
}

export function invalidateCustomFieldValueReads(
  queryClient: ReturnType<typeof useQueryClient>,
  entityType: CustomFieldEntityType,
  entityId: string
): void {
  queryClient.invalidateQueries({
    queryKey: customFieldKeys.values(entityType, entityId),
  });
  invalidateEntityDetail(queryClient, entityType, entityId);
  if (entityType === CustomFieldEntityType.Document) {
    invalidateDocumentCustomFieldWriteViewFamilies(queryClient);
  }
}

export function beginCustomFieldValueWrite(
  queryClient: ReturnType<typeof useQueryClient>,
  entityType: CustomFieldEntityType,
  entityId: string
): void {
  let counts = valueWritesInFlight.get(queryClient);
  if (!counts) {
    counts = new Map();
    valueWritesInFlight.set(queryClient, counts);
  }
  const key = valueWriteKey(entityType, entityId);
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

export function endCustomFieldValueWrite(
  queryClient: ReturnType<typeof useQueryClient>,
  entityType: CustomFieldEntityType,
  entityId: string
): void {
  const counts = valueWritesInFlight.get(queryClient);
  const key = valueWriteKey(entityType, entityId);
  const remaining = (counts?.get(key) ?? 1) - 1;
  if (remaining > 0) {
    counts?.set(key, remaining);
    return;
  }
  counts?.delete(key);
  invalidateCustomFieldValueReads(queryClient, entityType, entityId);
}

function valueWriteKey(
  entityType: CustomFieldEntityType,
  entityId: string
): string {
  return `${entityType}:${entityId}`;
}

const valueWritesInFlight = new WeakMap<
  ReturnType<typeof useQueryClient>,
  Map<string, number>
>();
