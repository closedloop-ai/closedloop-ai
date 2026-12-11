export const REPOSITORY_IDENTITY_CONTENT_REGEX = /[^/\s]/;

export function normalizeRepositoryIdentity(
  value: string | null | undefined
): string | null {
  const trimmed = value?.trim();
  if (!(trimmed && REPOSITORY_IDENTITY_CONTENT_REGEX.test(trimmed))) {
    return null;
  }

  return trimmed;
}
