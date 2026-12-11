export const GitHubProviderResultStatus = {
  Success: "success",
  ProviderRateLimit: "provider_rate_limit",
  ProviderPermissionFiltered: "provider_permission_filtered",
  ProviderRepoNotFound: "provider_repo_not_found",
  ProviderRepoForbidden: "provider_repo_forbidden",
  ProviderPullRequestNotFound: "provider_pull_request_not_found",
  ProviderInstallationNotFound: "provider_installation_not_found",
  CredentialUnauthorized: "credential_unauthorized",
  ProviderUnavailable: "provider_unavailable",
} as const;
export type GitHubProviderResultStatus =
  (typeof GitHubProviderResultStatus)[keyof typeof GitHubProviderResultStatus];

export const GitHubOperationProviderResultStatus = {
  InvalidResponse: "provider_invalid_response",
} as const;
export type GitHubOperationProviderResultStatus =
  (typeof GitHubOperationProviderResultStatus)[keyof typeof GitHubOperationProviderResultStatus];

export const GitHubUserTokenProviderResultStatus = {
  CredentialInsufficientScope: "credential_insufficient_scope",
  CredentialUnauthorized: GitHubProviderResultStatus.CredentialUnauthorized,
} as const;
export type GitHubUserTokenProviderResultStatus =
  (typeof GitHubUserTokenProviderResultStatus)[keyof typeof GitHubUserTokenProviderResultStatus];

export type GitHubProviderResult<T> =
  | { status: typeof GitHubProviderResultStatus.Success; value: T }
  | {
      status: typeof GitHubProviderResultStatus.ProviderRateLimit;
      retryAfterSeconds: number | null;
    }
  | {
      status: typeof GitHubProviderResultStatus.ProviderPermissionFiltered;
    }
  | { status: typeof GitHubProviderResultStatus.ProviderRepoNotFound }
  | { status: typeof GitHubProviderResultStatus.ProviderRepoForbidden }
  | { status: typeof GitHubProviderResultStatus.ProviderUnavailable };

export type GitHubUserTokenProviderResult<T> =
  | GitHubProviderResult<T>
  | {
      status: typeof GitHubUserTokenProviderResultStatus.CredentialInsufficientScope;
    }
  | {
      status: typeof GitHubProviderResultStatus.CredentialUnauthorized;
    };

export const GitHubProviderFailureStage = {
  InstallationClientAcquisition: "installation_client_acquisition",
  PullRequestRead: "pull_request_read",
  RepositoryAccessProbe: "repository_access_probe",
} as const;
export type GitHubProviderFailureStage =
  (typeof GitHubProviderFailureStage)[keyof typeof GitHubProviderFailureStage];
