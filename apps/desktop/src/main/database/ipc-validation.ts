export const MAX_DB_ID_LENGTH = 512;

export function coerceDbId(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  if (value.length === 0 || value.length > MAX_DB_ID_LENGTH) {
    return null;
  }
  return value;
}
