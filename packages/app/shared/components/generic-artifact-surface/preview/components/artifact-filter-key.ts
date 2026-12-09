import type { ArtifactFilters, CustomFieldFilter } from "./artifact-list-model";

export function hasActiveFieldFilter(filter: CustomFieldFilter): boolean {
  return Boolean(
    filter.selectedValues?.length ||
      filter.min !== undefined ||
      filter.max !== undefined
  );
}

export function artifactFilterKey(
  filters: ArtifactFilters,
  customFieldFilters: Record<string, CustomFieldFilter>,
  extensionFilters: Record<string, CustomFieldFilter>
): string {
  return JSON.stringify([
    canonical(filters),
    canonical(activeFieldFilters(customFieldFilters)),
    canonical(activeFieldFilters(extensionFilters)),
  ]);
}

function activeFieldFilters(
  record: Record<string, CustomFieldFilter>
): Record<string, CustomFieldFilter> {
  return Object.fromEntries(
    Object.entries(record).filter(([, filter]) => hasActiveFieldFilter(filter))
  );
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map(canonical)
      .sort((left, right) =>
        JSON.stringify(left).localeCompare(JSON.stringify(right))
      );
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonical(entry)])
    );
  }
  return value;
}
