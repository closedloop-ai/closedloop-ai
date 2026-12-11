import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import { FIELD_TYPE_LABELS } from "@repo/app/custom-fields/components/constants";
import { z } from "zod";

export const LIST_CUSTOM_FIELD_COLUMN_PREFIX = "custom-field:";
export type ListCustomFieldColumnId =
  `${typeof LIST_CUSTOM_FIELD_COLUMN_PREFIX}${string}`;

export const LIST_CUSTOM_FIELD_WIDTH_PX = 180;

export type ListCustomFieldColumn = {
  id: ListCustomFieldColumnId;
  label: string;
  minWidthPx: number;
  width: string;
  tooltip: string;
  customField: CustomFieldWithOptions;
};

export function isListCustomFieldColumnId(
  value: string
): value is ListCustomFieldColumnId {
  return value.startsWith(LIST_CUSTOM_FIELD_COLUMN_PREFIX);
}

export function listCustomFieldColumnId(
  fieldId: string
): ListCustomFieldColumnId {
  return `${LIST_CUSTOM_FIELD_COLUMN_PREFIX}${fieldId}`;
}

export function buildListCustomFieldColumns(
  fields: readonly CustomFieldWithOptions[]
): ListCustomFieldColumn[] {
  return fields
    .filter((field) => field.showInTable)
    .map((customField) => ({
      id: listCustomFieldColumnId(customField.id),
      label: customField.name,
      minWidthPx: LIST_CUSTOM_FIELD_WIDTH_PX,
      tooltip: `${FIELD_TYPE_LABELS[customField.fieldType]} field: ${customField.name}`,
      width: `${LIST_CUSTOM_FIELD_WIDTH_PX}px`,
      customField,
    }));
}

export function isListCustomFieldWidthColumnId(id: string): boolean {
  return (
    isListCustomFieldColumnId(id) &&
    CUSTOM_FIELD_ID_SCHEMA.safeParse(
      id.slice(LIST_CUSTOM_FIELD_COLUMN_PREFIX.length)
    ).success
  );
}

const CUSTOM_FIELD_ID_SCHEMA = z.guid();
