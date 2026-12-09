import { GitHubConnectAction } from "../../github/lib/github-connect-action";

export const BranchesStallCtaKind = {
  CreateAccount: "create-account",
  ConnectGitHub: "connect-github",
  None: "none",
} as const;
export type BranchesStallCtaKind =
  (typeof BranchesStallCtaKind)[keyof typeof BranchesStallCtaKind];

export type BranchesStallCtaSignals = {
  hasAccount: boolean;
  isGitHubConnected: boolean;
};

export const DEFAULT_BRANCHES_STALL_CTA_SIGNALS: BranchesStallCtaSignals = {
  hasAccount: true,
  isGitHubConnected: true,
};

export function resolveBranchesStallCta({
  hasAccount,
  isGitHubConnected,
}: BranchesStallCtaSignals): BranchesStallCtaKind {
  if (!hasAccount) {
    return BranchesStallCtaKind.CreateAccount;
  }
  if (!isGitHubConnected) {
    return BranchesStallCtaKind.ConnectGitHub;
  }
  return BranchesStallCtaKind.None;
}

export function resolveBranchesStallCtaSignals(
  githubConnectAction: GitHubConnectAction | null
): BranchesStallCtaSignals {
  return {
    hasAccount: githubConnectAction !== GitHubConnectAction.SignUp,
    isGitHubConnected:
      githubConnectAction === null ||
      githubConnectAction === GitHubConnectAction.SignUp,
  };
}
