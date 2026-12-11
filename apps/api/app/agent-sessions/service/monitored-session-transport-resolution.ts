import {
  type MonitoredActivityTarget,
  MonitoredTargetDisposition,
  monitoredActivityTargetKey,
} from "@repo/api/src/types/monitored-activity-target";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import { sessionPullRequestDetailKey } from "./artifact-links/pull-request-details";
import {
  pullRequestLaneDeferralAwaitsRepositoryRead,
  type SessionPullRequestLaneDeferralMap,
} from "./artifact-links/pull-request-lane-deferral";
import {
  ServerRepositoryFetchAuthority,
  ServerRepositoryIdentity,
  type SessionRepositoryIdentityProbe,
  serverRepositoryFetchAuthority,
  serverRepositoryIdentity,
} from "./artifact-links/repository-authority";
import {
  emptyMonitoredActivityOutcomeCounts,
  MonitoredActivityOutcome,
  type MonitoredActivityOutcomeCounts,
} from "./monitored-session-activity-persistence";
import type {
  MonitoredActivityCandidate,
  ResolvedActivityTarget,
} from "./monitored-session-activity-shared";
import {
  isValidMonitoredActivityTarget,
  monitoredActivityCandidateIdentity,
  uniqueMonitoredActivityTargets,
} from "./monitored-session-activity-shared";
import type { AgentSessionUpsertTx } from "./records";

export async function classifyMonitoredActivityTargets(
  tx: AgentSessionUpsertTx,
  candidates: readonly MonitoredActivityCandidate[],
  resolvedTargets: ReadonlyMap<string, ResolvedActivityTarget>,
  input: {
    organizationId: string;
    repositoryIdentity: SessionRepositoryIdentityProbe;
    pullRequestLaneDeferrals: SessionPullRequestLaneDeferralMap;
  }
): Promise<Map<string, MonitoredTargetDisposition>> {
  const unresolved = uniqueMonitoredActivityTargets(
    candidates.flatMap((candidate) =>
      resolvedTargets.has(monitoredActivityTargetKey(candidate.target))
        ? []
        : [candidate.target]
    )
  ).filter(isValidMonitoredActivityTarget);
  const laneVerdicts = new Map<string, PullRequestLaneVerdict>();
  for (const target of unresolved) {
    if (target.kind === ArtifactRefTargetKind.PullRequest) {
      laneVerdicts.set(
        monitoredActivityTargetKey(target),
        pullRequestLaneVerdict(
          target,
          input.repositoryIdentity,
          input.pullRequestLaneDeferrals
        )
      );
    }
  }
  const unresolvedPullRequests = unresolved.filter(
    (target): target is PullRequestTarget =>
      target.kind === ArtifactRefTargetKind.PullRequest &&
      laneVerdicts.get(monitoredActivityTargetKey(target))?.laneOwned !== true
  );
  const existingPullRequests =
    unresolvedPullRequests.length === 0
      ? []
      : await tx.pullRequestDetail.findMany({
          where: {
            organizationId: input.organizationId,
            OR: unresolvedPullRequests.map((target) => ({
              repositoryFullName: target.repositoryFullName,
              number: target.prNumber,
            })),
          },
          select: { repositoryFullName: true, number: true },
        });
  const dispositions = new Map<string, MonitoredTargetDisposition>();
  for (const target of unresolved) {
    const key = monitoredActivityTargetKey(target);
    const verdict = laneVerdicts.get(key);
    dispositions.set(
      key,
      classifyTarget(target, input.repositoryIdentity, {
        existingPullRequests,
        laneOwned: verdict?.laneOwned === true,
        repositoryUnfetchable: verdict?.repositoryUnfetchable === true,
      })
    );
  }
  return dispositions;
}

function pullRequestLaneVerdict(
  target: PullRequestTarget,
  probe: SessionRepositoryIdentityProbe,
  deferrals: SessionPullRequestLaneDeferralMap
): PullRequestLaneVerdict {
  const deferral = deferrals.get(
    sessionPullRequestDetailKey(target.repositoryFullName, target.prNumber)
  );
  if (deferral === undefined) {
    return { laneOwned: false, repositoryUnfetchable: false };
  }
  if (!pullRequestLaneDeferralAwaitsRepositoryRead(deferral)) {
    return { laneOwned: true, repositoryUnfetchable: false };
  }
  const unfetchable =
    serverRepositoryFetchAuthority(probe, target.repositoryFullName) ===
    ServerRepositoryFetchAuthority.None;
  return { laneOwned: !unfetchable, repositoryUnfetchable: unfetchable };
}

export function partitionUnresolvedMonitoredCandidates(
  candidates: readonly MonitoredActivityCandidate[],
  dispositions: ReadonlyMap<string, MonitoredTargetDisposition>,
  expiredHoldIdentities: ReadonlySet<string>,
  ceilingSettledIdentities: ReadonlySet<string>
): UnresolvedMonitoredCandidatePartition {
  const outcomeCounts = emptyMonitoredActivityOutcomeCounts();
  let retryOwnedCount = 0;
  for (const candidate of candidates) {
    const disposition = dispositions.get(
      monitoredActivityTargetKey(candidate.target)
    );
    if (disposition !== undefined) {
      outcomeCounts[
        MONITORED_TARGET_DISPOSITION_OUTCOME[disposition].outcome
      ] += 1;
    }
    const effective = effectiveMonitoredTargetDisposition({
      disposition,
      holdExpired: expiredHoldIdentities.has(
        monitoredActivityCandidateIdentity(candidate)
      ),
    });
    if (effective === MonitoredTargetDisposition.HoldExpired) {
      const outcome = ceilingSettledIdentities.has(
        monitoredActivityCandidateIdentity(candidate)
      )
        ? MonitoredActivityOutcome.TargetHoldSettled
        : MonitoredActivityOutcome.TargetHoldExpired;
      outcomeCounts[outcome] += 1;
      continue;
    }
    if (isRetryOwnedMonitoredDisposition(effective)) {
      retryOwnedCount += 1;
    }
  }
  return { retryOwnedCount, outcomeCounts };
}

const MONITORED_TARGET_DISPOSITION_OUTCOME: Record<
  MonitoredTargetDisposition,
  {
    outcome: MonitoredActivityOutcome;
    retryOwned: boolean;
    transportSkippable: boolean;
  }
> = {
  [MonitoredTargetDisposition.IntentionallyAbsent]: {
    outcome: MonitoredActivityOutcome.TargetIntentionallyAbsent,
    retryOwned: false,
    transportSkippable: true,
  },
  [MonitoredTargetDisposition.RepositoryUnfetchable]: {
    outcome: MonitoredActivityOutcome.TargetRepositoryUnfetchable,
    retryOwned: false,
    transportSkippable: true,
  },
  [MonitoredTargetDisposition.RepositoryOutOfScope]: {
    outcome: MonitoredActivityOutcome.TargetRepositoryOutOfScope,
    retryOwned: false,
    transportSkippable: false,
  },
  [MonitoredTargetDisposition.RepositoryIdentityUnknown]: {
    outcome: MonitoredActivityOutcome.TargetRepositoryIdentityUnknown,
    retryOwned: true,
    transportSkippable: false,
  },
  [MonitoredTargetDisposition.AuthorityConflict]: {
    outcome: MonitoredActivityOutcome.TargetAuthorityConflict,
    retryOwned: true,
    transportSkippable: false,
  },
  [MonitoredTargetDisposition.ProviderIdentityAmbiguous]: {
    outcome: MonitoredActivityOutcome.TargetProviderIdentityAmbiguous,
    retryOwned: true,
    transportSkippable: false,
  },
  [MonitoredTargetDisposition.TargetNotMaterialized]: {
    outcome: MonitoredActivityOutcome.TargetNotMaterialized,
    retryOwned: true,
    transportSkippable: false,
  },
  [MonitoredTargetDisposition.HoldExpired]: {
    outcome: MonitoredActivityOutcome.TargetHoldExpired,
    retryOwned: false,
    transportSkippable: false,
  },
};

export function monitoredTargetDispositionTransportSkippable(
  disposition: MonitoredTargetDisposition | undefined
): boolean {
  return disposition === undefined
    ? false
    : MONITORED_TARGET_DISPOSITION_OUTCOME[disposition].transportSkippable;
}

function classifyTarget(
  target: MonitoredActivityTarget,
  probe: SessionRepositoryIdentityProbe,
  context: {
    existingPullRequests: readonly ExistingPullRequestRow[];
    laneOwned: boolean;
    repositoryUnfetchable: boolean;
  }
): MonitoredTargetDisposition {
  const identity = serverRepositoryIdentity(probe, target.repositoryFullName);
  if (identity === ServerRepositoryIdentity.NotProbed) {
    return MonitoredTargetDisposition.RepositoryIdentityUnknown;
  }
  if (identity === ServerRepositoryIdentity.None) {
    return MonitoredTargetDisposition.RepositoryOutOfScope;
  }
  const authority = probe.authorities.get(target.repositoryFullName);
  if (authority?.identityConflict) {
    return MonitoredTargetDisposition.AuthorityConflict;
  }
  if (target.kind === ArtifactRefTargetKind.PullRequest) {
    if (context.laneOwned) {
      return MonitoredTargetDisposition.TargetNotMaterialized;
    }
    const matchingRows = context.existingPullRequests.filter(
      (row) =>
        row.repositoryFullName === target.repositoryFullName &&
        row.number === target.prNumber
    );
    if (matchingRows.length > 0) {
      return MonitoredTargetDisposition.ProviderIdentityAmbiguous;
    }
    return context.repositoryUnfetchable
      ? MonitoredTargetDisposition.RepositoryUnfetchable
      : MonitoredTargetDisposition.IntentionallyAbsent;
  }
  const defaultBranches = (authority?.authorities ?? []).flatMap((candidate) =>
    "defaultBranch" in candidate.evidence
      ? [candidate.evidence.defaultBranch]
      : []
  );
  return defaultBranches.includes(target.branchName)
    ? MonitoredTargetDisposition.IntentionallyAbsent
    : MonitoredTargetDisposition.TargetNotMaterialized;
}

type PullRequestTarget = Extract<
  MonitoredActivityCandidate["target"],
  { kind: "pull_request" }
>;

type PullRequestLaneVerdict = {
  laneOwned: boolean;
  repositoryUnfetchable: boolean;
};

type ExistingPullRequestRow = {
  repositoryFullName: string | null;
  number: number;
};

export type UnresolvedMonitoredCandidatePartition = {
  retryOwnedCount: number;
  outcomeCounts: MonitoredActivityOutcomeCounts;
};

export function isRetryOwnedMonitoredDisposition(
  disposition: MonitoredTargetDisposition | undefined
): boolean {
  return disposition === undefined
    ? true
    : MONITORED_TARGET_DISPOSITION_OUTCOME[disposition].retryOwned;
}

export function effectiveMonitoredTargetDisposition(input: {
  disposition: MonitoredTargetDisposition | undefined;
  holdExpired: boolean;
}): MonitoredTargetDisposition | undefined {
  if (
    !(input.holdExpired && isRetryOwnedMonitoredDisposition(input.disposition))
  ) {
    return input.disposition;
  }
  return MonitoredTargetDisposition.HoldExpired;
}
