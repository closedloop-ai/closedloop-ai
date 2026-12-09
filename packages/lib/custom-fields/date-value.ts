import type { CustomFieldValueDetail } from "@repo/api/src/types/custom-field";
import { isCustomFieldDateYearInRange } from "@repo/api/src/types/custom-field-date";

export function dateValueAsDate(
  value?: Pick<CustomFieldValueDetail, "dateValue"> | null
): Date | null {
  const raw: unknown = value?.dateValue;
  if (!(raw instanceof Date || typeof raw === "string")) {
    return null;
  }
  const date = new Date(raw);
  return isCustomFieldDateYearInRange(date) ? date : null;
}
