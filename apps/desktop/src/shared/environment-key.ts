export function normalizeEnvironmentKey(
  apiOrigin: string | null | undefined
): string | null {
  if (!apiOrigin) {
    return null;
  }
  try {
    return new URL(apiOrigin).origin.toLowerCase();
  } catch {
    return null;
  }
}
