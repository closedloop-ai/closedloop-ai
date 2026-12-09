import type { BranchListResponse, BranchRow } from "@repo/api/src/types/branch";
import {
  CustomFieldEntityType,
  type CustomFieldValueDetail,
} from "@repo/api/src/types/custom-field";
import { customFieldValuesService } from "@/app/custom-fields/values-service";
import {
  BranchListEnrichmentRead,
  reportBranchListEnrichmentFailedOpen,
} from "./branch-list-enrichment";

export async function withBranchListCustomFieldValues<
  Response extends Pick<BranchListResponse, "items">,
>(organizationId: string, response: Response): Promise<Response> {
  const artifactIds = [
    ...new Set(
      response.items.flatMap((row) => (row.artifactId ? [row.artifactId] : []))
    ),
  ];
  if (artifactIds.length === 0) {
    return response;
  }
  let values: CustomFieldValueDetail[];
  try {
    values = await customFieldValuesService.getValuesForEntity(
      CustomFieldEntityType.Branch,
      artifactIds,
      organizationId
    );
  } catch (error) {
    reportBranchListEnrichmentFailedOpen(
      BranchListEnrichmentRead.CustomFieldValues,
      error,
      { organizationId, rowCount: response.items.length }
    );
    return response;
  }
  const valuesByArtifactId = new Map<string, CustomFieldValueDetail[]>();
  for (const value of values) {
    const existing = valuesByArtifactId.get(value.entityId);
    if (existing) {
      existing.push(value);
    } else {
      valuesByArtifactId.set(value.entityId, [value]);
    }
  }
  return {
    ...response,
    items: response.items.map((row) => withRowValues(row, valuesByArtifactId)),
  };
}

function withRowValues(
  row: BranchRow,
  valuesByArtifactId: ReadonlyMap<string, CustomFieldValueDetail[]>
): BranchRow {
  if (!row.artifactId) {
    return row;
  }
  return {
    ...row,
    customFields: valuesByArtifactId.get(row.artifactId) ?? [],
  };
}
