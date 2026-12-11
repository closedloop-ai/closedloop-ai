
export function normalizedEventKey(source: {
  readonly key?: unknown;
}): string | null {
  return typeof source.key === "string" ? source.key.toLowerCase() : null;
}
