import { MAX_SUPPORTED_DATA_REVISION } from "@repo/api/src/types/agent-session";

export const WireDataRevisionSkipReason = {
  RevisionPending: "revision_pending",
  RevisionTooNew: "revision_too_new",
} as const;

export type WireDataRevisionSkipReason =
  (typeof WireDataRevisionSkipReason)[keyof typeof WireDataRevisionSkipReason];

export const SessionGateHoldReason = {
  ForeignChunk: "foreign_chunk",
  SequenceAssembling: "sequence_assembling",
} as const;

export type SessionGateHoldReason =
  (typeof SessionGateHoldReason)[keyof typeof SessionGateHoldReason];

export type SessionHoldReason =
  | WireDataRevisionSkipReason
  | SessionGateHoldReason;

export type SentinelHoldReason = Exclude<
  SessionHoldReason,
  typeof SessionGateHoldReason.ForeignChunk
>;

export type WireDataRevisionDisposition =
  | {
      kind: "use";
      revision: number | null | undefined;
    }
  | { kind: "skip"; reason: WireDataRevisionSkipReason };

export function resolveSessionWireDataRevisionDisposition(session: {
  dataRevision?: number | null;
  chunk?: { total: number } | null;
}): WireDataRevisionDisposition {
  return resolveWireDataRevisionDisposition({
    dataRevision: session.dataRevision,
    isChunked: session.chunk != null && session.chunk.total > 1,
  });
}

export function resolveWireDataRevisionDisposition(input: {
  dataRevision: number | null | undefined;
  isChunked: boolean;
}): WireDataRevisionDisposition {
  const revision = input.dataRevision;
  if (revision == null) {
    return { kind: "use", revision };
  }
  if (revision >= 1 && revision <= MAX_SUPPORTED_DATA_REVISION) {
    return { kind: "use", revision };
  }
  if (revision > MAX_SUPPORTED_DATA_REVISION) {
    return {
      kind: "skip",
      reason: WireDataRevisionSkipReason.RevisionTooNew,
    };
  }
  if (revision === 0 && !input.isChunked) {
    return { kind: "use", revision: undefined };
  }
  return {
    kind: "skip",
    reason: WireDataRevisionSkipReason.RevisionPending,
  };
}
