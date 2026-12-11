export const HEX_COLOR_PATTERN = /#[0-9a-fA-F]{3,8}\b/;
export const RAW_PIXEL_PATTERN = /\b\d+px\b/;

export function collectAppearanceStrings(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectAppearanceStrings);
  }
  if (value && typeof value === "object") {
    return Object.values(value).flatMap(collectAppearanceStrings);
  }
  return [];
}
