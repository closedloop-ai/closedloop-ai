import {
  BranchSelectedPullRequestAcquisitionUnavailableReason,
  type BranchSelectedPullRequestFilesResponse,
  BranchSelectedPullRequestReadAvailability,
  BranchSelectedPullRequestUnavailableSource,
  branchSelectedPullRequestAccessUnavailable,
  branchSelectedPullRequestAcquisitionUnavailable,
} from "@repo/api/src/types/branch-selected-pull-request-files";
import { GitHubAccessDenialReason } from "@repo/api/src/types/github";
import { SelectedPullRequestEvidenceUnavailableReason as EvidenceReason } from "@repo/api/src/types/selected-pull-request-evidence";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  branchDetailFixture,
  branchDetailRoutes,
} from "./branch-detail-fixtures";

export const BranchFilesRecoveryScenario = {
  NotConnected: "not-connected",
  Unauthorized: "unauthorized",
  InsufficientScope: "insufficient-scope",
  OrgRestricted: "org-restricted",
  RepositoryAccess: "repository-access",
  RateLimited: "rate-limited",
  TimedOut: "timed-out",
  BudgetExhausted: "budget-exhausted",
  BudgetDeferred: "budget-deferred",
  Contention: "contention",
  PullRequestInaccessible: "pull-request-inaccessible",
  RevisionMissing: "revision-missing",
  RevisionInaccessible: "revision-inaccessible",
  RevisionStale: "revision-stale",
  MalformedRequest: "malformed-request",
  MalformedResponse: "malformed-response",
  ProviderFailure: "provider-failure",
  ProviderUnavailable: "provider-unavailable",
  Transport: "transport",
  Unknown: "unknown",
  RetryPending: "retry-pending",
  RefreshPending: "refresh-pending",
} as const;
export type BranchFilesRecoveryScenario =
  (typeof BranchFilesRecoveryScenario)[keyof typeof BranchFilesRecoveryScenario];

const S = BranchFilesRecoveryScenario;
const unknownDenial: unknown = JSON.parse(
  '{"status":"unavailable","source":"access","reason":"future_denial"}'
);
const responses: Record<BranchFilesRecoveryScenario, unknown> = {
  [S.NotConnected]: branchSelectedPullRequestAccessUnavailable(
    GitHubAccessDenialReason.NotConnected
  ),
  [S.Unauthorized]: branchSelectedPullRequestAccessUnavailable(
    GitHubAccessDenialReason.Revoked
  ),
  [S.InsufficientScope]: branchSelectedPullRequestAccessUnavailable(
    GitHubAccessDenialReason.InsufficientScope
  ),
  [S.OrgRestricted]: branchSelectedPullRequestAccessUnavailable(
    GitHubAccessDenialReason.OrgRestricted
  ),
  [S.RepositoryAccess]: branchSelectedPullRequestAccessUnavailable(
    GitHubAccessDenialReason.NoInstallation
  ),
  [S.RateLimited]: branchSelectedPullRequestAccessUnavailable(
    GitHubAccessDenialReason.RateLimited,
    30
  ),
  [S.TimedOut]: evidence(EvidenceReason.ProviderTimedOut),
  [S.BudgetExhausted]: branchSelectedPullRequestAcquisitionUnavailable(
    BranchSelectedPullRequestAcquisitionUnavailableReason.BudgetExhausted,
    30
  ),
  [S.BudgetDeferred]: branchSelectedPullRequestAccessUnavailable(
    GitHubAccessDenialReason.BudgetDeferred,
    30
  ),
  [S.Contention]: branchSelectedPullRequestAccessUnavailable(
    GitHubAccessDenialReason.Contention,
    30
  ),
  [S.PullRequestInaccessible]: evidence(
    EvidenceReason.PullRequestMissingOrInaccessible
  ),
  [S.RevisionMissing]: evidence(EvidenceReason.MissingImmutableRevision),
  [S.RevisionInaccessible]: evidence(
    EvidenceReason.SelectedRevisionMissingOrInaccessible
  ),
  [S.RevisionStale]: evidence(EvidenceReason.StaleRevision),
  [S.MalformedRequest]: evidence(EvidenceReason.MalformedRequest),
  [S.MalformedResponse]: evidence(EvidenceReason.MalformedResponse),
  [S.ProviderFailure]: evidence(EvidenceReason.ProviderFailure),
  [S.ProviderUnavailable]: evidence(EvidenceReason.ProviderUnavailable),
  [S.Transport]: undefined,
  [S.Unknown]: unknownDenial,
  [S.RetryPending]: evidence(EvidenceReason.ProviderTimedOut),
  [S.RefreshPending]: evidence(EvidenceReason.StaleRevision),
};

/**
 * The live Branch Detail reads with the selected pull request's files read
 * answering `scenario`. Retry Pending answers once and then never again;
 * Refresh Pending does the same for the branch read, so the action that
 * re-reads stays in flight.
 */
export function branchFilesRecoveryRoutes(
  scenario: BranchFilesRecoveryScenario
): FixtureRoute[] {
  const base = `/branches/${branchDetailFixture.id}`;
  let filesReads = 0;
  let branchReads = 0;
  return [
    {
      method: "GET",
      path: `${base}/selected-pull-request/files`,
      status: scenario === S.Transport ? 503 : 200,
      respond: () => {
        filesReads += 1;
        if (scenario === S.RetryPending && filesReads > 1) {
          return new Promise(() => undefined);
        }
        return responses[scenario];
      },
    },
    {
      method: "GET",
      path: base,
      respond: () => {
        branchReads += 1;
        if (scenario === S.RefreshPending && branchReads > 1) {
          return new Promise(() => undefined);
        }
        return branchDetailFixture;
      },
    },
    ...branchDetailRoutes(),
  ];
}

function evidence(
  reason: EvidenceReason
): BranchSelectedPullRequestFilesResponse {
  return {
    status: BranchSelectedPullRequestReadAvailability.Unavailable,
    source: BranchSelectedPullRequestUnavailableSource.Evidence,
    reason,
  };
}
