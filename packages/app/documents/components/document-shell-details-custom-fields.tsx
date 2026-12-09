"use client";

import { CustomFieldEntityType } from "@repo/api/src/types/custom-field";
import type { DocumentDetail } from "@repo/api/src/types/document";
import { CustomFieldDetailsRowsScope } from "@repo/app/custom-fields/components/custom-field-details-rows-scope";
import { readEntityCustomFieldValues } from "@repo/app/custom-fields/lib/read-entity-custom-field-values";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import type { DetailsField } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { type ReactNode, useMemo } from "react";

export function DocumentShellCustomFieldRows({
  active,
  children,
  document,
}: Readonly<{
  active: boolean;
  children: (rows: readonly DetailsField[]) => ReactNode;
  document: DocumentDetail;
}>) {
  const api = useApiClient();
  const readValues = useMemo(
    () => (id: string) =>
      readEntityCustomFieldValues(api, CustomFieldEntityType.Document, id),
    [api]
  );
  return (
    <CustomFieldDetailsRowsScope
      enabled={active}
      entityId={document.id}
      entityType={CustomFieldEntityType.Document}
      itemLabel={document.title}
      readValues={readValues}
    >
      {children}
    </CustomFieldDetailsRowsScope>
  );
}
