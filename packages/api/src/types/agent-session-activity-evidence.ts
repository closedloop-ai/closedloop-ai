export function normalizeActivitySegmentEvidenceLayers(
  value: unknown
): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}
