/**
 * @file agent-session-sync-pr-ref-chunking.ts
 * @description ISS-9859 — the pieces of the PR-list pagination decision that
 * are not the chunker itself, kept out of `agent-session-sync-payload.ts` so
 * that file stays under the 1,000-line ceiling.
 *
 * A session states its PRs in two lists: `prRefs` (the link identities) and the
 * legacy `prs` blob. The producer caps neither, so either one alone can grow
 * past what a part can replicate. Both ride EVERY part whole, exactly as they
 * always have, and are split across parts only when all three hold: the server
 * advertised `agentSessionSyncPrRefChunking` (it merges a part marked
 * `prRefsPaginated` instead of replacing), the session carries PR data at all,
 * and the PR lists are why the replicated split failed. That last condition is
 * what {@link prListsCausedTheSplitFailure} answers, and it matters: a session
 * that fails on an event or tiling row no part can carry is not helped by
 * paginating a handful of PRs, and paginating it anyway would put it on the
 * merge path for no gain.
 *
 * The two lists page together because paginating one alone leaves the other
 * replicated whole into every part, and a session with enough PRs then
 * dead-letters on that list despite the negotiated capability.
 */
import type { SessionPR } from "@repo/api/src/types/agent-session";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";

export function sessionWithoutPrLists(
  session: SyncedAgentSession
): SyncedAgentSession {
  const { prRefs: _omittedRefs, prs: _omittedPrs, ...rest } = session;
  return rest;
}

export function canPaginatePrLists(
  session: SyncedAgentSession,
  prRefChunkingSupported: boolean
): boolean {
  return (
    prRefChunkingSupported &&
    ((session.prRefs?.length ?? 0) > 0 || (session.prs?.length ?? 0) > 0)
  );
}

/**
 * Were the PR lists the reason the replicated split produced no chunk?
 *
 * Answered by re-splitting the same session with both lists removed: if that
 * still produces nothing, the session is unchunkable for some other reason
 * (an event or tiling row no part can carry, or the base alone exceeds the
 * cap) and pagination cannot rescue it.
 */
export function prListsCausedTheSplitFailure(
  splitWithoutPrLists: readonly SyncedAgentSession[]
): boolean {
  return splitWithoutPrLists.length > 0;
}

export function markPrListContinuations(chunks: SyncedAgentSession[]): void {
  const prListParts = chunks.filter((chunk) => chunk.prRefsPaginated === false);
  for (const continuation of prListParts.slice(1)) {
    continuation.prRefsPaginated = true;
  }
}

export function paginatedPrListStreams(
  session: SyncedAgentSession,
  paginating: boolean
): {
  prRefs: NonNullable<SyncedAgentSession["prRefs"]>;
  prs: SessionPR[];
} {
  return paginating
    ? { prRefs: session.prRefs ?? [], prs: session.prs ?? [] }
    : { prRefs: [], prs: [] };
}
