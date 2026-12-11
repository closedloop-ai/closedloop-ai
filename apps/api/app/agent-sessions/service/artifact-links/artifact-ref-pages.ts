import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { isRealSequencePosition } from "./session-pr-link-merge";

/**
 * ISS-14597: a later page of a session's `artifactRefs`. It declares a slice of
 * the session's refs, so no ref lane may retract what it does not carry; page 0
 * of the same sequence already replaced against the set it declared.
 */
export function isArtifactRefContinuationPart(
  session: Pick<SyncedAgentSession, "artifactRefsPaginated" | "chunk">
): boolean {
  const chunk = session.chunk;
  return (
    session.artifactRefsPaginated === true &&
    isRealSequencePosition(chunk) &&
    chunk.index > 0
  );
}

/** Any page of a paged `artifactRefs` sequence, page 0 included. */
export function isArtifactRefPagePart(
  session: Pick<SyncedAgentSession, "artifactRefsPaginated" | "chunk">
): boolean {
  return (
    (session.artifactRefsPaginated === false ||
      isArtifactRefContinuationPart(session)) &&
    isRealSequencePosition(session.chunk)
  );
}
