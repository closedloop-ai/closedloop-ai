import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import {
  CustomFieldType,
  NumberFormat,
} from "@repo/api/src/types/custom-field";

export function isDurationFormattedField(
  field: Pick<CustomFieldWithOptions, "fieldType" | "numberFormat">
): boolean {
  return (
    field.fieldType === CustomFieldType.Number &&
    field.numberFormat === NumberFormat.Duration
  );
}

export function durationValidationMessage(input: string): string {
  return `"${input}" isn't a duration — try "1h 12m" or "90s".`;
}
