export type SyncedSessionDefinitionWrites = {
  definitionWriteHashes?: string[];
  definitionWriteTimes?: Record<string, string>;
};

export const MAX_SESSION_DEFINITION_WRITE_HASHES = 1000;

export function isDefinitionHash(value: unknown): value is string {
  return typeof value === "string" && DEFINITION_HASH_RE.test(value);
}

const DEFINITION_HASH_RE = /^[0-9a-f]{64}$/;
