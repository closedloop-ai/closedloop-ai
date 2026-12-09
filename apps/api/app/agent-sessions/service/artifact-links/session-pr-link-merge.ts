import { POSTGRES_INT4_MAX } from "@closedloop-ai/loops-api/column-limits";
import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import type {
  PersistedSessionPrRef,
  SyncedBranchLifecycleEvent,
  SyncedSessionPrRef,
} from "@repo/api/src/types/session-artifact-link";
import {
  isProseDerivedSessionPrRef,
  sessionPrIdentityKey,
  sessionPrRefsFromMetadata,
} from "@repo/api/src/types/session-artifact-link";
import {
  mergeBranchLifecycleEvents,
  readBranchLifecycleEventsFromMetadata,
} from "./branch-lifecycle-events";
import {
  type BranchRefAggregate,
  hasPullRequestHeadPrIdentity,
  mergePersistedSessionPrRefs,
} from "./branch-ref-aggregate";

export type PrRefByBranch = {
  relationTypes: Set<SyncedSessionPrRef["relationType"]>;
  refs: Map<string, PrRefByIdentity>;
  branchLifecycleEvents: SyncedBranchLifecycleEvent[];
  branchAssociation?: BranchRefAggregate;
};

export type PrRefByIdentity = {
  relationTypes: Set<SyncedSessionPrRef["relationType"]>;
  repositoryFullName: string;
  prNumber: number;

  method?: string;
};

export const SessionPrLinkWriteMode = {
  Replace: "replace",
  Merge: "merge",
} as const;
export type SessionPrLinkWriteMode =
  (typeof SessionPrLinkWriteMode)[keyof typeof SessionPrLinkWriteMode];

export function mergeSessionPrRefsAcrossPages(
  ...groups: readonly (readonly PersistedSessionPrRef[] | undefined)[]
): PersistedSessionPrRef[] {
  const byIdentity = new Map<
    string,
    { strong: PersistedSessionPrRef[]; prose: PersistedSessionPrRef[] }
  >();
  for (const group of groups) {
    for (const ref of group ?? []) {
      const identity = sessionPrIdentityKey(
        ref.repositoryFullName,
        ref.prNumber
      );
      const tiers = byIdentity.get(identity) ?? { strong: [], prose: [] };
      if (isProseDerivedSessionPrRef(ref)) {
        tiers.prose.push(ref);
      } else {
        tiers.strong.push(ref);
      }
      byIdentity.set(identity, tiers);
    }
  }

  const selected = [...byIdentity.values()].flatMap((tiers) =>
    tiers.strong.length > 0 ? tiers.strong : tiers.prose
  );
  return mergePersistedSessionPrRefs(selected);
}

export function relationTypesFromPrRefs(
  prRefs: readonly PersistedSessionPrRef[]
): PersistedSessionPrRef["relationTypes"] {
  return [...new Set(prRefs.flatMap((ref) => ref.relationTypes))].sort();
}

export function persistedPrRefs(ref: PrRefByBranch): PersistedSessionPrRef[] {
  return [...ref.refs.values()]
    .map((entry) => ({
      repositoryFullName: entry.repositoryFullName,
      prNumber: entry.prNumber,
      relationTypes: [...entry.relationTypes].sort(),
      ...(entry.method ? { method: entry.method } : {}),
    }))
    .sort((left, right) => {
      const repositoryOrder = sessionPrIdentityKey(
        left.repositoryFullName,
        0
      ).localeCompare(sessionPrIdentityKey(right.repositoryFullName, 0));
      return repositoryOrder || left.prNumber - right.prNumber;
    });
}

export function foldStoredLinkIntoBranchRef(
  ref: PrRefByBranch,
  storedMetadata: unknown
): void {
  replaceBranchRefIdentities(
    ref,
    mergeSessionPrRefsAcrossPages(
      sessionPrRefsFromMetadata(storedMetadata),
      persistedPrRefs(ref)
    )
  );
  ref.branchLifecycleEvents = mergeBranchLifecycleEvents(
    readBranchLifecycleEventsFromMetadata(storedMetadata),
    ref.branchLifecycleEvents
  );
}

export function foldBranchAssociationIntoBranchRef(ref: PrRefByBranch): void {
  const association = ref.branchAssociation;
  if (!(association && hasPullRequestHeadPrIdentity(association))) {
    return;
  }
  replaceBranchRefIdentities(
    ref,
    mergeSessionPrRefsAcrossPages(persistedPrRefs(ref), association.prRefs)
  );
}

/**
 * ISS-9859: whether this payload is a CONTINUATION part of a paginated PR
 * sequence, carrying one page of the session's PR set rather than all of it.
 *
 * The ONE predicate both PR lanes read. The link lane merges on it
 * (`session-pr-link-persistence.ts`) and the `pullRequests` blob appends on it
 * (`session-pull-requests-blob.ts`). A part one lane treats as a page and the
 * other as the whole set leaves the blob and the links describing different PR
 * sets.
 *
 * Requires the producer's marker AND a chunk position a real sequence can have.
 * The non-zero index is not redundant: page 0 of a sequence carries `false`
 * (`isPaginatedPrListPageZero`), so it replaces and retracts for the whole
 * sequence, and a `true` payload with no chunk would otherwise never retract
 * anything. `total` has no ceiling (ISS-14597, operator ruling): a client
 * that never sends a sequence's last part leaves its own session unretracted,
 * which it could already do by stopping short of any bound.
 *
 * Anything else falls back to Replace, never to a rejection. Rejecting the
 * payload would drop the session's events with it (agent-sessions `AGENTS.md`,
 * "Chunking"), while Replace retracts, so nothing accumulates.
 */
export function isPrRefContinuationPart(
  session: Pick<SyncedAgentSession, "prRefsPaginated" | "chunk">
): boolean {
  const chunk = session.chunk;
  return (
    session.prRefsPaginated === true &&
    isRealSequencePosition(chunk) &&
    chunk.index > 0
  );
}

export function isPaginatedPrListPageZero(
  session: Pick<SyncedAgentSession, "prRefsPaginated" | "chunk">
): boolean {
  return (
    session.prRefsPaginated === false && isRealSequencePosition(session.chunk)
  );
}

export function isRealSequencePosition(
  chunk: SyncedAgentSession["chunk"]
): chunk is NonNullable<SyncedAgentSession["chunk"]> {
  return (
    chunk != null &&
    Number.isSafeInteger(chunk.index) &&
    Number.isSafeInteger(chunk.total) &&
    chunk.index >= 0 &&
    chunk.index < chunk.total &&
    chunk.total <= POSTGRES_INT4_MAX
  );
}

function replaceBranchRefIdentities(
  ref: PrRefByBranch,
  folded: readonly PersistedSessionPrRef[]
): void {
  ref.refs = new Map(
    folded.map((entry) => [
      sessionPrIdentityKey(entry.repositoryFullName, entry.prNumber),
      {
        relationTypes: new Set(entry.relationTypes),
        repositoryFullName: entry.repositoryFullName,
        prNumber: entry.prNumber,
        ...(entry.method ? { method: entry.method } : {}),
      },
    ])
  );
  ref.relationTypes = new Set(relationTypesFromPrRefs(folded));
}
