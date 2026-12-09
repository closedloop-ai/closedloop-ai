"use client";

import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { CustomFieldEntityType } from "@repo/api/src/types/custom-field";
import { CustomFieldDetailsRowsScope } from "@repo/app/custom-fields/components/custom-field-details-rows-scope";
import type { DetailsField } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import type { ReactNode } from "react";
import { useBranchesDataSourceOptional } from "../data-source/provider";

export function BranchShellCustomFieldRows({
  children,
  detail,
}: Readonly<{
  children: (rows: readonly DetailsField[]) => ReactNode;
  detail: BranchPageDetail;
}>) {
  const source = useBranchesDataSourceOptional();
  return (
    <CustomFieldDetailsRowsScope
      entityId={detail.artifactId}
      entityType={CustomFieldEntityType.Branch}
      itemLabel={detail.branchName}
      readValues={source?.customFieldValues}
    >
      {children}
    </CustomFieldDetailsRowsScope>
  );
}
