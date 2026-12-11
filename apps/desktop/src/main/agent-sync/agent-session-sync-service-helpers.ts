import { formatBinaryBytes } from "@repo/lib/format-bytes";
import type { SessionCursorRow } from "./agent-session-read-model.js";
import { MAX_OBSERVED_TOP_IDS } from "./agent-session-sync-backoff-policy.js";
import type { PersistedSyncState } from "./agent-session-sync-source.js";

export function collectIdsAtTimestamp(
  rows: readonly SessionCursorRow[],
  updatedAt: string
): Set<string> {
  const ids = new Set<string>();
  for (const row of rows) {
    if (row.updated_at !== updatedAt) {
      break;
    }
    ids.add(row.id);
  }
  return ids;
}

export function capPersistedTopIds(
  ids: ReadonlySet<string>,
  onOverflow: (message: string) => void
): string[] {
  if (ids.size <= MAX_OBSERVED_TOP_IDS) {
    return [...ids];
  }
  onOverflow(
    `tied-top id set of ${ids.size} exceeds ${MAX_OBSERVED_TOP_IDS}; ` +
      "persisting an empty set and falling back to re-scan-from-timestamp on restart"
  );
  return [];
}

export function formatBytes(bytes: number): string {
  return formatBinaryBytes(bytes);
}

export function isLocalSerializationError(error: unknown): boolean {
  if (!(error instanceof TypeError)) {
    return false;
  }
  const message = error.message.toLowerCase();
  return (
    message.includes("circular") ||
    message.includes("serialize") ||
    message.includes("bigint")
  );
}

export function buildPersistedCursorState(
  input: {
    observedTopUpdatedAt: string | null;
    observedIdsAtTopUpdatedAt: ReadonlySet<string>;
    deadLetteredIds: Iterable<string>;
  },
  onOverflow: (message: string) => void
): PersistedSyncState {
  return {
    observedTopUpdatedAt: input.observedTopUpdatedAt,
    observedIdsAtTopUpdatedAt: capPersistedTopIds(
      input.observedIdsAtTopUpdatedAt,
      onOverflow
    ),
    deadLetteredIds: [...input.deadLetteredIds],
  };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping C0/DEL from an untrusted server string is the whole point of this pattern.
const CONTROL_CHARS_PATTERN = /[\u0000-\u001F\u007F]/g;

export function sanitizeUntrustedServerText(
  value: string,
  maxChars: number
): string {
  return value.replace(CONTROL_CHARS_PATTERN, "").slice(0, maxChars);
}

export class AgentSessionSyncTransportError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AgentSessionSyncTransportError";
  }
}
