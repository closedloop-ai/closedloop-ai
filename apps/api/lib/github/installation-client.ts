import {
  type GitHubProviderResult,
  GitHubProviderResultStatus,
} from "@repo/github";
import { getInstallationOctokit } from "@repo/github/installation-auth";
import { classifyGitHubInstallationClientAcquisitionError } from "@repo/github/provider-error-classification";
import {
  GitHubOperationProviderResultStatus,
  GitHubProviderFailureStage,
} from "@repo/github/provider-result";
import type {
  Octokit,
  UserTokenOctokitOptions,
} from "@repo/github/user-token-auth";
import { log } from "@repo/observability/log";

export async function acquireInstallationClient(
  installationId: string,
  options?: UserTokenOctokitOptions
): Promise<GitHubProviderResult<Octokit>> {
  const result = options
    ? await acquireInstallationClientWithStage(installationId, options)
    : await acquireInstallationClientWithStage(installationId);
  if (result.status === GitHubProviderResultStatus.Success) {
    return result;
  }
  if (
    result.status === GitHubProviderResultStatus.ProviderInstallationNotFound ||
    result.status === GitHubProviderResultStatus.CredentialUnauthorized ||
    result.status === GitHubOperationProviderResultStatus.InvalidResponse
  ) {
    return { status: GitHubProviderResultStatus.ProviderUnavailable };
  }
  const { stage: _stage, ...failure } = result;
  return failure;
}

export async function acquireInstallationClientWithStage(
  installationId: string,
  options?: UserTokenOctokitOptions
): Promise<InstallationClientAcquisitionResult> {
  try {
    return {
      status: GitHubProviderResultStatus.Success,
      value: options
        ? await getInstallationOctokit(installationId, options)
        : await getInstallationOctokit(installationId),
    };
  } catch (error) {
    const failure = {
      ...classifyGitHubInstallationClientAcquisitionError(error),
      stage: GitHubProviderFailureStage.InstallationClientAcquisition,
    } as const;
    log.warn("[github/installation-client] Client acquisition failed", {
      installationId,
      status: failure.status,
      stage: failure.stage,
    });
    return failure;
  }
}

export type InstallationAcquisitionFailure = Exclude<
  GitHubProviderResult<never>,
  { status: typeof GitHubProviderResultStatus.Success }
>;

type InstallationClientAcquisitionResult =
  | {
      status: typeof GitHubProviderResultStatus.Success;
      value: Octokit;
    }
  | (ReturnType<typeof classifyGitHubInstallationClientAcquisitionError> & {
      stage: typeof GitHubProviderFailureStage.InstallationClientAcquisition;
    });

export async function readWithInstallationClient<TResult>(
  installationId: string,
  read: (octokit: Octokit) => Promise<TResult>
): Promise<TResult | InstallationAcquisitionFailure> {
  const acquired = await acquireInstallationClient(installationId);
  if (acquired.status !== GitHubProviderResultStatus.Success) {
    return acquired;
  }
  return await read(acquired.value);
}
