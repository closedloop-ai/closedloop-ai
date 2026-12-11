export function withoutCustomFieldDefinitionWrites<
  T extends {
    availableFields?: unknown;
    onAddExistingField?: unknown;
    onCreateField?: unknown;
  },
>(
  controller: T
): Omit<T, "availableFields" | "onAddExistingField" | "onCreateField"> {
  const { onCreateField, onAddExistingField, availableFields, ...rest } =
    controller;
  return rest;
}
