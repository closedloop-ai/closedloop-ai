import { useBranchesCustomFieldsController } from "@repo/app/branches/hooks/use-branches-custom-fields-controller";
import type { BranchRow } from "@repo/app/branches/lib/branch-row";
import type { EntityListCustomFieldsController } from "@repo/app/custom-fields/hooks/use-entity-list-custom-fields-controller";
import { useMemo } from "react";
import { withoutCustomFieldDefinitionWrites } from "../../shared/without-custom-field-definition-writes";

export function useDesktopBranchesCustomFieldsController(
  isCloudMode: boolean,
  rows: readonly BranchRow[]
): EntityListCustomFieldsController | undefined {
  const controller = useBranchesCustomFieldsController(rows, {
    enabled: isCloudMode,
  });
  return useMemo(
    () =>
      controller ? withoutCustomFieldDefinitionWrites(controller) : undefined,
    [controller]
  );
}
