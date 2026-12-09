import { BranchPushSource } from "@repo/api/src/types/artifact";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import type {
  SyncedArtifactRef,
  SyncedPullRequestArtifactRef,
  SyncedSessionPrRef,
} from "@repo/api/src/types/session-artifact-link";
import { isValidPullRequestNumber } from "@repo/api/src/types/session-artifact-link";
import type { Prisma } from "@repo/database";
import { stampBranchFirstPush } from "@/app/branches/branch-push-state";
import { promoteBranchCurrentPullRequest } from "@/app/branches/pull-request-current-promotion";
import { isProviderAuthoritativePullRequest } from "@/app/branches/pull-request-provider-authority";
import { chunksOf } from "@/lib/chunks-of";
import {
  type DesktopPullRequestDetailData,
  desktopFreshnessStamps,
} from "@/lib/desktop-pull-request-facts";
import {
  desktopSyncFetchProvenance,
  gitHubFetchProvenanceData,
} from "@/lib/github-fetch-provenance";
import type { AgentSessionUpsertTx } from "../records";
import { bindParameterChunkSize } from "../write-chunking";
import {
  type BranchMaterializationResult,
  BranchMaterializationStatus,
  ensureBranchArtifactRow,
} from "./branch-links";
import {
  enqueueBranchMaterializationRetriesTx,
  isRetryableBranchMaterializationCause,
} from "./branch-materialization-retry";
import {
  type BranchRefAggregate,
  branchRefAggregateKey,
  mergeBranchRefAggregates,
} from "./branch-ref-aggregate";
import type { UnresolvedPrRef } from "./pr-links";
import {
  applyDesktopPullRequestBaseBranch,
  fillMissingPullRequestBaseRef,
} from "./pull-request-base-branch";
import {
  branchAggregateFromPrRef,
  pullRequestRefCarriesHeadBranchName,
} from "./pull-request-branch-association";
import { pullRequestRefDetailData } from "./pull-request-detail-data";
import {
  type ExistingDesktopPrRow,
  findDesktopPrRow,
} from "./pull-request-detail-reads";
import {
  PullRequestLaneDeferral,
  type SessionPullRequestLaneDeferralMap,
} from "./pull-request-lane-deferral";
import { collectProviderVerifiablePullRequestRefs } from "./ref-collection";
import {
  resolveRepoIdsByFullName,
  type SessionBranchRepositoryAuthority,
  type SessionBranchRepositoryAuthorityMap,
} from "./repository-authority";
import { acquireSessionPullRequestProviderLocks } from "./session-pull-request-provider-locks";
import { storeUnresolvedRefs } from "./unresolved-refs";

function aggregatePullRequestArtifactRefs(
  refs: SyncedPullRequestArtifactRef[]
): SyncedPullRequestArtifactRef[] {
  const byKey = new Map<string, SyncedPullRequestArtifactRef>();
  for (const ref of refs) {
    const key = sessionPullRequestDetailKey(
      ref.repositoryFullName,
      ref.prNumber
    );
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, ref);
      continue;
    }
    const existingAt = existing.observedAt
      ? Date.parse(existing.observedAt)
      : 0;
    const incomingAt = ref.observedAt ? Date.parse(ref.observedAt) : 0;
    const winner = incomingAt >= existingAt ? ref : existing;
    const branchName =
      winner.branchName ?? existing.branchName ?? ref.branchName;
    byKey.set(key, branchName ? { ...winner, branchName } : winner);
  }
  return [...byKey.values()];
}

async function advanceBranchLifecycleFromPullRequest(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  branchArtifactId: string,
  ref: SyncedPullRequestArtifactRef,
  pullRequestDetailId: string,
  baseRef: string | undefined
): Promise<void> {
  if (ref.observedAt) {
    await stampBranchFirstPush(
      tx,
      branchArtifactId,
      new Date(ref.observedAt),
      BranchPushSource.Session
    );
  }
  if (ref.state) {
    await tx.artifact.updateMany({
      where: {
        id: branchArtifactId,
        organizationId,
        status: { not: GitHubPRState.Merged },
      },
      data: { status: ref.state },
    });
  }
  if (baseRef) {
    await applyDesktopPullRequestBaseBranch(tx, {
      organizationId,
      branchArtifactId,
      pullRequestDetailId,
      baseRef,
    });
  }
}

function buildWebhookPrGapFill(
  existing: ExistingDesktopPrRow,
  facts: DesktopPullRequestDetailData,
  repositoryFullName: string
): Prisma.PullRequestDetailUncheckedUpdateInput {
  const gap: Prisma.PullRequestDetailUncheckedUpdateInput = {};
  if (existing.title == null && facts.title !== undefined) {
    gap.title = facts.title;
  }
  if (existing.htmlUrl == null && facts.htmlUrl !== undefined) {
    gap.htmlUrl = facts.htmlUrl;
  }
  if (existing.additions == null && facts.additions !== undefined) {
    gap.additions = facts.additions;
  }
  if (existing.deletions == null && facts.deletions !== undefined) {
    gap.deletions = facts.deletions;
  }
  if (existing.changedFiles == null && facts.changedFiles !== undefined) {
    gap.changedFiles = facts.changedFiles;
  }
  if (existing.baseRefName == null && facts.baseRefName !== undefined) {
    gap.baseRefName = facts.baseRefName;
  }
  if (existing.repositoryFullName == null) {
    gap.repositoryFullName = repositoryFullName;
  }
  return gap;
}

async function writeDesktopPullRequestDetailRow(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    branchArtifactId: string;
    repositoryId: string | null;
    repositoryFullName: string;
    ref: SyncedPullRequestArtifactRef;
    existing: ExistingDesktopPrRow | null;
    facts: DesktopPullRequestDetailData;
    provenance: ReturnType<typeof gitHubFetchProvenanceData>;
  }
): Promise<
  SessionPullRequestDetailRef & {
    desktopOwnsRow: boolean;
    baseGapFilled: boolean;
  }
> {
  const {
    organizationId,
    branchArtifactId,
    repositoryId,
    repositoryFullName,
    ref,
    facts,
    provenance,
  } = input;

  const observedAt = ref.observedAt ? new Date(ref.observedAt) : new Date();

  const existing = input.existing;

  if (existing && existing.branchArtifactId !== branchArtifactId) {
    return {
      prDetailId: existing.id,
      branchArtifactId: existing.branchArtifactId,
      desktopOwnsRow: false,
      baseGapFilled: false,
    };
  }

  if (existing && isProviderAuthoritativePullRequest(existing)) {
    const gap = await persistWebhookPrGapFill(
      tx,
      organizationId,
      existing,
      facts,
      repositoryFullName
    );
    return {
      prDetailId: existing.id,
      branchArtifactId: existing.branchArtifactId,
      desktopOwnsRow: false,
      baseGapFilled: gap.baseRefName !== undefined,
    };
  }

  if (existing) {
    if (
      existing.fetchObservedAt &&
      observedAt.getTime() < existing.fetchObservedAt.getTime()
    ) {
      const baseGapFilled =
        facts.baseRefName === undefined
          ? false
          : await fillMissingPullRequestBaseRef(tx, {
              organizationId,
              pullRequestDetailId: existing.id,
              baseRef: facts.baseRefName,
            });
      return {
        prDetailId: existing.id,
        branchArtifactId: existing.branchArtifactId,
        desktopOwnsRow: false,
        baseGapFilled,
      };
    }
    const updated = await tx.pullRequestDetail.updateMany({
      where: { id: existing.id, organizationId },
      data: {
        ...facts,
        repositoryFullName: existing.repositoryFullName ?? repositoryFullName,
        ...(repositoryId && existing.repositoryId == null
          ? { repositoryId }
          : {}),
        ...provenance,
        desktopOriginated: true,
        ...desktopFreshnessStamps(facts, observedAt),
      },
    });
    if (updated.count !== 1) {
      throw new Error("desktop PR owner changed");
    }
    return {
      prDetailId: existing.id,
      branchArtifactId: existing.branchArtifactId,
      desktopOwnsRow: true,
      baseGapFilled: false,
    };
  }

  const created = await insertDesktopPrDetailConflictSafe(tx, {
    branchArtifactId,
    organizationId,
    repositoryId,
    repositoryFullName,
    number: ref.prNumber,
    facts,
    provenance,
    observedAt,
  });
  return {
    prDetailId: created.id,
    branchArtifactId: created.branchArtifactId,
    desktopOwnsRow: created.branchArtifactId === branchArtifactId,
    baseGapFilled: false,
  };
}

async function persistWebhookPrGapFill(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  existing: ExistingDesktopPrRow,
  facts: DesktopPullRequestDetailData,
  repositoryFullName: string
): Promise<Prisma.PullRequestDetailUncheckedUpdateInput> {
  const gap = buildWebhookPrGapFill(existing, facts, repositoryFullName);
  if (Object.keys(gap).length === 0) {
    return gap;
  }
  const gapFilled = await tx.pullRequestDetail.updateMany({
    where: { id: existing.id, organizationId },
    data: gap,
  });
  if (gapFilled.count !== 1) {
    throw new Error("desktop PR gap-fill owner changed");
  }
  return gap;
}

async function insertDesktopPrDetailConflictSafe(
  tx: AgentSessionUpsertTx,
  input: {
    branchArtifactId: string;
    organizationId: string;
    repositoryId: string | null;
    repositoryFullName: string;
    number: number;
    facts: DesktopPullRequestDetailData;
    provenance: ReturnType<typeof gitHubFetchProvenanceData>;
    observedAt: Date;
  }
): Promise<{ id: string; branchArtifactId: string }> {
  const {
    branchArtifactId,
    organizationId,
    repositoryId,
    repositoryFullName,
    number,
    facts,
    provenance,
    observedAt,
  } = input;
  const inserted = await tx.pullRequestDetail.createManyAndReturn({
    data: [
      {
        branchArtifactId,
        organizationId,
        repositoryId,
        repositoryFullName,
        githubId: null,
        number,
        ...facts,
        ...provenance,
        desktopOriginated: true,
        ...desktopFreshnessStamps(facts, observedAt),
      },
    ],
    skipDuplicates: true,
    select: { id: true, branchArtifactId: true },
  });
  if (inserted[0]) {
    return inserted[0];
  }
  const created = await tx.pullRequestDetail.findFirst({
    where: repositoryId
      ? { organizationId, repositoryId, number }
      : { organizationId, repositoryFullName, number, repositoryId: null },
    select: { id: true, branchArtifactId: true },
  });
  if (!created) {
    throw new Error(
      `pullRequestDetail insert vanished for org=${organizationId} repo=${repositoryFullName} number=${number}`
    );
  }
  return created;
}

async function upsertDesktopPullRequestDetail(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    branchArtifactId: string;
    repositoryId: string | null;
    repositoryFullName: string;
    ref: SyncedPullRequestArtifactRef;
    shouldUpdateBranchAssociation: boolean;
    existing: ExistingDesktopPrRow | null;
  }
): Promise<SessionPullRequestDetailRef> {
  const provenance = gitHubFetchProvenanceData(
    desktopSyncFetchProvenance(
      input.ref.observedAt ? new Date(input.ref.observedAt) : undefined
    )
  );
  const facts = pullRequestRefDetailData(input.ref);
  const { prDetailId, branchArtifactId, desktopOwnsRow, baseGapFilled } =
    await writeDesktopPullRequestDetailRow(tx, {
      ...input,
      facts,
      provenance,
    });
  const resolved = { prDetailId, branchArtifactId };
  if (!input.shouldUpdateBranchAssociation) {
    return resolved;
  }
  if (!desktopOwnsRow) {
    if (baseGapFilled && facts.baseRefName) {
      await applyDesktopPullRequestBaseBranch(tx, {
        organizationId: input.organizationId,
        branchArtifactId: input.branchArtifactId,
        pullRequestDetailId: prDetailId,
        baseRef: facts.baseRefName,
      });
    }
    return resolved;
  }
  const becameCurrent = await promoteBranchCurrentPullRequest(tx, {
    organizationId: input.organizationId,
    branchArtifactId: input.branchArtifactId,
    pullRequestDetailId: prDetailId,
  });
  if (becameCurrent) {
    await advanceBranchLifecycleFromPullRequest(
      tx,
      input.organizationId,
      input.branchArtifactId,
      input.ref,
      prDetailId,
      facts.baseRefName
    );
  }
  return resolved;
}

export async function persistSessionPullRequestDetails(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  sessionArtifactId: string,
  artifactRefs: SyncedArtifactRef[] | undefined,
  repositoryAuthorityByFullName: SessionBranchRepositoryAuthorityMap,
  options: {
    shouldUpdatePullRequestLinks: boolean;
    providerLocksHeld?: boolean;
  }
): Promise<SessionPullRequestLaneResult> {
  const resolved: SessionPullRequestDetailMap = new Map();
  const deferrals: SessionPullRequestLaneDeferralMap = new Map();
  if (artifactRefs === undefined) {
    return { details: resolved, deferrals };
  }
  const prRefs = collectProviderVerifiablePullRequestRefs(artifactRefs).filter(
    (ref) => isValidPullRequestNumber(ref.prNumber)
  );
  if (prRefs.length === 0) {
    return { details: resolved, deferrals };
  }
  if (!options.providerLocksHeld) {
    await acquireSessionPullRequestProviderLocks(tx, {
      organizationId,
      artifactRefs,
    });
  }
  const refs = aggregatePullRequestArtifactRefs(prRefs);
  const existingRows = await loadDesktopPrRows(
    tx,
    organizationId,
    refs,
    repositoryAuthorityByFullName
  );

  const unresolved: UnresolvedPrRef[] = [];
  const retryableByBranch = new Map<string, BranchRefAggregate>();
  for (const ref of refs) {
    const outcome = await persistOneSessionPullRequestDetailRef(tx, {
      organizationId,
      ref,
      existingRows,
      repositoryAuthorityByFullName,
      shouldUpdatePullRequestLinks: options.shouldUpdatePullRequestLinks,
    });
    if (outcome.deferral) {
      deferrals.set(outcome.identityKey, outcome.deferral);
    }
    if (options.shouldUpdatePullRequestLinks && outcome.unresolved) {
      unresolved.push(outcome.unresolved);
    }
    if (options.shouldUpdatePullRequestLinks && outcome.retryableAggregate) {
      foldRetryableAggregate(retryableByBranch, outcome.retryableAggregate);
    }
    if (outcome.resolved) {
      resolved.set(outcome.identityKey, outcome.resolved);
    }
  }

  if (retryableByBranch.size > 0) {
    await enqueueBranchMaterializationRetriesTx(tx, {
      organizationId,
      sourceArtifactId: sessionArtifactId,
      aggregates: [...retryableByBranch.values()],
    });
  }

  if (unresolved.length > 0) {
    await storeUnresolvedRefs<UnresolvedPrRef>(
      tx,
      sessionArtifactId,
      "_unresolvedPrDetailRefs",
      (value): value is UnresolvedPrRef =>
        value != null &&
        typeof value === "object" &&
        typeof (value as Record<string, unknown>).repositoryFullName ===
          "string" &&
        typeof (value as Record<string, unknown>).prNumber === "number" &&
        ((value as Record<string, unknown>).cause === undefined ||
          typeof (value as Record<string, unknown>).cause === "string"),
      (r) => `${r.repositoryFullName}#${r.prNumber}`,
      unresolved
    );
  }
  return { details: resolved, deferrals };
}

async function persistOneSessionPullRequestDetailRef(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    ref: SyncedPullRequestArtifactRef;
    existingRows: Awaited<ReturnType<typeof loadDesktopPrRows>>;
    repositoryAuthorityByFullName: SessionBranchRepositoryAuthorityMap;
    shouldUpdatePullRequestLinks: boolean;
  }
): Promise<PullRequestDetailRefSyncOutcome> {
  if (!pullRequestRefCarriesHeadBranchName(input.ref)) {
    return {
      identityKey: sessionPullRequestDetailKey(
        input.ref.repositoryFullName,
        input.ref.prNumber
      ),
      deferral: PullRequestLaneDeferral.AwaitingDesktopDelivery,
      ...(input.shouldUpdatePullRequestLinks
        ? {
            unresolved: {
              repositoryFullName: input.ref.repositoryFullName,
              prNumber: input.ref.prNumber,
            },
          }
        : {}),
    };
  }
  const normalizedFullName = normalizeRepoFullName(
    input.ref.repositoryFullName
  );
  const refWithBranchName = {
    ...input.ref,
    repositoryFullName: normalizedFullName,
    branchName: input.ref.branchName,
  };
  const branchAssociation = branchAggregateFromPrRef(
    refWithBranchName,
    normalizedFullName
  );
  const repositoryAuthority =
    input.repositoryAuthorityByFullName.get(normalizedFullName);
  const existingPrRow = findDesktopPrRow(input.existingRows.rows, {
    repositoryId: repositoryAuthority?.repositoryId ?? null,
    repositoryFullName: normalizedFullName,
    number: input.ref.prNumber,
  });
  const existingHead = existingPrRow
    ? input.existingRows.heads.get(existingPrRow.branchArtifactId)
    : undefined;
  const existingPrRowMatchesIncomingHead =
    existingHead !== undefined &&
    normalizeRepoFullName(existingHead.repositoryFullName) ===
      normalizedFullName &&
    existingHead.branchName === input.ref.branchName;
  const identityKey = sessionPullRequestDetailKey(
    normalizedFullName,
    input.ref.prNumber
  );
  if (existingPrRow && !existingPrRowMatchesIncomingHead) {
    return {
      identityKey,
      resolved: {
        prDetailId: existingPrRow.id,
        branchArtifactId: existingPrRow.branchArtifactId,
      },
    };
  }
  const materialization = await resolvePrHeadBranchMaterialization(tx, {
    organizationId: input.organizationId,
    existingPrRow,
    repositoryAuthority,
    repositoryFullName: normalizedFullName,
    branchName: input.ref.branchName,
  });
  if (materialization.status === BranchMaterializationStatus.NotMaterialized) {
    return {
      identityKey,
      deferral: PullRequestLaneDeferral.AwaitingRepositoryRead,
      ...(input.shouldUpdatePullRequestLinks
        ? {
            unresolved: {
              repositoryFullName: input.ref.repositoryFullName,
              prNumber: input.ref.prNumber,
              cause: materialization.cause,
            },
            ...(isRetryableBranchMaterializationCause(materialization.cause)
              ? { retryableAggregate: branchAssociation }
              : {}),
          }
        : {}),
    };
  }
  const prDetail = await upsertDesktopPullRequestDetail(tx, {
    organizationId: input.organizationId,
    branchArtifactId: materialization.artifactId,
    repositoryId: repositoryAuthority?.repositoryId ?? null,
    repositoryFullName: normalizedFullName,
    ref: input.ref,
    existing: existingPrRow,
    shouldUpdateBranchAssociation: input.shouldUpdatePullRequestLinks,
  });
  return {
    identityKey,
    resolved:
      input.shouldUpdatePullRequestLinks &&
      prDetail.branchArtifactId === materialization.artifactId
        ? { ...prDetail, branchAssociation }
        : prDetail,
  };
}

function resolvePrHeadBranchMaterialization(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    existingPrRow: ExistingDesktopPrRow | null;
    repositoryAuthority: SessionBranchRepositoryAuthority | undefined;
    repositoryFullName: string;
    branchName: string;
  }
): Promise<BranchMaterializationResult> {
  if (input.existingPrRow) {
    return Promise.resolve({
      status: BranchMaterializationStatus.Materialized,
      artifactId: input.existingPrRow.branchArtifactId,
    });
  }
  return ensureBranchArtifactRow(tx, {
    organizationId: input.organizationId,
    projectId: null,
    repositoryAuthority: input.repositoryAuthority,
    repositoryFullName: input.repositoryFullName,
    branchName: input.branchName,
    createWhenAbsent: true,
  });
}

export type SessionPullRequestDetailRef = {
  prDetailId: string;
  branchArtifactId: string;
  branchAssociation?: BranchRefAggregate;
};

export type SessionPullRequestDetailMap = Map<
  string,
  SessionPullRequestDetailRef
>;

type PullRequestDetailRefSyncOutcome = {
  identityKey: string;
  retryableAggregate?: BranchRefAggregate;
  unresolved?: UnresolvedPrRef;
} & (
  | { resolved: SessionPullRequestDetailRef; deferral?: never }
  | {
      deferral: PullRequestLaneDeferral;
      resolved?: never;
    }
);

export function sessionPullRequestDetailKey(
  repositoryFullName: string,
  prNumber: number
): string {
  return `${normalizeRepoFullName(repositoryFullName)}#${prNumber}`;
}

export async function resolveSessionPrDetailMap(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  refs: readonly SyncedSessionPrRef[] | undefined,
  materialized: SessionPullRequestDetailMap
): Promise<SessionPullRequestDetailMap> {
  const resolved = new Map(materialized);
  if (!refs || refs.length === 0) {
    return resolved;
  }
  const missingByIdentity = new Map<string, SyncedSessionPrRef>();
  for (const ref of refs) {
    const identity = sessionPullRequestDetailKey(
      ref.repositoryFullName,
      ref.prNumber
    );
    if (!resolved.has(identity)) {
      missingByIdentity.set(identity, ref);
    }
  }
  const missing = [...missingByIdentity.values()].filter((ref) =>
    isValidPullRequestNumber(ref.prNumber)
  );
  if (missing.length === 0) {
    return resolved;
  }
  const repositoryIds = await resolveRepoIdsByFullName(
    tx,
    organizationId,
    missing
  );
  const identities = missing.flatMap((ref) => {
    const repositoryId = repositoryIds.get(
      normalizeRepoFullName(ref.repositoryFullName)
    );
    return repositoryId ? [{ repositoryId, number: ref.prNumber }] : [];
  });
  if (identities.length === 0) {
    return resolved;
  }
  const details = await readDesktopPrRows(tx, organizationId, identities, true);
  const repositoryNameById = new Map(
    [...repositoryIds].map(([name, id]) => [id, name])
  );
  for (const detail of details) {
    if (!detail.repositoryId) {
      continue;
    }
    const repositoryFullName = repositoryNameById.get(detail.repositoryId);
    if (!repositoryFullName) {
      continue;
    }
    resolved.set(
      sessionPullRequestDetailKey(repositoryFullName, detail.number),
      {
        prDetailId: detail.id,
        branchArtifactId: detail.branchArtifactId,
      }
    );
  }
  return resolved;
}

async function readDesktopPrRows(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  identities: readonly Prisma.PullRequestDetailWhereInput[],
  verifiedOnly = false
): Promise<ExistingDesktopPrRow[]> {
  const rows: ExistingDesktopPrRow[] = [];
  for (const chunk of chunksOf(identities, bindParameterChunkSize(3, 1))) {
    rows.push(
      ...(await tx.pullRequestDetail.findMany({
        where: {
          organizationId,
          OR: chunk,
          ...(verifiedOnly ? { lastVerifiedAt: { not: null } } : {}),
        },
        orderBy: { repositoryId: { sort: "asc", nulls: "last" } },
        select: {
          id: true,
          number: true,
          branchArtifactId: true,
          fetchMechanism: true,
          fetchObservedAt: true,
          githubId: true,
          repositoryId: true,
          repositoryFullName: true,
          title: true,
          htmlUrl: true,
          additions: true,
          deletions: true,
          changedFiles: true,
          baseRefName: true,
        },
      }))
    );
  }
  return rows;
}

async function loadDesktopPrRows(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  refs: readonly SyncedPullRequestArtifactRef[],
  authorities: SessionBranchRepositoryAuthorityMap
) {
  const identities = refs
    .filter((ref) => ref.branchName)
    .flatMap<Prisma.PullRequestDetailWhereInput>((ref) => {
      const repositoryFullName = normalizeRepoFullName(ref.repositoryFullName);
      const repositoryId = authorities.get(repositoryFullName)?.repositoryId;
      return repositoryId
        ? [
            { repositoryId, number: ref.prNumber },
            { repositoryId: null, repositoryFullName, number: ref.prNumber },
          ]
        : [{ repositoryFullName, number: ref.prNumber }];
    });
  const rows = await readDesktopPrRows(tx, organizationId, identities);
  const heads = new Map<
    string,
    { repositoryFullName: string; branchName: string }
  >();
  for (const chunk of chunksOf(
    [...new Set(rows.map((row) => row.branchArtifactId))],
    bindParameterChunkSize(1, 1)
  )) {
    for (const row of await tx.branchDetail.findMany({
      where: { organizationId, artifactId: { in: chunk } },
      select: { artifactId: true, repositoryFullName: true, branchName: true },
    })) {
      heads.set(row.artifactId, row);
    }
  }
  return { rows, heads };
}

function foldRetryableAggregate(
  retryableByBranch: Map<string, BranchRefAggregate>,
  aggregate: BranchRefAggregate
): void {
  const retryKey = branchRefAggregateKey(aggregate);
  const existing = retryableByBranch.get(retryKey);
  retryableByBranch.set(
    retryKey,
    existing ? mergeBranchRefAggregates(existing, aggregate) : aggregate
  );
}

export type SessionPullRequestLaneResult = {
  details: SessionPullRequestDetailMap;
  deferrals: SessionPullRequestLaneDeferralMap;
};
