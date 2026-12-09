import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { LinkType } from "@repo/api/src/types/artifact";
import {
  isProseDerivedSessionPrRef,
  SessionPrRelationType,
  sessionPrIdentityKey,
  sessionPrRefsFromMetadata,
} from "@repo/api/src/types/session-artifact-link";
import {
  SessionPrLinkAudience,
  sessionPrLinkKindWhere,
} from "@/lib/session-pr-links";
import type { AgentSessionUpsertTx } from "../records";
import { isArtifactRefContinuationPart } from "./artifact-ref-pages";
import { persistSessionPrArtifactLinks } from "./pr-links";
import {
  type SessionPrRefWithMethod,
  withProseDerivedPrRefs,
} from "./prose-pr-refs";
import {
  resolveSessionPrDetailMap,
  type SessionPullRequestDetailMap,
} from "./pull-request-details";
import {
  isPaginatedPrListPageZero,
  isPrRefContinuationPart,
  SessionPrLinkWriteMode,
} from "./session-pr-link-merge";

export async function persistSessionPullRequestArtifactLinks(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    sessionArtifactId: string;
    session: SyncedAgentSession;
    pullRequestDetails: SessionPullRequestDetailMap;
    providerLocksHeld?: boolean;
  }
): Promise<void> {
  const sessionPrRefs = await withStoredProseRefsOnArtifactRefSlice(
    tx,
    input,
    withProseDerivedPrRefs(input.session)
  );
  const prLinkDetails = await resolveSessionPrDetailMap(
    tx,
    input.organizationId,
    sessionPrRefs,
    input.pullRequestDetails
  );
  await persistSessionPrArtifactLinks(
    tx,
    input.organizationId,
    input.sessionArtifactId,
    sessionPrRefs,
    prLinkDetails,
    resolveSessionPrLinkWriteMode(input.session),
    input.providerLocksHeld
  );
}

/**
 * ISS-9859: Merge for a continuation part of a paginated PR sequence, Replace
 * for everything else. Which payloads count is {@link isPrRefContinuationPart},
 * the predicate the `pullRequests` blob lane shares. ISS-14597: a later page
 * of paged `artifactRefs` merges too, since its prose PR refs are a slice,
 * unless it is also PR-list page 0, whose whole-set replace must still run.
 */
function resolveSessionPrLinkWriteMode(
  session: SyncedAgentSession
): SessionPrLinkWriteMode {
  return isPrRefContinuationPart(session) ||
    (isArtifactRefContinuationPart(session) &&
      !isPaginatedPrListPageZero(session))
    ? SessionPrLinkWriteMode.Merge
    : SessionPrLinkWriteMode.Replace;
}

/**
 * ISS-14597: PR-list page 0 on a later `artifactRefs` page replaces the PR set,
 * but its prose refs are one slice of the session's. The prose refs earlier
 * pages stored ride along so the replace does not retract them.
 */
async function withStoredProseRefsOnArtifactRefSlice(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    sessionArtifactId: string;
    session: SyncedAgentSession;
  },
  sessionPrRefs: SessionPrRefWithMethod[] | undefined
): Promise<SessionPrRefWithMethod[] | undefined> {
  if (
    sessionPrRefs === undefined ||
    !isPaginatedPrListPageZero(input.session) ||
    !isArtifactRefContinuationPart(input.session)
  ) {
    return sessionPrRefs;
  }
  const storedLinks = await tx.artifactLink.findMany({
    where: {
      organizationId: input.organizationId,
      sourceId: input.sessionArtifactId,
      linkType: LinkType.RelatesTo,
      ...sessionPrLinkKindWhere(SessionPrLinkAudience.Evidence),
    },
    select: { metadata: true },
  });
  const carried = new Map<string, SessionPrRefWithMethod>(
    sessionPrRefs.map((ref) => [
      sessionPrIdentityKey(ref.repositoryFullName, ref.prNumber),
      ref,
    ])
  );
  for (const link of storedLinks) {
    for (const ref of sessionPrRefsFromMetadata(link.metadata)) {
      const identity = sessionPrIdentityKey(
        ref.repositoryFullName,
        ref.prNumber
      );
      if (
        ref.method &&
        isProseDerivedSessionPrRef(ref) &&
        !carried.has(identity)
      ) {
        carried.set(identity, {
          repositoryFullName: ref.repositoryFullName,
          prNumber: ref.prNumber,
          relationType: SessionPrRelationType.Referenced,
          method: ref.method,
        });
      }
    }
  }
  return [...carried.values()];
}
