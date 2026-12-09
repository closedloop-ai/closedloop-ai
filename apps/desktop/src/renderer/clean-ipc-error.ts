const IPC_WRAPPER_PREFIX = /^Error invoking remote method '[^']*':\s*/;

const LEADING_ERROR_PREFIX = /^(?:Error:\s*)+/;

export function cleanIpcError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : "";
  const cleaned = raw
    .replace(IPC_WRAPPER_PREFIX, "")
    .replace(LEADING_ERROR_PREFIX, "")
    .trim();
  return cleaned || fallback;
}

export function readBooleanField(
  result: unknown,
  field: string,
  fallback: boolean
): boolean {
  if (result && typeof result === "object") {
    const value = (result as Record<string, unknown>)[field];
    if (typeof value === "boolean") {
      return value;
    }
  }
  return fallback;
}
