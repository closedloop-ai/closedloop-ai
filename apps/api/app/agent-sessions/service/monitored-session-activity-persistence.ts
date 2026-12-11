import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import { monitoredActivityTargetKey } from "@repo/api/src/types/monitored-activity-target";
import type { SyncedMonitoredSessionActivityEvent } from "@repo/api/src/types/session-monitored-activity";
import {
  BRANCH_ACTIVITY_ATOM_COLUMN_COUNT,
  BranchActivityPersistStatus,
} from "@/app/branches/branch-activity-evidence";
import { chunksOf } from "@/lib/chunks-of";
import { isWithinTrustedFutureBoundary } from "@/lib/trusted-timestamp";
import {
  type MonitoredActivityCandidate,
  monitoredActivitySourceEventId,
  type ResolvedActivityTarget,
} from "./monitored-session-activity-shared";
import type { AgentSessionUpsertTx } from "./records";
import { bindParameterChunkSize } from "./write-chunking";

export type ResolvedActivityCandidate = {
  candidate: MonitoredActivityCandidate;
  target: ResolvedActivityTarget;
};

export const MonitoredActivityOutcome = {
  Inserted: "inserted",
  Replayed: "replayed",
  TransportTargetSkipped: "transport_target_skipped",
  TargetIntentionallyAbsent: "target_intentionally_absent",
  TargetRepositoryUnfetchable: "target_repository_unfetchable",
  TargetRepositoryOutOfScope: "target_repository_out_of_scope",
  TargetRetryRequired: "target_retry_required",
  TargetRepositoryIdentityUnknown: "target_repository_identity_unknown",
  TargetAuthorityConflict: "target_authority_conflict",
  TargetProviderIdentityAmbiguous: "target_provider_identity_ambiguous",
  TargetNotMaterialized: "target_not_materialized",
  FutureRetryRequired: "future_retry_required",
  TargetHoldExpired: "target_hold_expired",
  TargetHoldSettled: "target_hold_settled",
  EventIdCollisionStored: "event_id_collision_stored",
  LegacyAliasSkipped: "legacy_alias_skipped",
} as const;
export type MonitoredActivityOutcome =
  (typeof MonitoredActivityOutcome)[keyof typeof MonitoredActivityOutcome];
export type MonitoredActivityOutcomeCounts = Record<
  MonitoredActivityOutcome,
  number
>;

export type MonitoredActivityCollisionReport = {
  reason:
    | typeof MonitoredActivityOutcome.EventIdCollisionStored
    | typeof MonitoredActivityOutcome.LegacyAliasSkipped;
  sessionArtifactId: string;
  branchArtifactId: string;
  target: string;
};

export type PersistMonitoredSessionActivityResult = {
  retryRequired: boolean;
  holdRetained: boolean;
  persistedCount: number;
  outcomeCounts: MonitoredActivityOutcomeCounts;
  futureRejectedCount: number;
  collisionReports: MonitoredActivityCollisionReport[];
};

export async function classifyLegacyMonitoredActivityReplays(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  sessionArtifactId: string,
  candidates: readonly ResolvedActivityCandidate[]
): Promise<{
  matchingKeys: Set<string>;
  futureCandidates: Array<{
    candidate: MonitoredActivityCandidate;
    receivedAt: Date;
  }>;
}> {
  if (candidates.length === 0) {
    return { matchingKeys: new Set(), futureCandidates: [] };
  }
  const candidatesByIdentity = new Map<string, ResolvedActivityCandidate[]>();
  const identities = new Map<
    string,
    { branchArtifactId: string; sourceEventId: string }
  >();
  for (const resolved of candidates) {
    const sourceEventId = canonicalLegacyMonitoredSourceEventId(
      sessionArtifactId,
      resolved.candidate.event
    );
    const identity = legacyActivityIdentity(
      resolved.target.branchArtifactId,
      sourceEventId
    );
    identities.set(identity, {
      branchArtifactId: resolved.target.branchArtifactId,
      sourceEventId,
    });
    const matchingCandidates = candidatesByIdentity.get(identity) ?? [];
    matchingCandidates.push(resolved);
    candidatesByIdentity.set(identity, matchingCandidates);
  }
  const rows: LegacyActivityRow[] = [];
  for (const chunk of chunksOf(
    [...identities.values()],
    LEGACY_REPLAY_READ_CHUNK_SIZE
  )) {
    rows.push(
      ...(await tx.branchActivityAtom.findMany({
        where: {
          organizationId,
          source: BranchActivitySource.MonitoredSession,
          OR: chunk,
        },
        select: {
          branchArtifactId: true,
          sourceEventId: true,
          occurredAt: true,
          activityKind: true,
          attributionKind: true,
          pullRequestDetailId: true,
          completeness: true,
          createdAt: true,
        },
      }))
    );
  }
  const matching = new Set<string>();
  const futureCandidates: Array<{
    candidate: MonitoredActivityCandidate;
    receivedAt: Date;
  }> = [];
  for (const row of rows) {
    const identity = legacyActivityIdentity(
      row.branchArtifactId,
      row.sourceEventId
    );
    for (const resolved of candidatesByIdentity.get(identity) ?? []) {
      if (!legacyRowMatches(resolved, row)) {
        continue;
      }
      if (isWithinTrustedFutureBoundary(row.occurredAt, row.createdAt)) {
        matching.add(
          canonicalMonitoredSourceEventId(
            sessionArtifactId,
            resolved.candidate.target,
            resolved.candidate.event
          )
        );
      } else {
        futureCandidates.push({
          candidate: resolved.candidate,
          receivedAt: row.createdAt,
        });
      }
    }
  }
  return { matchingKeys: matching, futureCandidates };
}

export async function claimLegacyMonitoredActivityAliases(
  tx: AgentSessionUpsertTx,
  input: { organizationId: string; sessionArtifactId: string },
  pending: readonly ResolvedActivityCandidate[],
  results: readonly { status: BranchActivityPersistStatus }[],
  receivedAt: Date
): Promise<ResolvedActivityCandidate[]> {
  const claimed = pending.flatMap((resolved, index) => {
    const status = results[index]?.status;
    if (
      status !== BranchActivityPersistStatus.Inserted &&
      status !== BranchActivityPersistStatus.Replayed
    ) {
      return [];
    }
    const { candidate, target } = resolved;
    return [
      {
        resolved,
        alias: {
          version: BranchActivityAtomVersion.V1,
          organizationId: input.organizationId,
          branchArtifactId: target.branchArtifactId,
          source: BranchActivitySource.MonitoredSession,
          sourceEventId: canonicalLegacyMonitoredSourceEventId(
            input.sessionArtifactId,
            candidate.event
          ),
          compatibilityAliasForSourceEventId: canonicalMonitoredSourceEventId(
            input.sessionArtifactId,
            candidate.target,
            candidate.event
          ),
          occurredAt: new Date(candidate.event.occurredAt),
          activityKind: candidate.event.kind,
          attributionKind: target.pullRequestDetailId
            ? BranchActivityAttributionKind.PullRequest
            : BranchActivityAttributionKind.Branch,
          pullRequestDetailId: target.pullRequestDetailId,
          completeness: candidate.event.completeness,
          createdAt: receivedAt,
        },
      },
    ];
  });
  if (claimed.length === 0) {
    return [];
  }
  const aliases = claimed.map(({ alias }) => alias);
  for (const chunk of chunksOf(aliases, ALIAS_INSERT_CHUNK_SIZE)) {
    await tx.branchActivityAtom.createMany({
      data: chunk,
      skipDuplicates: true,
    });
  }
  const claims = new Set<string>();
  for (const chunk of chunksOf(aliases, ALIAS_VERIFY_READ_CHUNK_SIZE)) {
    const stored = await tx.branchActivityAtom.findMany({
      where: {
        organizationId: input.organizationId,
        OR: chunk.map((alias) => ({
          branchArtifactId: alias.branchArtifactId,
          source: alias.source,
          sourceEventId: alias.sourceEventId,
        })),
      },
      select: {
        branchArtifactId: true,
        source: true,
        sourceEventId: true,
        compatibilityAliasForSourceEventId: true,
      },
    });
    for (const row of stored) {
      claims.add(aliasClaimIdentity(row));
    }
  }
  return claimed.flatMap(({ resolved, alias }) =>
    claims.has(aliasClaimIdentity(alias)) ? [] : [resolved]
  );
}

export function canonicalMonitoredSourceEventId(
  sessionArtifactId: string,
  target: MonitoredActivityCandidate["target"],
  event: SyncedMonitoredSessionActivityEvent
): string {
  return monitoredActivitySourceEventId(
    "monitored_session_v2",
    sessionArtifactId,
    monitoredActivityTargetKey(target),
    event.sourceEventId
  );
}

export function canonicalLegacyMonitoredSourceEventId(
  sessionArtifactId: string,
  event: SyncedMonitoredSessionActivityEvent
): string {
  return monitoredActivitySourceEventId(
    "monitored_session_v1",
    sessionArtifactId,
    event.sourceEventId
  );
}

export function emptyPersistMonitoredSessionActivityResult(): PersistMonitoredSessionActivityResult {
  return {
    retryRequired: false,
    holdRetained: false,
    persistedCount: 0,
    outcomeCounts: emptyMonitoredActivityOutcomeCounts(),
    futureRejectedCount: 0,
    collisionReports: [],
  };
}

export function emptyMonitoredActivityOutcomeCounts(): MonitoredActivityOutcomeCounts {
  return {
    [MonitoredActivityOutcome.Inserted]: 0,
    [MonitoredActivityOutcome.Replayed]: 0,
    [MonitoredActivityOutcome.TransportTargetSkipped]: 0,
    [MonitoredActivityOutcome.TargetIntentionallyAbsent]: 0,
    [MonitoredActivityOutcome.TargetRepositoryUnfetchable]: 0,
    [MonitoredActivityOutcome.TargetRepositoryOutOfScope]: 0,
    [MonitoredActivityOutcome.TargetRetryRequired]: 0,
    [MonitoredActivityOutcome.TargetRepositoryIdentityUnknown]: 0,
    [MonitoredActivityOutcome.TargetAuthorityConflict]: 0,
    [MonitoredActivityOutcome.TargetProviderIdentityAmbiguous]: 0,
    [MonitoredActivityOutcome.TargetNotMaterialized]: 0,
    [MonitoredActivityOutcome.FutureRetryRequired]: 0,
    [MonitoredActivityOutcome.TargetHoldExpired]: 0,
    [MonitoredActivityOutcome.TargetHoldSettled]: 0,
    [MonitoredActivityOutcome.EventIdCollisionStored]: 0,
    [MonitoredActivityOutcome.LegacyAliasSkipped]: 0,
  };
}

function legacyRowMatches(
  resolved: ResolvedActivityCandidate,
  row: LegacyActivityRow
): boolean {
  const expectedAttributionKind = resolved.target.pullRequestDetailId
    ? BranchActivityAttributionKind.PullRequest
    : BranchActivityAttributionKind.Branch;
  const completenessMatches =
    row.completeness === BranchActivityEvidenceCompleteness.Complete ||
    row.completeness === BranchActivityEvidenceCompleteness.Partial;
  return (
    row.occurredAt.getTime() ===
      Date.parse(resolved.candidate.event.occurredAt) &&
    (row.activityKind === null ||
      row.activityKind === resolved.candidate.event.kind) &&
    row.attributionKind === expectedAttributionKind &&
    row.pullRequestDetailId === resolved.target.pullRequestDetailId &&
    completenessMatches
  );
}

function legacyActivityIdentity(
  branchArtifactId: string,
  sourceEventId: string
): string {
  return `${branchArtifactId}\u0000${sourceEventId}`;
}

function aliasClaimIdentity(row: {
  branchArtifactId: string;
  source: string;
  sourceEventId: string;
  compatibilityAliasForSourceEventId?: string | null;
}): string {
  return `${row.branchArtifactId}\u0000${row.source}\u0000${row.sourceEventId}\u0000${row.compatibilityAliasForSourceEventId ?? ""}`;
}

type LegacyActivityRow = {
  branchArtifactId: string;
  sourceEventId: string;
  occurredAt: Date;
  activityKind: string | null;
  attributionKind: string;
  pullRequestDetailId: string | null;
  completeness: string;
  createdAt: Date;
};

const LEGACY_REPLAY_READ_CHUNK_SIZE = bindParameterChunkSize(2, 2);
const ALIAS_INSERT_CHUNK_SIZE = bindParameterChunkSize(
  BRANCH_ACTIVITY_ATOM_COLUMN_COUNT,
  0
);
const ALIAS_VERIFY_READ_CHUNK_SIZE = bindParameterChunkSize(3, 1);

const MONITORED_ACTIVITY_OUTCOME_COUNTS_ONE_CANDIDATE: Record<
  MonitoredActivityOutcome,
  boolean
> = {
  [MonitoredActivityOutcome.Inserted]: true,
  [MonitoredActivityOutcome.Replayed]: true,
  [MonitoredActivityOutcome.TransportTargetSkipped]: true,
  [MonitoredActivityOutcome.TargetIntentionallyAbsent]: true,
  [MonitoredActivityOutcome.TargetRepositoryUnfetchable]: true,
  [MonitoredActivityOutcome.TargetRepositoryOutOfScope]: true,
  [MonitoredActivityOutcome.TargetRetryRequired]: true,
  [MonitoredActivityOutcome.TargetRepositoryIdentityUnknown]: false,
  [MonitoredActivityOutcome.TargetAuthorityConflict]: false,
  [MonitoredActivityOutcome.TargetProviderIdentityAmbiguous]: false,
  [MonitoredActivityOutcome.TargetNotMaterialized]: false,
  [MonitoredActivityOutcome.FutureRetryRequired]: true,
  [MonitoredActivityOutcome.TargetHoldExpired]: true,
  [MonitoredActivityOutcome.TargetHoldSettled]: true,
  [MonitoredActivityOutcome.EventIdCollisionStored]: false,
  [MonitoredActivityOutcome.LegacyAliasSkipped]: false,
};

export function monitoredActivityCandidateCount(
  counts: MonitoredActivityOutcomeCounts
): number {
  let total = 0;
  for (const outcome of Object.values(MonitoredActivityOutcome)) {
    if (MONITORED_ACTIVITY_OUTCOME_COUNTS_ONE_CANDIDATE[outcome]) {
      total += counts[outcome];
    }
  }
  return total;
}
