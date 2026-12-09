const DATE_REVIVAL_KEY_LIST = [
  "awaitingInputSince",
  "closedAt",
  "createdAt",
  "dateValue",
  "deletedAt",
  "dueDate",
  "earnedAt",
  "editedAt",
  "endedAt",
  "expiresAt",
  "lastActivityAt",
  "lastAgentSessionSyncAt",
  "lastAgentSessionSyncAttemptAt",
  "lastIndexedAt",
  "lastRefreshAttemptAt",
  "lastSeenAt",
  "lastSyncedAt",
  "lastUsedAt",
  "lastVerifiedAt",
  "linkCreatedAt",
  "mergedAt",
  "recordUpdatedAt",
  "resolvedAt",
  "revokedAt",
  "startedAt",
  "targetDate",
  "updatedAt",
] as const;

export const DATE_REVIVAL_KEYS: ReadonlySet<string> = new Set(
  DATE_REVIVAL_KEY_LIST
);

export function isDateRevivalKey(key: string): boolean {
  return DATE_REVIVAL_KEYS.has(key);
}
