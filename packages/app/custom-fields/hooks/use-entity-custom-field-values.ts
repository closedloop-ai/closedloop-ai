"use client";

import type {
  CustomFieldEntityType,
  CustomFieldValueDetail,
} from "@repo/api/src/types/custom-field";
import { skipToken, useQuery } from "@tanstack/react-query";
import { customFieldKeys } from "./use-custom-fields";

export type ReadEntityCustomFieldValues = (
  entityId: string
) => Promise<readonly CustomFieldValueDetail[]>;

export function useEntityCustomFieldValues({
  entityType,
  entityId,
  readValues,
}: {
  entityType: CustomFieldEntityType;
  entityId: string;
  readValues: ReadEntityCustomFieldValues | undefined;
}) {
  return useQuery({
    queryKey: customFieldKeys.values(entityType, entityId),
    queryFn: readValues ? () => readValues(entityId) : skipToken,
  });
}
