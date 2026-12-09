export function fieldsThatMoved<Field extends string>(
  fields: readonly Field[],
  requested: Partial<Record<Field, unknown>>,
  previous: Partial<Record<Field, unknown>>,
  next: Partial<Record<Field, unknown>>
): Field[] {
  return fields.filter(
    (field) =>
      field in requested &&
      comparable(previous[field]) !== comparable(next[field])
  );
}

function comparable(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return JSON.stringify(value ?? null);
}

export const CUSTOM_FIELD_CHANGE_PREFIX = "customField:";

export function customFieldChanges(fieldIds: readonly string[]): string[] {
  return fieldIds.map((fieldId) => `${CUSTOM_FIELD_CHANGE_PREFIX}${fieldId}`);
}
