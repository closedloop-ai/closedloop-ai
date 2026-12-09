"use client";

import { CustomFieldEntityType } from "@repo/api/src/types/custom-field";
import {
  type EntityListCustomFieldsController,
  type EntityListCustomFieldsItem,
  useEntityListCustomFieldsController,
} from "@repo/app/custom-fields/hooks/use-entity-list-custom-fields-controller";
import { useMemo } from "react";
import { useBranchesQueryContext } from "../data-source/provider";
import type { BranchRow } from "../lib/branch-row";
import { branchRowQueryKeys } from "./branch-query-keys";

export function useBranchesCustomFieldsController(
  rows: readonly BranchRow[],
  options?: { enabled?: boolean }
): EntityListCustomFieldsController | undefined {
  const { queryClient } = useBranchesQueryContext();
  const items = useMemo(
    () => rows.flatMap(toEntityListCustomFieldsItem),
    [rows]
  );
  return useEntityListCustomFieldsController({
    enabled:
      (options?.enabled ?? true) && !(rows.length > 0 && items.length === 0),
    entityType: CustomFieldEntityType.Branch,
    invalidateQueryKeys: BRANCHES_CUSTOM_FIELD_INVALIDATION_KEYS,
    items,
    queryClient,
  });
}

const BRANCHES_CUSTOM_FIELD_INVALIDATION_KEYS = [branchRowQueryKeys.lists];

function toEntityListCustomFieldsItem(
  row: BranchRow
): EntityListCustomFieldsItem[] {
  if (row.artifactId === undefined) {
    return [];
  }
  return Object.hasOwn(row, "customFields")
    ? [{ entityId: row.artifactId, customFields: row.customFields }]
    : [{ entityId: row.artifactId }];
}
