export const VIEW_STATE_KEY_SEPARATOR = "::id:" as const;

export function orgScopedViewStateKey(
  baseKey: string,
  userId: string | null | undefined,
  organizationId: string | null | undefined
): string | null {
  if (!(userId?.trim() && organizationId?.trim())) {
    return null;
  }
  return `${baseKey}${VIEW_STATE_KEY_SEPARATOR}${userId}:${organizationId}`;
}

export function userScopedViewStateKey(
  baseKey: string,
  userId: string
): string {
  return `${baseKey}:u:${userId}`;
}
