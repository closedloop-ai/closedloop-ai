import type { GitHubInstallationStatus } from "./github.js";
import {
  type VcsConnectionStatus,
  VcsProviderKind,
  vcsConnectionStatusFromGitHub,
} from "./vcs-neutral.js";

export const VcsAuthKind = {
  AppInstallation: "app_installation",
  OAuth: "oauth",
  PersonalAccessToken: "personal_access_token",
} as const;
export type VcsAuthKind = (typeof VcsAuthKind)[keyof typeof VcsAuthKind];

export const GITHUB_DEFAULT_BASE_URL = "https://github.com";

export type VcsConnection = {
  readonly id: string;
  readonly provider: VcsProviderKind;
  readonly authKind: VcsAuthKind;
  readonly baseUrl: string;
  readonly status: VcsConnectionStatus;
  readonly organizationId: string | null;
  readonly providerConnectionId: string;
};

export type GitHubInstallationProjectionSource = {
  id: string;
  organizationId: string | null;
  installationId: string;
  status: GitHubInstallationStatus;
};

export function projectGitHubInstallationToVcsConnection(
  installation: GitHubInstallationProjectionSource
): VcsConnection {
  return {
    id: installation.id,
    provider: VcsProviderKind.GitHub,
    authKind: VcsAuthKind.AppInstallation,
    baseUrl: GITHUB_DEFAULT_BASE_URL,
    status: vcsConnectionStatusFromGitHub(installation.status),
    organizationId: installation.organizationId,
    providerConnectionId: installation.installationId,
  };
}
