import {
  type BranchActivityAtom,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  type BranchActivityEvidenceProjection,
  BranchActivityEvidenceReason,
  BranchActivitySource,
  branchActivityAtomProducerValidator,
  normalizeBranchActivityAtom,
} from "@repo/api/src/types/branch-activity";
import { type TransactionClient, withDb } from "@repo/database";
import { z } from "zod";
import { isStorableInt4Count } from "@/lib/int4-column-bounds";
import { isWithinTrustedFutureBoundary } from "@/lib/trusted-timestamp";
import { lockPullRequestBranchAttributionsInTransaction } from "./pull-request-branch-relink";

export const BranchActivityPersistStatus = {
  Inserted: "inserted",
  Replayed: "replayed",
  Conflict: "conflict",
  Invalid: "invalid",
  NotFound: "not_found",
  InvalidAttribution: "invalid_attribution",
  FutureTimestamp: "future_timestamp",
} as const;
export type BranchActivityPersistStatus =
  (typeof BranchActivityPersistStatus)[keyof typeof BranchActivityPersistStatus];

export type BranchActivityPersistResult = {
  status: BranchActivityPersistStatus;
};

export type PersistedBranchActivityAtom = {
  version: number;
  source: string;
  sourceEventId: string;
  occurredAt: Date;
  activityKind?: string | null;
  attributionKind: string;
  pullRequestDetailId: string | null;
  completeness: string;
  createdAt?: Date;
};

type BranchActivityPersistenceClient = Pick<
  TransactionClient,
  "$executeRaw" | "$queryRaw" | "branchActivityAtom" | "branchDetail"
>;

export function persistBranchActivityAtom(input: {
  organizationId: string;
  branchArtifactId: string;
  atom: unknown;
  pushEvidence?: BranchActivityPushEvidence;
}): Promise<BranchActivityPersistResult> {
  const receivedAt = new Date();
  return withDb.tx((tx) =>
    persistBranchActivityAtomInTransaction(tx, { ...input, receivedAt })
  );
}

export async function persistBranchActivityAtomInTransaction(
  tx: BranchActivityPersistenceClient,
  input: {
    organizationId: string;
    branchArtifactId: string;
    atom: unknown;
    pushEvidence?: BranchActivityPushEvidence;
    receivedAt?: Date;
  }
): Promise<BranchActivityPersistResult> {
  const parsed = branchActivityAtomProducerValidator.safeParse(input.atom);
  if (!parsed.success) {
    return { status: BranchActivityPersistStatus.Invalid };
  }
  const branch = await tx.branchDetail.findUnique({
    where: {
      organizationId_artifactId: {
        artifactId: input.branchArtifactId,
        organizationId: input.organizationId,
      },
    },
    select: { artifactId: true },
  });
  if (!branch) {
    return { status: BranchActivityPersistStatus.NotFound };
  }

  const atom = parsed.data;
  const pullRequestDetailId = pullRequestId(atom);
  if (!(await hasValidAttribution(tx, input, atom, pullRequestDetailId))) {
    return { status: BranchActivityPersistStatus.InvalidAttribution };
  }

  const occurredAt = new Date(atom.occurredAt);
  const receivedAt = input.receivedAt ?? new Date();
  if (!isWithinTrustedFutureBoundary(occurredAt, receivedAt)) {
    return { status: BranchActivityPersistStatus.FutureTimestamp };
  }
  const persisted = {
    version: atom.version,
    organizationId: input.organizationId,
    branchArtifactId: input.branchArtifactId,
    source: atom.source,
    sourceEventId: atom.sourceEventId,
    occurredAt,
    activityKind: atom.kind ?? null,
    attributionKind: atom.attribution.kind,
    pullRequestDetailId,
    completeness: atom.completeness,
    createdAt: receivedAt,
  };
  const inserted = await tx.branchActivityAtom.createMany({
    data: [
      input.pushEvidence
        ? { ...persisted, ...pushEvidenceColumns(input.pushEvidence) }
        : persisted,
    ],
    skipDuplicates: true,
  });
  let status: BranchActivityPersistStatus =
    BranchActivityPersistStatus.Inserted;
  if (inserted.count === 0) {
    const stored = await tx.branchActivityAtom.findUnique({
      where: {
        organizationId_branchArtifactId_source_sourceEventId: {
          organizationId: input.organizationId,
          branchArtifactId: input.branchArtifactId,
          source: atom.source,
          sourceEventId: atom.sourceEventId,
        },
      },
      select: {
        version: true,
        source: true,
        sourceEventId: true,
        occurredAt: true,
        activityKind: true,
        attributionKind: true,
        pullRequestDetailId: true,
        completeness: true,
        createdAt: true,
      },
    });
    if (!(stored && persistedAtomsReplayCompatible(stored, persisted))) {
      return { status: BranchActivityPersistStatus.Conflict };
    }
    status = BranchActivityPersistStatus.Replayed;
  }

  return { status };
}

export function projectCanonicalBranchActivityEvidence(
  persisted: PersistedBranchActivityAtom | null | undefined
): BranchActivityEvidenceProjection {
  if (!persisted) {
    return {
      completeness: BranchActivityEvidenceCompleteness.Unavailable,
      reason: BranchActivityEvidenceReason.NoEvidence,
    };
  }
  const atom = normalizeBranchActivityAtom({
    version: persisted.version,
    source: persisted.source,
    sourceEventId: persisted.sourceEventId,
    occurredAt: persisted.occurredAt.toISOString(),
    ...(persisted.activityKind ? { kind: persisted.activityKind } : {}),
    attribution:
      persisted.attributionKind === BranchActivityAttributionKind.PullRequest &&
      persisted.pullRequestDetailId
        ? {
            kind: BranchActivityAttributionKind.PullRequest,
            pullRequestId: persisted.pullRequestDetailId,
          }
        : { kind: persisted.attributionKind },
    completeness: persisted.completeness,
  });
  if (!atom) {
    return {
      completeness: BranchActivityEvidenceCompleteness.Unavailable,
      reason: BranchActivityEvidenceReason.MalformedEvidence,
    };
  }
  const { kind: _internalKind, ...publicAtom } = atom;
  return {
    completeness: BranchActivityEvidenceCompleteness.Partial,
    latestAtom: publicAtom,
    reason:
      atom.source === BranchActivitySource.Unknown
        ? BranchActivityEvidenceReason.UnknownSource
        : BranchActivityEvidenceReason.HistoricalCoverage,
  };
}

async function hasValidAttribution(
  tx: Pick<TransactionClient, "$executeRaw" | "$queryRaw">,
  input: { organizationId: string; branchArtifactId: string },
  atom: BranchActivityAtom,
  pullRequestDetailId: string | null
): Promise<boolean> {
  if (atom.attribution.kind === BranchActivityAttributionKind.Branch) {
    return pullRequestDetailId === null;
  }
  if (!pullRequestDetailId) {
    return false;
  }
  const branchByPullRequest =
    await lockPullRequestBranchAttributionsInTransaction(tx, {
      organizationId: input.organizationId,
      pullRequestDetailIds: [pullRequestDetailId],
    });
  return (
    branchByPullRequest.get(pullRequestDetailId) === input.branchArtifactId
  );
}

function pullRequestId(atom: BranchActivityAtom): string | null {
  return atom.attribution.kind === BranchActivityAttributionKind.PullRequest
    ? atom.attribution.pullRequestId
    : null;
}

export function persistedAtomIdentity(
  atom: Pick<PersistedBranchActivityAtom, "source" | "sourceEventId"> & {
    branchArtifactId: string;
  }
): string {
  return `${atom.branchArtifactId}\u0000${atom.source}\u0000${atom.sourceEventId}`;
}

export function persistedAtomsReplayCompatible(
  left: PersistedBranchActivityAtom,
  right: PersistedBranchActivityAtom
): boolean {
  return (
    left.version === right.version &&
    left.source === right.source &&
    left.sourceEventId === right.sourceEventId &&
    left.occurredAt.getTime() === right.occurredAt.getTime() &&
    (left.activityKind ?? null) === (right.activityKind ?? null) &&
    left.attributionKind === right.attributionKind &&
    left.pullRequestDetailId === right.pullRequestDetailId &&
    (left.completeness === right.completeness ||
      (left.source === BranchActivitySource.MonitoredSession &&
        right.source === BranchActivitySource.MonitoredSession))
  );
}

export const BRANCH_ACTIVITY_ATOM_COLUMN_COUNT = 17;

export type BranchActivityPushEvidence = {
  beforeSha: string;
  afterSha: string;
  lineDelta: { linesAdded: number; linesRemoved: number } | null;
};

const GIT_OBJECT_SHA_PATTERN = /^[0-9a-f]{40}$/;

const pushShaRangeValidator = z.object({
  beforeSha: z.string().regex(GIT_OBJECT_SHA_PATTERN),
  afterSha: z.string().regex(GIT_OBJECT_SHA_PATTERN),
});

const pushLineDeltaValidator = z
  .object({
    linesAdded: z.number().refine(isStorableInt4Count),
    linesRemoved: z.number().refine(isStorableInt4Count),
  })
  .strict();

export function branchActivityPushEvidence(input: {
  beforeSha: unknown;
  afterSha: unknown;
  lineDelta: unknown;
}): BranchActivityPushEvidence | undefined {
  const range = pushShaRangeValidator.safeParse(input);
  if (!range.success) {
    return undefined;
  }
  const lineDelta = pushLineDeltaValidator.safeParse(input.lineDelta);
  return {
    beforeSha: range.data.beforeSha,
    afterSha: range.data.afterSha,
    lineDelta: lineDelta.success ? lineDelta.data : null,
  };
}

function pushEvidenceColumns(evidence: BranchActivityPushEvidence) {
  return {
    beforeSha: evidence.beforeSha,
    afterSha: evidence.afterSha,
    linesAdded: evidence.lineDelta?.linesAdded ?? null,
    linesRemoved: evidence.lineDelta?.linesRemoved ?? null,
  };
}
