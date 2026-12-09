import { safeStorageCountSchema } from "./safe-counts";

const TOKEN_COUNT_DECIMAL_RE = /^(?:0|[1-9]\d*)$/;
const MAX_SAFE_TOKEN_COUNT_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export const safeStorageTokenCountSchema = safeStorageCountSchema;

export class InvalidTokenCountError extends Error {
  constructor(fieldName: string) {
    super(
      `Invalid token count for ${fieldName}: expected a safe non-negative integer`
    );
    this.name = "InvalidTokenCountError";
  }
}

export function readStorageTokenCount(
  value: unknown,
  fieldName: string
): number {
  const parsed = parseOptionalStorageTokenCount(value, fieldName);
  return parsed ?? 0;
}

export function parseOptionalStorageTokenCount(
  value: unknown,
  fieldName: string
): number | null {
  if (value == null) {
    return null;
  }
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (TOKEN_COUNT_DECIMAL_RE.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed)) {
        return parsed;
      }
    }
  }
  if (
    typeof value === "bigint" &&
    value >= 0n &&
    value <= MAX_SAFE_TOKEN_COUNT_BIGINT
  ) {
    return Number(value);
  }
  throw new InvalidTokenCountError(fieldName);
}

export function addStorageTokenCounts(
  current: unknown,
  next: unknown,
  fieldName: string
): number {
  return readStorageTokenCount(
    readStorageTokenCount(current, fieldName) +
      readStorageTokenCount(next, fieldName),
    fieldName
  );
}

export function subtractStorageTokenCounts(
  current: unknown,
  previous: unknown,
  fieldName: string
): number {
  const currentValue = readStorageTokenCount(current, fieldName);
  const previousValue = readStorageTokenCount(previous, fieldName);
  if (currentValue <= previousValue) {
    return 0;
  }
  return readStorageTokenCount(currentValue - previousValue, fieldName);
}

export function readStorageTokenCountAlias(
  record: Record<string, unknown>,
  fieldName: string,
  keys: readonly string[]
): number {
  for (const key of keys) {
    const value = record[key];
    if (value != null) {
      return readStorageTokenCount(value, `${fieldName}.${key}`);
    }
  }
  return 0;
}

export type LenientTokenCountResult = {
  value: number;
  clamped: boolean;
};

export function clampStorageTokenCount(
  value: unknown,
  fieldName: string
): LenientTokenCountResult {
  try {
    return { value: readStorageTokenCount(value, fieldName), clamped: false };
  } catch (error) {
    if (error instanceof InvalidTokenCountError) {
      return { value: 0, clamped: true };
    }
    throw error;
  }
}
