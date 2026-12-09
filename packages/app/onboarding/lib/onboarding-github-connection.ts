import type { GitHubIntegrationStatus } from "@repo/api/src/types/github";
import type { ServerOnboardingContext } from "@repo/api/src/types/onboarding-guided";
import {
  AccountProvider,
  AccountStatus,
  type OnboardingContext,
  OnboardingHost,
} from "@repo/api/src/types/onboarding-phase";
import {
  isLegacyGitHubInstallationStatus,
  resolveGitHubConnectAction,
  resolveGitHubConnectPromptAction,
  resolveGitHubGateConnected,
} from "../../github/lib/github-connect-action";
import {
  type OnboardingGitHubConnection,
  OnboardingGitHubConnectionSource,
  UNKNOWN_GITHUB_CONNECTION,
} from "../components/guided-onboarding-data";

export type OnboardingGitHubConnectionInput = {
  accountProvider: string | null | undefined;
  status: GitHubIntegrationStatus | null | undefined;
  authenticated: boolean;
  authSettled?: boolean;
};

const KNOWN_ACCOUNT_PROVIDERS: Record<AccountProvider, AccountProvider> = {
  [AccountProvider.Email]: AccountProvider.Email,
  [AccountProvider.GitHub]: AccountProvider.GitHub,
  [AccountProvider.Google]: AccountProvider.Google,
};

export function parseAccountProvider(
  raw: string | null | undefined
): AccountProvider | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  return Object.hasOwn(KNOWN_ACCOUNT_PROVIDERS, raw)
    ? KNOWN_ACCOUNT_PROVIDERS[raw as AccountProvider]
    : null;
}

export function deriveOnboardingGitHubConnection(
  input: OnboardingGitHubConnectionInput
): OnboardingGitHubConnection {
  const gateConnected = resolveGitHubGateConnected({
    authSettled: input.authSettled,
    authenticated: input.authenticated,
    status: input.status,
  });
  if (gateConnected === true) {
    return {
      source: OnboardingGitHubConnectionSource.Grant,
      status: "connected",
    };
  }
  if (isGitHubSignInSufficient(input, gateConnected)) {
    return {
      source: OnboardingGitHubConnectionSource.AccountProvider,
      status: "connected",
    };
  }
  if (gateConnected === undefined) {
    return UNKNOWN_GITHUB_CONNECTION;
  }
  return disconnectedConnection(input.authenticated, input.status);
}

export function resolveOnboardingGitHubContext(
  input: OnboardingGitHubConnectionInput
): Pick<OnboardingContext, "accountProvider" | "githubConnected"> {
  return {
    accountProvider: parseAccountProvider(input.accountProvider),
    githubConnected:
      deriveOnboardingGitHubConnection(input).status === "connected",
  };
}

function isGitHubSignInSufficient(
  input: OnboardingGitHubConnectionInput,
  gateConnected: boolean | undefined
): boolean {
  if (
    input.authSettled === false ||
    parseAccountProvider(input.accountProvider) !== AccountProvider.GitHub
  ) {
    return false;
  }
  if (gateConnected === undefined) {
    return true;
  }
  return input.authenticated && isLegacyGitHubInstallationStatus(input.status);
}

export function deriveGuidedOnboardingGitHubConnection({
  context,
  host,
  status,
}: {
  context: ServerOnboardingContext | null | undefined;
  host: OnboardingHost;
  status: GitHubIntegrationStatus | null | undefined;
}): OnboardingGitHubConnection {
  const authenticated = context?.accountStatus === AccountStatus.Established;
  if (context?.githubConnected === true) {
    return {
      source: OnboardingGitHubConnectionSource.Grant,
      status: "connected",
    };
  }
  if (
    host === OnboardingHost.Web &&
    context?.githubDataConnectionStatusMeasured === true &&
    context.githubConnected === false
  ) {
    return disconnectedConnection(authenticated, status);
  }
  return deriveOnboardingGitHubConnection({
    accountProvider: context?.accountProvider,
    authenticated,
    status,
  });
}

function disconnectedConnection(
  authenticated: boolean,
  status: GitHubIntegrationStatus | null | undefined
): OnboardingGitHubConnection {
  return {
    action: resolveGitHubConnectPromptAction(
      resolveGitHubConnectAction({ authenticated, status })
    ),
    status: "disconnected",
  };
}
