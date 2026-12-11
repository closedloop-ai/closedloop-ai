import type { ReadSessionDeadLetterState } from "../agent-sync/agent-session-dead-letter-sync-state.js";
import {
  type AgentSessionSyncSource,
  buildAgentSessionSyncSourceKey,
} from "../agent-sync/agent-session-sync-source.js";
import { readPendingOutboxIds } from "../agent-sync/sync-source-reply-boundary.js";
import type { OutboxDisclosureInput } from "./local-transcript-cloud-sync.js";

const EMPTY_PENDING_OUTBOX_IDS: ReadonlySet<string> = new Set<string>();

export type PendingOutboxLookup =
  | {
      available: true;
      ids: ReadonlySet<string>;
      readDeadLetterState?: ReadSessionDeadLetterState;
    }
  | { available: false };

export const DEFAULT_PENDING_OUTBOX_LOOKUP: PendingOutboxLookup = {
  available: true,
  ids: EMPTY_PENDING_OUTBOX_IDS,
};

export async function loadPendingOutboxIdSet(
  source: AgentSessionSyncSource,
  computeTargetId: string | null,
  readDeadLetterState?: ReadSessionDeadLetterState
): Promise<PendingOutboxLookup> {
  if (!computeTargetId) {
    return { available: false };
  }
  if (!source.loadPendingOutboxIds) {
    return {
      available: true,
      ids: EMPTY_PENDING_OUTBOX_IDS,
      readDeadLetterState,
    };
  }
  try {
    const sourceKey = buildAgentSessionSyncSourceKey(computeTargetId);
    const ids = readPendingOutboxIds(
      await source.loadPendingOutboxIds(sourceKey)
    );
    if (!ids) {
      return { available: false };
    }
    return {
      available: true,
      ids: ids.length > 0 ? new Set(ids) : EMPTY_PENDING_OUTBOX_IDS,
      readDeadLetterState,
    };
  } catch {
    return { available: false };
  }
}

export function resolveOutboxDisclosureInput(
  lookup: PendingOutboxLookup,
  externalSessionId: string
): OutboxDisclosureInput {
  if (!lookup.available) {
    return { known: false };
  }
  const deadLetter = lookup.readDeadLetterState?.(externalSessionId);
  return {
    known: true,
    pending: lookup.ids.has(externalSessionId),
    ...(deadLetter ? { deadLetter } : {}),
  };
}

export function outboxLookupWithoutPendingRead(
  readDeadLetterState: ReadSessionDeadLetterState | undefined
): PendingOutboxLookup {
  return {
    available: true,
    ids: EMPTY_PENDING_OUTBOX_IDS,
    readDeadLetterState,
  };
}
