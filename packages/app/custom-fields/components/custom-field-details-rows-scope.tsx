"use client";

import type { CustomFieldEntityType } from "@repo/api/src/types/custom-field";
import type { DetailsField } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import type { ReactNode } from "react";
import type { ReadEntityCustomFieldValues } from "../hooks/use-entity-custom-field-values";
import { useCustomFieldDetailsRows } from "./custom-field-details-rows";

type RowsChildren = (rows: readonly DetailsField[]) => ReactNode;

export function CustomFieldDetailsRowsScope({
  children,
  enabled = true,
  entityId,
  entityType,
  itemLabel,
  readValues,
}: Readonly<{
  children: RowsChildren;
  enabled?: boolean;
  entityId: string | null | undefined;
  entityType: CustomFieldEntityType;
  itemLabel: string;
  readValues: ReadEntityCustomFieldValues | undefined;
}>) {
  if (!(readValues && entityId)) {
    return <>{children(NO_ROWS)}</>;
  }
  return (
    <CustomFieldDetailsRowsReader
      enabled={enabled}
      entityId={entityId}
      entityType={entityType}
      itemLabel={itemLabel}
      readValues={readValues}
    >
      {children}
    </CustomFieldDetailsRowsReader>
  );
}

function CustomFieldDetailsRowsReader({
  children,
  ...input
}: Readonly<{
  children: RowsChildren;
  enabled: boolean;
  entityId: string;
  entityType: CustomFieldEntityType;
  itemLabel: string;
  readValues: ReadEntityCustomFieldValues;
}>) {
  return <>{children(useCustomFieldDetailsRows(input))}</>;
}

const NO_ROWS: readonly DetailsField[] = [];
