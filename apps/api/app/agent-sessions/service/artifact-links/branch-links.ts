import { ArtifactType, BranchPushSource } from "@repo/api/src/types/artifact";
import {
  BranchLifecycleBoundaryKind,
  normalizeRepoFullName,
} from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import type {
  SyncedArtifactRef,
  SyncedBranchLifecycleEvent,
} from "@repo/api/src/types/session-artifact-link";
import { VcsProviderKind } from "@repo/api/src/types/vcs-provider-kind";
import { v7 as uuidv7 } from "uuid";
import type { CollectBranchOwnerAssignments } from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { seedBranchOwners } from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { stampBranchFirstPush } from "@/app/branches/branch-push-state";
import {
  CloudBranchNonMaterializationKind,
  type CloudBranchNonMaterializationKind as CloudBranchNonMaterializationKindType,
} from "@/app/branches/branch-write-eligibility";
import { isCloudBranchEligible } from "@/app/branches/cloud-branch-eligibility";
import { SessionIngestWorkBudget } from "../ingest-work-budget";
import type { AgentSessionUpsertTx } from "../records";
import {
  enqueueBranchMaterializationRetriesTx,
  isRetryableBranchMaterializationCause,
} from "./branch-materialization-retry";
import { deleteBranchMaterializationRetriesForAggregatesTx } from "./branch-materialization-retry-delete";
import {
  type BranchPrioritySeed,
  branchRefPrioritiesByIdentity,
  seedBranchPrioritiesIfUnset,
  withBranchPriorityClaim,
} from "./branch-priority-seed";
import {
  type BranchRefAggregate,
  branchRefAggregateKey,
  foldBranchRef,
  hasPullRequestHeadPushEvidence,
  isPullRequestHeadAggregateMissingPrIdentity,
  partitionBranchMaterializationBudget,
} from "./branch-ref-aggregate";
import { readExistingBranchRows } from "./existing-branch-rows";
import { collectBranchRefs } from "./ref-collection";
import type {
  SessionBranchRepositoryAuthority,
  SessionBranchRepositoryAuthorityMap,
} from "./repository-authority";
import { persistSessionBranchLinkBatch } from "./session-branch-link-batch";
import {
  SessionBranchLinkEvidenceSource,
  upsertSessionBranchLink,
} from "./session-branch-link-writer";
import { storeUnresolvedRefs } from "./unresolved-refs";

export async function ensureBranchArtifactRow(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    projectId: string | null;
    repositoryAuthority: SessionBranchRepositoryAuthority | undefined;
    repositoryFullName: string;
    branchName: string;
    createWhenAbsent: boolean;
  }
): Promise<BranchMaterializationResult> {
  const rejection = branchMaterializationRejection(input);
  if (rejection) {
    return rejection;
  }
  const authority = input.repositoryAuthority;

  const identity = {
    organizationId: input.organizationId,
    repositoryFullName: input.repositoryFullName,
    branchName: input.branchName,
  };
  const existing = await tx.branchDetail.findFirst({
    where: identity,
    select: { artifactId: true },
  });
  if (existing) {
    return {
      status: BranchMaterializationStatus.Materialized,
      artifactId: existing.artifactId,
    };
  }

  if (!input.createWhenAbsent) {
    return {
      status: BranchMaterializationStatus.NotMaterialized,
      cause: CloudBranchNonMaterializationKind.NotPushed,
    };
  }

  const created = await tx.artifact.create({
    data: {
      type: ArtifactType.Branch,
      organization: { connect: { id: input.organizationId } },

      ...(input.projectId
        ? { project: { connect: { id: input.projectId } } }
        : {}),
      name: input.branchName,
      status: GitHubPRState.Open,
      externalUrl: `https://github.com/${input.repositoryFullName}/tree/${encodeURIComponent(input.branchName)}`,
      branch: {
        create: {
          organizationId: input.organizationId,
          repositoryId: authority?.repositoryId ?? null,
          repositoryFullName: input.repositoryFullName,
          branchName: input.branchName,
        },
      },
    },
    select: { id: true },
  });
  return {
    status: BranchMaterializationStatus.Materialized,
    artifactId: created.id,
  };
}

export async function materializeSessionBranchAggregate(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    sessionArtifactId: string;
    aggregate: BranchRefAggregate;
    collectAssigned?: CollectBranchOwnerAssignments;
    repositoryAuthority: SessionBranchRepositoryAuthority | undefined;
  }
): Promise<BranchMaterializationResult> {
  if (isPullRequestHeadAggregateMissingPrIdentity(input.aggregate)) {
    return {
      status: BranchMaterializationStatus.NotMaterialized,
      cause: CloudBranchNonMaterializationKind.IdentityMismatch,
    };
  }
  const materialization = await ensureBranchArtifactRow(tx, {
    organizationId: input.organizationId,

    projectId: null,
    repositoryAuthority: input.repositoryAuthority,
    repositoryFullName: input.aggregate.repositoryFullName,
    branchName: input.aggregate.branchName,

    createWhenAbsent: hasBranchPushEvidence({
      pushObserved: input.aggregate.pushObserved === true,
      branchLifecycleEvents: input.aggregate.branchLifecycleEvents,
      pullRequestObserved: hasPullRequestHeadPushEvidence(input.aggregate),
    }),
  });
  if (materialization.status === BranchMaterializationStatus.NotMaterialized) {
    return materialization;
  }
  if (materialization.artifactId !== input.sessionArtifactId) {
    await persistMaterializedSessionBranchAggregate(tx, {
      organizationId: input.organizationId,
      sessionArtifactId: input.sessionArtifactId,
      branchArtifactId: materialization.artifactId,
      aggregate: input.aggregate,
      collectAssigned: input.collectAssigned,
    });
    if (input.aggregate.priority) {
      await seedBranchPrioritiesIfUnset(tx, input.organizationId, [
        {
          artifactId: materialization.artifactId,
          priority: input.aggregate.priority,
        },
      ]);
    }
  }
  return materialization;
}

async function persistMaterializedSessionBranchAggregate(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    sessionArtifactId: string;
    branchArtifactId: string;
    aggregate: BranchRefAggregate;
    collectAssigned?: CollectBranchOwnerAssignments;
  }
): Promise<void> {
  if (input.aggregate.pushedAt) {
    await stampBranchFirstPush(
      tx,
      input.branchArtifactId,
      new Date(input.aggregate.pushedAt),
      BranchPushSource.Session
    );
  } else if (
    hasPullRequestHeadPushEvidence(input.aggregate) &&
    input.aggregate.observedAt
  ) {
    await stampBranchFirstPush(
      tx,
      input.branchArtifactId,
      new Date(input.aggregate.observedAt),
      BranchPushSource.Session
    );
  } else if (input.aggregate.pushObserved) {
    await stampBranchFirstPush(
      tx,
      input.branchArtifactId,
      new Date(),
      BranchPushSource.Session
    );
  }
  await upsertSessionBranchLink(tx, {
    organizationId: input.organizationId,
    sessionArtifactId: input.sessionArtifactId,
    branchArtifactId: input.branchArtifactId,
    aggregate: input.aggregate,
    evidenceSource:
      input.aggregate.branchRefObserved === false
        ? SessionBranchLinkEvidenceSource.PullRequestHead
        : SessionBranchLinkEvidenceSource.IndependentBranch,
  });
  await seedBranchOwners(
    tx,
    input.organizationId,
    [input.branchArtifactId],
    input.collectAssigned
  );
}

export async function persistSessionBranchArtifactLinks(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  sessionArtifactId: string,
  artifactRefs: SyncedArtifactRef[] | undefined,
  repositoryAuthorityByFullName: SessionBranchRepositoryAuthorityMap,
  collectAssigned?: CollectBranchOwnerAssignments
): Promise<void> {
  if (artifactRefs === undefined) {
    return;
  }
  const branchRefs = collectBranchRefs(artifactRefs);
  if (branchRefs.length === 0) {
    return;
  }

  const byIdentity = new Map<string, BranchRefAggregate>();
  for (const ref of branchRefs) {
    const normalizedRef = {
      ...ref,
      repositoryFullName: normalizeRepoFullName(ref.repositoryFullName),
    };
    foldBranchRef(
      byIdentity,
      branchRefAggregateKey(normalizedRef),
      normalizedRef
    );
  }

  const { inline, deferred } = partitionBranchMaterializationBudget(
    byIdentity,
    SessionIngestWorkBudget.BranchMaterializationsPerSession
  );

  const byArtifact = new Map<string, BranchRefAggregate>();
  const prioritiesByIdentity = branchRefPrioritiesByIdentity(branchRefs);
  const prioritySeeds: BranchPrioritySeed[] = [];
  const unresolved: UnresolvedBranchRef[] = [];
  const retryableByBranch = new Map<string, BranchRefAggregate>(deferred);
  const { materializations, assignedBranchIds } =
    await ensureBranchArtifactRows(tx, {
      organizationId,
      aggregates: inline.map(([, aggregate]) => aggregate),
      authorities: repositoryAuthorityByFullName,
    });
  for (const [identityKey, aggregate] of inline) {
    const normalizedFullName = aggregate.repositoryFullName;

    const materialization = materializations.get(identityKey);
    if (!materialization) {
      throw new Error("branch identity absent from batch materialization");
    }
    if (
      materialization.status === BranchMaterializationStatus.NotMaterialized
    ) {
      // desktop syncs every ref it holds, so that ref re-arrives), and the

      if (isRetryableBranchMaterializationCause(materialization.cause)) {
        retryableByBranch.set(identityKey, aggregate);
      } else {
        unresolved.push({
          repositoryFullName: normalizedFullName,
          branchName: aggregate.branchName,
          cause: materialization.cause,
        });
      }
      continue;
    }
    const branchArtifactId = materialization.artifactId;
    if (branchArtifactId === sessionArtifactId) {
      continue;
    }
    byArtifact.set(branchArtifactId, aggregate);
    const priority = prioritiesByIdentity.get(identityKey);
    if (priority) {
      prioritySeeds.push({ artifactId: branchArtifactId, priority });
    }
  }
  await seedBranchPrioritiesIfUnset(tx, organizationId, prioritySeeds);

  if (retryableByBranch.size > 0) {
    await enqueueBranchMaterializationRetriesTx(tx, {
      organizationId,
      sourceArtifactId: sessionArtifactId,
      aggregates: [...retryableByBranch].map(([identityKey, aggregate]) =>
        withBranchPriorityClaim(
          aggregate,
          prioritiesByIdentity.get(identityKey)
        )
      ),
    });
  }

  await persistSessionBranchLinkBatch(tx, {
    organizationId,
    sessionArtifactId,
    byArtifact,
  });

  await seedBranchOwners(
    tx,
    organizationId,
    [...byArtifact.keys()].filter((id) => !assignedBranchIds.has(id)),
    collectAssigned
  );
  await deleteBranchMaterializationRetriesForAggregatesTx(tx, {
    organizationId,
    sourceArtifactId: sessionArtifactId,
    aggregates: [...byArtifact.values()],
  });
  if (unresolved.length > 0) {
    await storeUnresolvedRefs<UnresolvedBranchRef>(
      tx,
      sessionArtifactId,
      "_unresolvedBranchRefs",
      isUnresolvedBranchRef,
      (ref) => `${ref.repositoryFullName}#${ref.branchName}#${ref.cause}`,
      unresolved
    );
  }
}

export const BranchMaterializationStatus = {
  Materialized: "materialized",
  NotMaterialized: "not_materialized",
} as const;

export type BranchMaterializationResult =
  | {
      status: typeof BranchMaterializationStatus.Materialized;
      artifactId: string;
    }
  | {
      status: typeof BranchMaterializationStatus.NotMaterialized;
      cause: CloudBranchNonMaterializationKindType;
    };

type UnresolvedBranchRef = {
  repositoryFullName: string;
  branchName: string;
  cause?: CloudBranchNonMaterializationKindType;
};

function isUnresolvedBranchRef(value: unknown): value is UnresolvedBranchRef {
  if (!(value && typeof value === "object")) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.repositoryFullName === "string" &&
    typeof candidate.branchName === "string" &&
    (candidate.cause === undefined ||
      Object.values(CloudBranchNonMaterializationKind).includes(
        candidate.cause as CloudBranchNonMaterializationKindType
      ))
  );
}

function resolveCanonicalRejectionCause(
  branchName: string,
  authority: SessionBranchRepositoryAuthority
): CloudBranchNonMaterializationKindType {
  if (authority.identityConflict) {
    return CloudBranchNonMaterializationKind.ConflictingAuthority;
  }
  const defaultBranches = authority.authorities.flatMap((candidate) =>
    "defaultBranch" in candidate.evidence
      ? [candidate.evidence.defaultBranch]
      : []
  );
  if (defaultBranches.includes(branchName)) {
    return CloudBranchNonMaterializationKind.DefaultBranch;
  }
  return CloudBranchNonMaterializationKind.AuthorityUnavailable;
}

const BRANCH_LIFECYCLE_IMPLIES_REMOTE: Record<
  BranchLifecycleBoundaryKind,
  boolean
> = {
  [BranchLifecycleBoundaryKind.PrRaised]: true,
  [BranchLifecycleBoundaryKind.ReviewFeedback]: true,
  [BranchLifecycleBoundaryKind.SessionStart]: false,
  [BranchLifecycleBoundaryKind.BranchWrite]: false,
  [BranchLifecycleBoundaryKind.ReadOnlyReference]: false,
  [BranchLifecycleBoundaryKind.UnknownEvidence]: false,
  [BranchLifecycleBoundaryKind.SessionEnd]: false,
};

export function hasBranchPushEvidence(input: {
  pushObserved: boolean;
  branchLifecycleEvents: readonly SyncedBranchLifecycleEvent[];

  pullRequestObserved: boolean;
}): boolean {
  if (input.pushObserved || input.pullRequestObserved) {
    return true;
  }
  return input.branchLifecycleEvents.some(
    (event) => BRANCH_LIFECYCLE_IMPLIES_REMOTE[event.kind] === true
  );
}

function branchMaterializationRejection(input: {
  repositoryAuthority: SessionBranchRepositoryAuthority | undefined;
  repositoryFullName: string;
  branchName: string;
}): BranchMaterializationResult | undefined {
  const authority = input.repositoryAuthority;
  if (!authority) {
    return {
      status: BranchMaterializationStatus.NotMaterialized,
      cause: CloudBranchNonMaterializationKind.AuthorityUnavailable,
    };
  }
  if (
    !isCloudBranchEligible({
      branchName: input.branchName,
      repository: {
        provider: VcsProviderKind.GitHub,
        fullName: input.repositoryFullName,
        ...(authority.providerRepositoryId
          ? { providerRepositoryId: authority.providerRepositoryId }
          : {}),
      },
      authorities: authority.authorities,
    })
  ) {
    return {
      status: BranchMaterializationStatus.NotMaterialized,
      cause: resolveCanonicalRejectionCause(input.branchName, authority),
    };
  }
  return undefined;
}

async function ensureBranchArtifactRows(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    aggregates: BranchRefAggregate[];
    authorities: SessionBranchRepositoryAuthorityMap;
  }
): Promise<{
  materializations: Map<string, BranchMaterializationResult>;

  assignedBranchIds: Set<string>;
}> {
  const results = new Map<string, BranchMaterializationResult>();
  const assignedBranchIds = new Set<string>();
  const eligible = input.aggregates.filter((aggregate) => {
    const rejection = branchMaterializationRejection({
      ...aggregate,
      repositoryAuthority: input.authorities.get(aggregate.repositoryFullName),
    });
    if (rejection) {
      results.set(branchRefAggregateKey(aggregate), rejection);
    }
    return rejection === undefined;
  });
  if (eligible.length === 0) {
    return { materializations: results, assignedBranchIds };
  }

  const existing = await readExistingBranchRows(
    tx,
    input.organizationId,
    eligible
  );
  for (const row of existing) {
    if (row.assigned) {
      assignedBranchIds.add(row.artifactId);
    }
    results.set(branchRefAggregateKey(row), {
      status: BranchMaterializationStatus.Materialized,
      artifactId: row.artifactId,
    });
  }
  const missing = eligible
    .filter((aggregate) => {
      const key = branchRefAggregateKey(aggregate);
      if (results.has(key)) {
        return false;
      }
      if (
        !hasBranchPushEvidence({
          pushObserved: aggregate.pushObserved === true,
          branchLifecycleEvents: aggregate.branchLifecycleEvents,
          pullRequestObserved: aggregate.pullRequestObserved === true,
        })
      ) {
        results.set(key, {
          status: BranchMaterializationStatus.NotMaterialized,
          cause: CloudBranchNonMaterializationKind.NotPushed,
        });
        return false;
      }
      return true;
    })
    .map((aggregate) => ({ aggregate, artifactId: uuidv7() }));
  if (missing.length > 0) {
    await tx.artifact.createMany({
      data: missing.map(({ aggregate, artifactId }) => ({
        id: artifactId,
        type: ArtifactType.Branch,
        organizationId: input.organizationId,
        name: aggregate.branchName,
        status: GitHubPRState.Open,
        externalUrl: `https://github.com/${aggregate.repositoryFullName}/tree/${encodeURIComponent(aggregate.branchName)}`,
      })),
    });

    await tx.branchDetail.createMany({
      data: missing.map(({ aggregate, artifactId }) => ({
        artifactId,
        organizationId: input.organizationId,
        repositoryId:
          input.authorities.get(aggregate.repositoryFullName)?.repositoryId ??
          null,
        repositoryFullName: aggregate.repositoryFullName,
        branchName: aggregate.branchName,
      })),
    });
    for (const { aggregate, artifactId } of missing) {
      results.set(branchRefAggregateKey(aggregate), {
        status: BranchMaterializationStatus.Materialized,
        artifactId,
      });
    }
  }
  return { materializations: results, assignedBranchIds };
}
