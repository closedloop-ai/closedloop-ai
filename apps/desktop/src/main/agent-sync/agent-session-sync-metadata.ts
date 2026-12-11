import {
  AGENT_TURN_TIMESTAMPS_METADATA_KEY,
  deriveAgentTurnTimestamps,
} from "@repo/lib/agent-sessions/agent-turn-timestamps";
import {
  deriveHumanTurnTimestamps,
  HUMAN_TURN_TIMESTAMPS_METADATA_KEY,
} from "@repo/lib/agent-sessions/human-turn-timestamps";
import {
  compactMetadataForPreview,
  MAX_METADATA_MESSAGES,
  type MetadataContentPolicy,
} from "@repo/lib/agent-sessions/metadata-preview";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";

export function compactSessionMetadataForSync(
  metadata: SyncedAgentSession["metadata"],
  contentPolicy: MetadataContentPolicy,
  options: { hasTokenEvents: boolean }
): SyncedAgentSession["metadata"] {
  const withHuman = withDerivedTurnTimestamps(
    metadata,
    HUMAN_TURN_TIMESTAMPS_METADATA_KEY,
    deriveHumanTurnTimestamps
  );
  const withAgent = withDerivedTurnTimestamps(
    withHuman,
    AGENT_TURN_TIMESTAMPS_METADATA_KEY,
    options.hasTokenEvents ? deriveNothing : deriveAgentTurnTimestamps
  );
  return compactMetadataForPreview(
    withAgent,
    contentPolicy
  ) as SyncedAgentSession["metadata"];
}

function withDerivedTurnTimestamps(
  metadata: SyncedAgentSession["metadata"],
  key: string,
  derive: (metadata: unknown) => string[] | null
): SyncedAgentSession["metadata"] {
  if (typeof metadata !== "object" || metadata === null) {
    return metadata;
  }
  const blob = metadata as Record<string, unknown>;
  const derived = derive(metadata);
  if (derived === null || derivationCouldBeShort(blob, key)) {
    return withoutKey(blob, key);
  }
  return {
    ...metadata,
    [key]: derived,
  } as SyncedAgentSession["metadata"];
}

function derivationCouldBeShort(
  blob: Record<string, unknown>,
  key: string
): boolean {
  return (
    key in blob &&
    Array.isArray(blob.messages) &&
    blob.messages.length >= MAX_METADATA_MESSAGES
  );
}

function withoutKey(
  blob: Record<string, unknown>,
  key: string
): SyncedAgentSession["metadata"] {
  if (!(key in blob)) {
    return blob as SyncedAgentSession["metadata"];
  }
  const { [key]: _dropped, ...rest } = blob;
  return rest as SyncedAgentSession["metadata"];
}

export function boundSessionMetadataToBytes(
  metadata: SyncedAgentSession["metadata"],
  maxBytes: number
): SyncedAgentSession["metadata"] {
  if (typeof metadata !== "object" || metadata === null) {
    return metadata;
  }
  const kept: Record<string, unknown> = Object.create(null);
  let bytes = EMPTY_JSON_OBJECT_BYTES;
  let keptAny = false;
  for (const [key, value] of Object.entries(metadata)) {
    const entryBytes =
      Buffer.byteLength(JSON.stringify({ [key]: value })) -
      EMPTY_JSON_OBJECT_BYTES;
    const separatorBytes = keptAny ? 1 : 0;
    if (bytes + separatorBytes + entryBytes > maxBytes) {
      continue;
    }
    kept[key] = value;
    bytes += separatorBytes + entryBytes;
    keptAny = true;
  }
  return { ...kept } as SyncedAgentSession["metadata"];
}

const EMPTY_JSON_OBJECT_BYTES = 2;

export function chunkWithBoundedMetadata(
  session: SyncedAgentSession,
  startingBudget: number,
  chunk: (candidate: SyncedAgentSession) => SyncedAgentSession[]
): SyncedAgentSession[] | null {
  const metadata = session.metadata;
  if (typeof metadata !== "object" || metadata === null) {
    return null;
  }
  let budget = Math.max(
    0,
    Math.min(startingBudget, Buffer.byteLength(JSON.stringify(metadata)) - 1)
  );
  let attemptsLeft =
    Object.keys(metadata).length * MAX_DEGRADE_ATTEMPTS_PER_KEY + 1;
  for (;;) {
    const bounded = boundSessionMetadataToBytes(metadata, budget);
    if (Object.keys(bounded ?? {}).length === 0) {
      return null;
    }
    const chunks = chunk(withWithheldMetadataKeys(session, metadata, bounded));
    if (chunks.length > 0) {
      return chunks;
    }
    attemptsLeft -= 1;
    if (attemptsLeft <= 0) {
      return null;
    }
    budget = Buffer.byteLength(JSON.stringify(bounded)) - 1;
  }
}

const MAX_DEGRADE_ATTEMPTS_PER_KEY = 4;

export const METADATA_WITHHELD_KEYS_FIELD = "metadataWithheldKeys" as const;

function withWithheldMetadataKeys(
  session: SyncedAgentSession,
  original: SyncedAgentSession["metadata"],
  bounded: SyncedAgentSession["metadata"]
): SyncedAgentSession {
  const withheld = withheldMetadataKeys(original, bounded);
  if (withheld.length === 0) {
    return { ...session, metadata: bounded };
  }
  return {
    ...session,
    metadata: bounded,
    [METADATA_WITHHELD_KEYS_FIELD]: withheld,
  };
}

function withheldMetadataKeys(
  original: SyncedAgentSession["metadata"],
  bounded: SyncedAgentSession["metadata"]
): string[] {
  if (typeof original !== "object" || original === null) {
    return [];
  }
  const kept = new Set(Object.keys(bounded ?? {}));
  return Object.keys(original).filter((key) => !kept.has(key));
}

function deriveNothing(): null {
  return null;
}
