export const MIN_REAL_DATA_REVISION = 1 as const;

export function isSealedDataRevision(
  revision: number | null | undefined
): boolean {
  return revision == null || revision >= MIN_REAL_DATA_REVISION;
}
