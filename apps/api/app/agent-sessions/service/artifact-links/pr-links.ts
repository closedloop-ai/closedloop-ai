import { LinkType } from "@repo/api/src/types/artifact";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import type { JsonObject } from "@repo/api/src/types/common";
import type { PersistedSessionPrRef } from "@repo/api/src/types/session-artifact-link";
import {
  isProseDerivedSessionPrRef,
  SessionArtifactLinkKind,
  sessionPrIdentityKey,
  sessionPrRefsFromMetadata,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";
import { parseJsonObject } from "@/lib/json-schema";
import {
  SessionPrLinkAudience,
  sessionPrLinkKindWhere,
} from "@/lib/session-pr-links";
import { acquireSessionArtifactLinksAdvisoryLock } from "../advisory-locks";
import type { AgentSessionUpsertTx } from "../records";
import {
  mergeBranchLifecycleEvents,
  readBranchLifecycleEventsFromMetadata,
} from "./branch-lifecycle-events";
import { deleteBranchMaterializationRetriesForAggregatesTx } from "./branch-materialization-retry-delete";
import { pruneStalePullRequestHeadBranchRetriesTx } from "./branch-materialization-retry-pruning";
import {
  type BranchRefAggregate,
  mergeBranchRefAggregates,
} from "./branch-ref-aggregate";
import type { SessionPrRefWithMethod } from "./prose-pr-refs";
import {
  type SessionPullRequestDetailMap,
  sessionPullRequestDetailKey,
} from "./pull-request-details";
import { upsertSessionBranchLinkRows } from "./session-branch-link-rows-upsert";
import {
  buildSessionBranchLinkWriteData,
  collectSessionArtifactLinkKinds,
  type ExistingSessionBranchLinkState,
  prLinkKind,
  SessionBranchLinkEvidenceSource,
  topLevelLinkKind,
  withoutSessionBranchProjectionFields,
  withoutSessionPrIdentityFields,
} from "./session-branch-link-writer";
import {
  foldBranchAssociationIntoBranchRef,
  foldStoredLinkIntoBranchRef,
  type PrRefByBranch,
  type PrRefByIdentity,
  persistedPrRefs,
  SessionPrLinkWriteMode,
} from "./session-pr-link-merge";
import { SESSION_PR_LINK_SOURCE } from "./session-pr-link-source";
import { acquireSessionPullRequestProviderLocks } from "./session-pull-request-provider-locks";
import { storeUnresolvedRefs } from "./unresolved-refs";

export type UnresolvedPrRef = {
  repositoryFullName: string;
  prNumber: number;
  cause?: string;
};

function aggregatePrRefsByBranch(
  prRefs: SessionPrRefWithMethod[],
  prDetailsByIdentity: SessionPullRequestDetailMap
): {
  byBranch: Map<string, PrRefByBranch>;
  unresolved: SessionPrRefWithMethod[];
} {
  const byBranch = new Map<string, PrRefByBranch>();
  const unresolved: SessionPrRefWithMethod[] = [];

  for (const prRef of prRefs) {
    const resolution = prDetailsByIdentity.get(
      sessionPullRequestDetailKey(prRef.repositoryFullName, prRef.prNumber)
    );

    if (!resolution) {
      unresolved.push(prRef);
      continue;
    }

    const existing = byBranch.get(resolution.branchArtifactId);
    if (existing) {
      existing.relationTypes.add(prRef.relationType);
      mergeIdentityInto(existing.refs, prRef);
      existing.branchLifecycleEvents = mergeBranchLifecycleEvents(
        existing.branchLifecycleEvents,
        prRef.branchLifecycleEvents
      );
      mergeBranchAssociationInto(existing, resolution.branchAssociation);
      continue;
    }
    const refs = new Map<string, PrRefByIdentity>();
    mergeIdentityInto(refs, prRef);
    byBranch.set(resolution.branchArtifactId, {
      relationTypes: new Set([prRef.relationType]),
      refs,
      branchLifecycleEvents: prRef.branchLifecycleEvents ?? [],
      ...(resolution.branchAssociation
        ? { branchAssociation: resolution.branchAssociation }
        : {}),
    });
  }

  return { byBranch, unresolved };
}

function mergeBranchAssociationInto(
  existing: PrRefByBranch,
  incoming: BranchRefAggregate | undefined
): void {
  if (!incoming) {
    return;
  }
  existing.branchAssociation = existing.branchAssociation
    ? mergeBranchRefAggregates(existing.branchAssociation, incoming)
    : incoming;
}

function mergeIdentityInto(
  refs: Map<string, PrRefByIdentity>,
  prRef: SessionPrRefWithMethod
): void {
  const identity = sessionPrIdentityKey(
    prRef.repositoryFullName,
    prRef.prNumber
  );
  const existingRef = refs.get(identity);
  if (!existingRef) {
    refs.set(identity, {
      relationTypes: new Set([prRef.relationType]),
      repositoryFullName: prRef.repositoryFullName,
      prNumber: prRef.prNumber,
      ...(prRef.method ? { method: prRef.method } : {}),
    });
    return;
  }
  existingRef.relationTypes.add(prRef.relationType);
  if (!prRef.method) {
    Reflect.deleteProperty(existingRef, "method");
  }
}

function storeUnresolvedPrRefs(
  tx: AgentSessionUpsertTx,
  sessionArtifactId: string,
  unresolvedPrRefs: UnresolvedPrRef[]
): Promise<void> {
  return storeUnresolvedRefs<UnresolvedPrRef>(
    tx,
    sessionArtifactId,
    "_unresolvedPrRefs",
    (value): value is UnresolvedPrRef =>
      value != null &&
      typeof value === "object" &&
      typeof (value as Record<string, unknown>).repositoryFullName ===
        "string" &&
      typeof (value as Record<string, unknown>).prNumber === "number" &&
      ((value as Record<string, unknown>).cause === undefined ||
        typeof (value as Record<string, unknown>).cause === "string"),

    (ref) => sessionPrIdentityKey(ref.repositoryFullName, ref.prNumber),
    unresolvedPrRefs
  );
}

async function resolvePreserveTargetIds(
  tx: AgentSessionUpsertTx,
  sessionArtifactId: string,
  byBranch: Map<string, PrRefByBranch>,
  unresolved: SessionPrRefWithMethod[]
): Promise<Set<string>> {
  const ids = new Set(byBranch.keys());
  if (unresolved.length === 0) {
    return ids;
  }
  const existingPrLinks = await tx.artifactLink.findMany({
    where: {
      sourceId: sessionArtifactId,
      linkType: LinkType.RelatesTo,
      ...sessionPrLinkKindWhere(SessionPrLinkAudience.Evidence),
    },
    select: { targetId: true, metadata: true },
  });
  for (const link of existingPrLinks) {
    const refs = sessionPrRefsFromMetadata(link.metadata);
    for (const unresolvedRef of unresolved) {
      const existingRef = refs.find(
        (ref) =>
          sessionPrIdentityKey(ref.repositoryFullName, ref.prNumber) ===
          sessionPrIdentityKey(
            unresolvedRef.repositoryFullName,
            unresolvedRef.prNumber
          )
      );
      if (!existingRef) {
        continue;
      }
      mergePreservedUnresolvedRef(
        byBranch,
        link.targetId,
        unresolvedRef,
        existingRef
      );
      ids.add(link.targetId);
    }
  }
  return ids;
}

export async function persistSessionPrArtifactLinks(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  sessionArtifactId: string,
  prRefs: SessionPrRefWithMethod[] | undefined,
  prDetailsByIdentity: SessionPullRequestDetailMap,

  mode: SessionPrLinkWriteMode = SessionPrLinkWriteMode.Replace,
  providerLocksHeld = false
): Promise<void> {
  if (prRefs === undefined) {
    return;
  }
  const isMerge = mode === SessionPrLinkWriteMode.Merge;

  if (!providerLocksHeld) {
    await acquireSessionPullRequestProviderLocks(tx, {
      organizationId,
      prRefs,
    });
  }
  const { byBranch, unresolved } = aggregatePrRefsByBranch(
    prRefs,
    prDetailsByIdentity
  );
  if (!isMerge) {
    await pruneStalePullRequestHeadBranchRetriesTx(tx, {
      organizationId,
      sourceArtifactId: sessionArtifactId,
      currentPrRefs: prRefs,
    });
  }

  await acquireSessionArtifactLinksAdvisoryLock(tx, {
    organizationId,
    sessionArtifactId,
  });

  if (!isMerge) {
    const preserveTargetIds = await resolvePreserveTargetIds(
      tx,
      sessionArtifactId,
      byBranch,
      unresolved
    );

    await downgradeRemovedPrEvidence(
      tx,
      organizationId,
      sessionArtifactId,
      preserveTargetIds
    );

    await retractRemovedPrLinks(
      tx,
      organizationId,
      sessionArtifactId,
      preserveTargetIds
    );
  }

  const resolvedEntries = [...byBranch].filter(
    ([branchArtifactId]) => branchArtifactId !== sessionArtifactId
  );
  const existingStateByTargetId = await loadExistingLinkStateByTargetId(
    tx,
    organizationId,
    sessionArtifactId,
    resolvedEntries.map(([branchArtifactId]) => branchArtifactId)
  );

  const linkWrites: SessionPrLinkWrite[] = [];
  const retryAggregates: BranchRefAggregate[] = [];
  for (const [branchArtifactId, ref] of resolvedEntries) {
    const existingState = existingStateByTargetId.get(branchArtifactId);
    if (isMerge) {
      foldStoredLinkIntoBranchRef(ref, existingState?.metadata);
    }
    foldBranchAssociationIntoBranchRef(ref);
    linkWrites.push({
      branchArtifactId,
      data: buildSessionPrLinkWriteData({ existingState, isMerge, ref }),
    });
    if (ref.branchAssociation) {
      retryAggregates.push(ref.branchAssociation);
    }
  }

  await upsertSessionBranchLinkRows(tx, {
    organizationId,
    sessionArtifactId,
    rows: linkWrites.map(({ branchArtifactId, data }) => ({
      targetId: branchArtifactId,
      data,
    })),
  });
  await deleteBranchMaterializationRetriesForAggregatesTx(tx, {
    organizationId,
    sourceArtifactId: sessionArtifactId,
    aggregates: retryAggregates,
  });

  if (unresolved.length > 0) {
    await storeUnresolvedPrRefs(
      tx,
      sessionArtifactId,
      unresolved.map((ref) => ({
        repositoryFullName: ref.repositoryFullName,
        prNumber: ref.prNumber,
      }))
    );
  }
}

function mergePreservedUnresolvedRef(
  byBranch: Map<string, PrRefByBranch>,
  branchArtifactId: string,
  incoming: SessionPrRefWithMethod,
  persisted: PersistedSessionPrRef
): void {
  const identity = sessionPrIdentityKey(
    incoming.repositoryFullName,
    incoming.prNumber
  );
  const relationTypes = new Set([
    ...persisted.relationTypes,
    incoming.relationType,
  ]);

  const method =
    incoming.method && persisted.method ? incoming.method : undefined;
  const existing = byBranch.get(branchArtifactId);
  if (existing) {
    existing.relationTypes.add(incoming.relationType);
    existing.refs.set(identity, {
      repositoryFullName: normalizeRepoFullName(incoming.repositoryFullName),
      prNumber: incoming.prNumber,
      relationTypes,
      ...(method ? { method } : {}),
    });
    existing.branchLifecycleEvents = mergeBranchLifecycleEvents(
      existing.branchLifecycleEvents,
      incoming.branchLifecycleEvents
    );
    return;
  }
  byBranch.set(branchArtifactId, {
    relationTypes,
    refs: new Map([
      [
        identity,
        {
          repositoryFullName: normalizeRepoFullName(
            incoming.repositoryFullName
          ),
          prNumber: incoming.prNumber,
          relationTypes,
          ...(method ? { method } : {}),
        },
      ],
    ]),
    branchLifecycleEvents: incoming.branchLifecycleEvents ?? [],
  });
}

function buildSessionPrLinkMetadata(
  existingMetadata: unknown,
  ref: PrRefByBranch,

  isMerge = false
) {
  const rawBase = parseJsonObject(existingMetadata) ?? {};
  const identitylessBase = withoutSessionPrIdentityFields(rawBase);

  const base =
    identitylessBase.branchLinked === true || isMerge
      ? identitylessBase
      : withoutSessionBranchProjectionFields(identitylessBase);
  const prRefs = persistedPrRefs(ref);
  const isMultiPr = prRefs.length > 1;

  const isProseOnly =
    prRefs.length > 0 && prRefs.every(isProseDerivedSessionPrRef);
  const linkKinds = collectSessionArtifactLinkKinds(base);
  linkKinds.delete(SessionArtifactLinkKind.SessionPr);
  linkKinds.delete(SessionArtifactLinkKind.SessionPrSet);
  linkKinds.delete(SessionArtifactLinkKind.SessionPrProse);

  if (base.branchLinked !== true && !isMerge) {
    linkKinds.delete(SessionArtifactLinkKind.SessionBranch);
  }
  linkKinds.add(prLinkKind(isProseOnly, isMultiPr));

  if (isMultiPr && !isProseOnly) {
    linkKinds.add(SessionArtifactLinkKind.SessionBranch);
  }
  const branchLifecycleEvents = mergeBranchLifecycleEvents(
    base.branchLinked === true
      ? readBranchLifecycleEventsFromMetadata(existingMetadata)
      : [],
    ref.branchLifecycleEvents
  );
  return {
    ...base,
    linkKind: topLevelLinkKind(isProseOnly, isMultiPr, linkKinds),
    linkKinds: [...linkKinds].sort(),
    relationTypes: [...ref.relationTypes].sort(),
    prRefs,
    source: SESSION_PR_LINK_SOURCE,
    confidence: 1.0,
    extractorVersion: 1,
    ...(prRefs.length === 1
      ? {
          repositoryFullName: prRefs[0]?.repositoryFullName,
          prNumber: prRefs[0]?.prNumber,
        }
      : {}),
    ...(branchLifecycleEvents.length > 0 ? { branchLifecycleEvents } : {}),
  };
}

async function downgradeRemovedPrEvidence(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  sessionArtifactId: string,
  preserveTargetIds: Set<string>
): Promise<void> {
  const candidates = await tx.artifactLink.findMany({
    where: {
      organizationId,
      sourceId: sessionArtifactId,
      linkType: LinkType.RelatesTo,
      ...sessionPrLinkKindWhere(SessionPrLinkAudience.Evidence),
      metadata: { path: ["branchLinked"], equals: true },
    },
    select: { id: true, targetId: true, metadata: true },
  });
  const links = candidates.filter(
    (link) => !preserveTargetIds.has(link.targetId)
  );
  if (links.length === 0) {
    return;
  }

  // their count was the link count — bounded only by what the client sends,
  // not by any server guarantee. Matches what ISS-4445/4440 did for this lane's READS.

  const linkIds: string[] = [];
  const downgradedMetadata: string[] = [];
  for (const link of links) {
    linkIds.push(link.id);

    downgradedMetadata.push(JSON.stringify(branchOnlyMetadata(link.metadata)));
  }
  await tx.$executeRaw`
    UPDATE artifact_links AS l
    SET metadata = v.metadata::jsonb
    FROM unnest(${linkIds}::uuid[], ${downgradedMetadata}::text[])
      AS v(id, metadata)
    WHERE l.id = v.id
      AND l.organization_id = ${organizationId}::uuid
  `;
}

function branchOnlyMetadata(metadata: unknown): JsonObject {
  const preserved = withoutSessionPrIdentityFields(
    parseJsonObject(metadata) ?? {}
  );
  Reflect.deleteProperty(preserved, "relationTypes");
  const linkKinds = collectSessionArtifactLinkKinds(preserved);
  linkKinds.delete(SessionArtifactLinkKind.SessionPr);
  linkKinds.delete(SessionArtifactLinkKind.SessionPrSet);
  linkKinds.delete(SessionArtifactLinkKind.SessionPrProse);
  linkKinds.add(SessionArtifactLinkKind.SessionBranch);
  return {
    ...preserved,
    linkKind: SessionArtifactLinkKind.SessionBranch,
    linkKinds: [...linkKinds].sort(),
  };
}

type SessionPrLinkWrite = {
  branchArtifactId: string;
  data: Omit<
    ReturnType<typeof buildSessionBranchLinkWriteData>,
    "branchParticipation"
  > & { branchParticipation: string | null };
};

function buildSessionPrLinkWriteData(input: {
  existingState: ExistingSessionBranchLinkState | undefined;

  isMerge: boolean;
  ref: PrRefByBranch;
}): SessionPrLinkWrite["data"] {
  const metadata = buildSessionPrLinkMetadata(
    input.existingState?.metadata,
    input.ref,
    input.isMerge
  );
  if (input.ref.branchAssociation) {
    return buildSessionBranchLinkWriteData({
      aggregate: input.ref.branchAssociation,
      evidenceSource: SessionBranchLinkEvidenceSource.PullRequestHead,
      existing: input.existingState,
      initialMetadata: metadata,
    });
  }
  return buildSessionPrOnlyLinkWriteData(
    metadata,
    input.existingState,
    input.isMerge
  );
}

function buildSessionPrOnlyLinkWriteData(
  metadata: JsonObject,
  existingState: ExistingSessionBranchLinkState | undefined,
  isMerge = false
): SessionPrLinkWrite["data"] {
  const existingMetadata = parseJsonObject(existingState?.metadata) ?? {};

  if (existingMetadata.branchLinked === true || isMerge) {
    return {
      metadata,
      branchParticipation:
        typeof existingState?.branchParticipation === "string"
          ? existingState.branchParticipation
          : null,
      branchParticipationMethod:
        existingState?.branchParticipationMethod ?? null,
      branchParticipationObservedAt:
        existingState?.branchParticipationObservedAt ?? null,
    };
  }
  return {
    metadata,
    branchParticipation: null,
    branchParticipationMethod: null,
    branchParticipationObservedAt: null,
  };
}

async function loadExistingLinkStateByTargetId(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  sessionArtifactId: string,
  targetIds: string[]
): Promise<Map<string, ExistingSessionBranchLinkState>> {
  const byTargetId = new Map<string, ExistingSessionBranchLinkState>();
  if (targetIds.length === 0) {
    return byTargetId;
  }

  const existingLinks = await tx.$queryRaw<ExistingLinkStateRow[]>`
    SELECT target_id AS "targetId",
           metadata,
           branch_participation AS "branchParticipation",
           branch_participation_method AS "branchParticipationMethod",
           branch_participation_observed_at AS "branchParticipationObservedAt"
    FROM artifact_links
    WHERE organization_id = ${organizationId}::uuid
      AND source_id = ${sessionArtifactId}::uuid
      AND link_type = ${LinkType.RelatesTo}::"LinkType"
      AND target_id = ANY(${targetIds}::uuid[])
  `;
  for (const link of existingLinks) {
    byTargetId.set(link.targetId, link);
  }
  return byTargetId;
}

type ExistingLinkStateRow = ExistingSessionBranchLinkState & {
  targetId: string;
};

async function retractRemovedPrLinks(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  sessionArtifactId: string,
  preserveTargetIds: Set<string>
): Promise<void> {
  const candidates = await tx.artifactLink.findMany({
    where: {
      organizationId,
      sourceId: sessionArtifactId,
      linkType: LinkType.RelatesTo,
      ...sessionPrLinkKindWhere(SessionPrLinkAudience.Evidence),

      AND: [
        {
          OR: [
            { metadata: { path: ["branchLinked"], equals: Prisma.AnyNull } },
            { NOT: { metadata: { path: ["branchLinked"], equals: true } } },
          ],
        },
      ],
    },
    select: { id: true, targetId: true },
  });
  const retractIds = candidates
    .filter((link) => !preserveTargetIds.has(link.targetId))
    .map((link) => link.id);
  if (retractIds.length === 0) {
    return;
  }
  await tx.$executeRaw`
    DELETE FROM artifact_links
    WHERE organization_id = ${organizationId}::uuid
      AND id = ANY(${retractIds}::uuid[])
  `;
}
