export const CUSTOM_FIELD_DATE_MIN_YEAR = 1;
export const CUSTOM_FIELD_DATE_MAX_YEAR = 9999;
export const CUSTOM_FIELD_DATE_MAX = "9999-12-31";

export function isCustomFieldDateYearInRange(date: Date): boolean {
  if (!Number.isFinite(date.getTime())) {
    return false;
  }
  const year = date.getUTCFullYear();
  return (
    year >= CUSTOM_FIELD_DATE_MIN_YEAR && year <= CUSTOM_FIELD_DATE_MAX_YEAR
  );
}
