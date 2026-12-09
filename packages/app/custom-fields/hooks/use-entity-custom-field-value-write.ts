"use client";

import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type {
  CustomFieldEntityType,
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import type { CustomFieldTableValue } from "../components/custom-field-table-cell";
import {
  applyOptimisticCustomFieldValue,
  type OptimisticCustomFieldLookups,
} from "../lib/optimistic-custom-field-value";
import {
  beginCustomFieldValueWrite,
  customFieldKeys,
  endCustomFieldValueWrite,
  putCustomFieldValue,
} from "./use-custom-fields";

export type EntityCustomFieldValueWrite = (
  field: CustomFieldWithOptions,
  next: CustomFieldTableValue,
  lookups: Omit<OptimisticCustomFieldLookups, "entityId">
) => Promise<unknown>;

type FieldWrites = {
  confirmed: CustomFieldValueDetail | undefined;
  confirmedWrite: number;
  latest: number;
  pending: number;
};

export function useEntityCustomFieldValueWrite(
  entityType: CustomFieldEntityType,
  entityId: string,
  surface?: ArtifactStatusEditSurface
): EntityCustomFieldValueWrite {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();
  const { mutateAsync } = useMutation({
    mutationFn: (write: {
      entityId: string;
      entityType: CustomFieldEntityType;
      fieldId: string;
      value: CustomFieldTableValue;
    }) =>
      putCustomFieldValue(
        apiClient,
        write.entityType,
        write.entityId,
        write.fieldId,
        write.value,
        surface
      ),
  });
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const writes = useRef(new Map<string, FieldWrites>());

  return useCallback(
    async (field, next, lookups) => {
      const queryKey = customFieldKeys.values(entityType, entityId);
      const ledgerKey = `${entityType}:${entityId}:${field.id}`;
      const readField = () =>
        queryClient
          .getQueryData<readonly CustomFieldValueDetail[]>(queryKey)
          ?.find((value) => value.customFieldId === field.id);
      const entry = writes.current.get(ledgerKey) ?? {
        confirmed: readField(),
        confirmedWrite: 0,
        latest: 0,
        pending: 0,
      };
      writes.current.set(ledgerKey, entry);
      entry.latest += 1;
      entry.pending += 1;
      beginCustomFieldValueWrite(queryClient, entityType, entityId);
      const write = entry.latest;

      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<readonly CustomFieldValueDetail[]>(
        queryKey,
        (current) =>
          current &&
          (applyOptimisticCustomFieldValue(current, field, next, {
            ...lookups,
            entityId,
          }) ??
            current)
      );
      const written = readField();

      const run = chain.current.then(() =>
        mutateAsync({ entityId, entityType, fieldId: field.id, value: next })
      );
      chain.current = run.catch(() => undefined);
      try {
        const result = await run;
        if (write > entry.confirmedWrite) {
          entry.confirmedWrite = write;
          entry.confirmed = written;
        }
        return result;
      } catch (error) {
        if (write === entry.latest) {
          queryClient.setQueryData<readonly CustomFieldValueDetail[]>(
            queryKey,
            (current) =>
              current && withFieldValue(current, field.id, entry.confirmed)
          );
        }
        throw error;
      } finally {
        entry.pending -= 1;
        if (entry.pending === 0) {
          writes.current.delete(ledgerKey);
        }
        endCustomFieldValueWrite(queryClient, entityType, entityId);
      }
    },
    [entityId, entityType, mutateAsync, queryClient]
  );
}

function withFieldValue(
  values: readonly CustomFieldValueDetail[],
  fieldId: string,
  value: CustomFieldValueDetail | undefined
): CustomFieldValueDetail[] {
  const others = values.filter((entry) => entry.customFieldId !== fieldId);
  return value ? [...others, value] : others;
}
