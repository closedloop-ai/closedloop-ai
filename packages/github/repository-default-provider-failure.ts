import { GitHubFetchCredentialType } from "@repo/api/src/types/github-read-model";
import {
  RepositoryDefaultAvailability,
  RepositoryDefaultCompleteness,
  type RepositoryDefaultEvidence,
  type RepositoryDefaultProvenance,
  RepositoryDefaultReason,
  type RepositoryDefaultUnavailableObservation,
  repositoryDefaultUnavailableObservationValidator,
} from "@repo/api/src/types/repository-default-identity";
import {
  GitHubProviderResultStatus,
  type GitHubUserTokenProviderResult,
  GitHubUserTokenProviderResultStatus,
} from "./provider-result";

export type GitHubRepositoryDefaultProducerFailureReason = Exclude<
  RepositoryDefaultReason,
  | typeof RepositoryDefaultReason.LegacyRecord
  | typeof RepositoryDefaultReason.Unknown
>;

export type GitHubRepositoryDefaultProviderFailure = {
  observation: RepositoryDefaultUnavailableObservation;
  retryAfterSeconds?: number | null;
};

export function mapGitHubProviderResultToRepositoryDefaultFailure<T>(
  result: GitHubUserTokenProviderResult<T>,
  provenance: RepositoryDefaultProvenance
): GitHubRepositoryDefaultProviderFailure | undefined {
  switch (result.status) {
    case GitHubProviderResultStatus.Success:
      return undefined;
    case GitHubProviderResultStatus.ProviderRateLimit:
      return {
        observation: createGitHubRepositoryDefaultUnavailableObservation(
          RepositoryDefaultReason.RateLimited,
          provenance
        ),
        retryAfterSeconds: result.retryAfterSeconds,
      };
    case GitHubUserTokenProviderResultStatus.CredentialInsufficientScope:
      return {
        observation: createGitHubRepositoryDefaultUnavailableObservation(
          resolveInsufficientScopeReason(provenance),
          provenance
        ),
      };
    case GitHubUserTokenProviderResultStatus.CredentialUnauthorized:
      return {
        observation: createGitHubRepositoryDefaultUnavailableObservation(
          RepositoryDefaultReason.PermissionDenied,
          provenance
        ),
      };
    case GitHubProviderResultStatus.ProviderPermissionFiltered:
      return {
        observation: createGitHubRepositoryDefaultUnavailableObservation(
          RepositoryDefaultReason.PermissionFiltered,
          provenance
        ),
      };
    case GitHubProviderResultStatus.ProviderRepoNotFound:
    case GitHubProviderResultStatus.ProviderRepoForbidden:
    case GitHubProviderResultStatus.ProviderUnavailable:
      return {
        observation: createGitHubRepositoryDefaultUnavailableObservation(
          RepositoryDefaultReason.ProviderError,
          provenance
        ),
      };
    default:
      return assertNeverProviderResult(result);
  }
}

export function createGitHubRepositoryDefaultUnavailableObservation(
  reason: GitHubRepositoryDefaultProducerFailureReason,
  provenance: RepositoryDefaultProvenance
): RepositoryDefaultUnavailableObservation {
  return repositoryDefaultUnavailableObservationValidator.parse({
    reason,
    provenance,
  });
}

export function createGitHubRepositoryDefaultUnavailableEvidence(
  reason: GitHubRepositoryDefaultProducerFailureReason
): RepositoryDefaultEvidence {
  return {
    availability: RepositoryDefaultAvailability.Unavailable,
    completeness:
      reason === RepositoryDefaultReason.Capped
        ? RepositoryDefaultCompleteness.Partial
        : RepositoryDefaultCompleteness.Unavailable,
    reason,
  };
}

function assertNeverProviderResult(value: never): never {
  throw new Error(`Unhandled GitHub provider result: ${String(value)}`);
}

function resolveInsufficientScopeReason(
  provenance: RepositoryDefaultProvenance
): GitHubRepositoryDefaultProducerFailureReason {
  if (
    provenance.credentialType === GitHubFetchCredentialType.GitHubApp ||
    provenance.credentialType === GitHubFetchCredentialType.Unauthenticated
  ) {
    return RepositoryDefaultReason.PermissionFiltered;
  }
  return RepositoryDefaultReason.PermissionDenied;
}
