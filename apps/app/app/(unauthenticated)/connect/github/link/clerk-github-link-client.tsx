"use client";

import { DesktopSignInProvider } from "@repo/api/src/types/desktop-authorize-url";
import type {
  ConnectGitHubResponse,
  GitHubClerkLinkClientFailureReport,
  GitHubClerkLinkSyncResponse,
} from "@repo/api/src/types/github";
import {
  GitHubAccessDenialReason as GitHubAccessDenialReasonValue,
  GitHubClerkLinkClientFailureStage,
} from "@repo/api/src/types/github";
import {
  GITHUB_CLERK_OAUTH_SCOPES,
  GITHUB_CLERK_RELINK_ATTEMPTED_PARAM,
} from "@repo/api/src/types/github-clerk-link";
import { GitHubConnectReturnStatus } from "@repo/api/src/types/github-status";
import { githubKeys } from "@repo/app/github/hooks/use-github-integration";
import { AuthTransitionPanel } from "@repo/app/onboarding/components/auth-transition-panel";
import { DEFAULT_API_TIMEOUT_MS } from "@repo/app/shared/api/api-timeout";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { CLERK_OAUTH_STRATEGY } from "@repo/app/shared/lib/clerk-oauth-strategy";
import { useClerk, useReverification, useUser } from "@repo/auth/client";
import { Button } from "@repo/design-system/components/ui/button";
import { Link } from "@repo/navigation/link";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { getCanonicalBranchViewReturnPath } from "@/app/api/integrations/github/github-return-path";
import {
  AUTH_TRANSITION_TIMEOUT_MS,
  buildSignInFallbackHref,
} from "@/lib/github-connect-redirect";
import { reportClientFailure } from "../report-client-failure";
import {
  ClerkLinkVerificationError,
  classifyLinkThrow,
} from "./clerk-error-classification";
import {
  GENERIC_FAILURE_DESCRIPTION,
  LINK_FAILURE_DESCRIPTION,
  PendingLeg,
  PREFLIGHT_TIMEOUT_DESCRIPTION,
  REQUEST_UNANSWERED_DESCRIPTION,
  RESUME_CLAIM_FAILURE_DESCRIPTION,
  STILL_CONNECTING_DESCRIPTION,
} from "./link-failure-copy";

type ClerkGitHubLinkClientProps = {
  readonly returnToPath: string;
  readonly resumePath: string;
  readonly resumeInstallationId: string | null;
};

const LinkFlowPhase = {
  Preflight: "preflight",
  InFlight: "in_flight",
  Stalled: "stalled",
  SignInRequired: "sign_in_required",
  Failed: "failed",
} as const;

type LinkFlow =
  | { readonly phase: typeof LinkFlowPhase.Preflight }
  | {
      readonly phase: typeof LinkFlowPhase.InFlight;
      readonly leg: PendingLeg;
    }
  | {
      readonly phase: typeof LinkFlowPhase.Stalled;
      readonly leg: PendingLeg;
    }
  | { readonly phase: typeof LinkFlowPhase.SignInRequired }
  | {
      readonly phase: typeof LinkFlowPhase.Failed;
      readonly description: string;
    };

const PREFLIGHT_FLOW: LinkFlow = { phase: LinkFlowPhase.Preflight };
const SIGN_IN_REQUIRED_FLOW: LinkFlow = {
  phase: LinkFlowPhase.SignInRequired,
};
const PREFLIGHT_TIMEOUT_FLOW: LinkFlow = {
  phase: LinkFlowPhase.Failed,
  description: PREFLIGHT_TIMEOUT_DESCRIPTION,
};

const IN_FLIGHT_FLOW: Record<PendingLeg, LinkFlow> = {
  [PendingLeg.GitHub]: {
    phase: LinkFlowPhase.InFlight,
    leg: PendingLeg.GitHub,
  },
  [PendingLeg.ServerSync]: {
    phase: LinkFlowPhase.InFlight,
    leg: PendingLeg.ServerSync,
  },
};
const STALLED_FLOW: Record<PendingLeg, LinkFlow> = {
  [PendingLeg.GitHub]: { phase: LinkFlowPhase.Stalled, leg: PendingLeg.GitHub },
  [PendingLeg.ServerSync]: {
    phase: LinkFlowPhase.Stalled,
    leg: PendingLeg.ServerSync,
  },
};
const REQUEST_UNANSWERED_FLOW: Record<PendingLeg, LinkFlow> = {
  [PendingLeg.GitHub]: {
    phase: LinkFlowPhase.Failed,
    description: REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.GitHub],
  },
  [PendingLeg.ServerSync]: {
    phase: LinkFlowPhase.Failed,
    description: REQUEST_UNANSWERED_DESCRIPTION[PendingLeg.ServerSync],
  },
};

export function ClerkGitHubLinkClient({
  resumeInstallationId,
  returnToPath,
  resumePath,
}: ClerkGitHubLinkClientProps) {
  const { isLoaded, user } = useUser();
  const clerk = useClerk();
  const createExternalAccountReverified = useReverification(
    (
      target: NonNullable<typeof user>,
      params: Parameters<NonNullable<typeof user>["createExternalAccount"]>[0]
    ) => target.createExternalAccount(params)
  );
  const destroyExternalAccountReverified = useReverification(
    (account: NonNullable<typeof user>["externalAccounts"][number]) =>
      account.destroy()
  );
  const reauthorizeExternalAccountReverified = useReverification(
    (
      account: NonNullable<typeof user>["externalAccounts"][number],
      params: Parameters<
        NonNullable<typeof user>["externalAccounts"][number]["reauthorize"]
      >[0]
    ) => account.reauthorize(params)
  );
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const [flow, setFlow] = useState<LinkFlow>(PREFLIGHT_FLOW);
  const startedRef = useRef(false);
  const retryAttemptRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      setFlow((previous) => {
        if (previous.phase === LinkFlowPhase.Preflight) {
          return PREFLIGHT_TIMEOUT_FLOW;
        }
        if (previous.phase === LinkFlowPhase.InFlight) {
          return STALLED_FLOW[previous.leg];
        }
        return previous;
      });
    }, AUTH_TRANSITION_TIMEOUT_MS);
    return () => clearTimeout(timeoutId);
  }, []);

  const pendingLeg =
    flow.phase === LinkFlowPhase.InFlight ||
    flow.phase === LinkFlowPhase.Stalled
      ? flow.leg
      : null;
  useEffect(() => {
    if (!pendingLeg) {
      return;
    }
    const timeoutId = setTimeout(() => {
      attemptRef.current += 1;
      setFlow(REQUEST_UNANSWERED_FLOW[pendingLeg]);
    }, DEFAULT_API_TIMEOUT_MS);
    return () => clearTimeout(timeoutId);
  }, [pendingLeg]);

  useEffect(() => {
    if (
      !isLoaded ||
      startedRef.current ||
      flow.phase !== LinkFlowPhase.Preflight
    ) {
      return;
    }
    startedRef.current = true;

    if (!user) {
      setFlow(SIGN_IN_REQUIRED_FLOW);
      return;
    }

    const existingGitHubAccount = user.externalAccounts.find(
      (account) => account.provider === "github"
    );
    const leg =
      existingGitHubAccount?.verification?.status === "verified"
        ? PendingLeg.ServerSync
        : PendingLeg.GitHub;

    setFlow(IN_FLIGHT_FLOW[leg]);
    const attempt = attemptRef.current;
    const isCurrentAttempt = () =>
      mountedRef.current && attemptRef.current === attempt;
    const navigateIfCurrent = (href: string) => {
      if (isCurrentAttempt()) {
        window.location.assign(href);
      }
    };

    const fail = (description: string) => {
      if (!isCurrentAttempt()) {
        return;
      }
      setFlow({ phase: LinkFlowPhase.Failed, description });
    };

    const failAndReport = (
      description: string,
      report: GitHubClerkLinkClientFailureReport
    ) => {
      if (!isCurrentAttempt()) {
        return;
      }
      fail(description);
      reportClientFailure(apiClient, report);
    };

    const finishLink = async (
      verifiedAccount: (typeof user.externalAccounts)[number],
      resolvedReturnToPath: string
    ) => {
      const relinkAttempted = new URLSearchParams(window.location.search).has(
        GITHUB_CLERK_RELINK_ATTEMPTED_PARAM
      );
      const result = await apiClient.post<GitHubClerkLinkSyncResponse>(
        buildLinkRequestPath(relinkAttempted),
        {}
      );
      if (result.linked) {
        const linkedFailure = await completeLinkedFlow({
          apiClient,
          navigate: navigateIfCurrent,
          queryClient,
          resumeInstallationId,
          returnToPath: resolvedReturnToPath,
        });
        if (linkedFailure) {
          fail(linkedFailure);
        }
        return;
      }
      if (
        result.reason === GitHubAccessDenialReasonValue.InsufficientScope &&
        !relinkAttempted
      ) {
        const relinkReturn = new URL(window.location.href);
        relinkReturn.searchParams.set(GITHUB_CLERK_RELINK_ATTEMPTED_PARAM, "1");
        const reauthorized = await reauthorizeExternalAccountReverified(
          verifiedAccount,
          {
            additionalScopes: [...GITHUB_CLERK_OAUTH_SCOPES],
            redirectUrl: relinkReturn.toString(),
          }
        );
        const reauthorizeUrl =
          reauthorized.verification?.externalVerificationRedirectURL;
        if (reauthorizeUrl) {
          navigateIfCurrent(reauthorizeUrl.href);
          return;
        }
        failAndReport(
          LINK_FAILURE_DESCRIPTION[
            GitHubAccessDenialReasonValue.InsufficientScope
          ],
          { stage: GitHubClerkLinkClientFailureStage.ReauthorizeNoConsentUrl }
        );
        return;
      }
      if (result.reason) {
        fail(LINK_FAILURE_DESCRIPTION[result.reason]);
        return;
      }
      failAndReport(GENERIC_FAILURE_DESCRIPTION, {
        stage: GitHubClerkLinkClientFailureStage.SyncNoReason,
      });
    };

    const startLink = async () => {
      const existing = existingGitHubAccount;
      if (existing && existing.verification?.status === "verified") {
        const resolvedReturnToPath = await resolveLinkReturnPath(
          clerk,
          user,
          returnToPath,
          isCurrentAttempt
        );
        if (isCurrentAttempt()) {
          await finishLink(existing, resolvedReturnToPath);
        }
        return;
      }
      if (existing?.verification?.error) {
        throw new ClerkLinkVerificationError(existing.verification.error);
      }
      if (existing) {
        await destroyExternalAccountReverified(existing);
      }
      const created = await createExternalAccountReverified(user, {
        additionalScopes: [...GITHUB_CLERK_OAUTH_SCOPES],
        strategy: CLERK_OAUTH_STRATEGY[DesktopSignInProvider.GitHub],
        redirectUrl: window.location.href,
      });
      const verificationUrl =
        created.verification?.externalVerificationRedirectURL;
      if (!verificationUrl) {
        failAndReport(GENERIC_FAILURE_DESCRIPTION, {
          stage: GitHubClerkLinkClientFailureStage.HandoffNoRedirect,
        });
        return;
      }
      navigateIfCurrent(verificationUrl.href);
    };

    startLink().catch((error: unknown) => {
      const classified = classifyLinkThrow(error, leg);
      failAndReport(classified.description, classified.report);
    });
  }, [
    apiClient,
    clerk,
    createExternalAccountReverified,
    destroyExternalAccountReverified,
    reauthorizeExternalAccountReverified,
    flow.phase,
    isLoaded,
    queryClient,
    resumeInstallationId,
    returnToPath,
    user,
  ]);

  const retryLink = async () => {
    if (retryAttemptRef.current === attemptRef.current) {
      return;
    }
    const attempt = ++attemptRef.current;
    retryAttemptRef.current = attempt;
    const isCurrentAttempt = () =>
      mountedRef.current && attemptRef.current === attempt;
    try {
      const failedAccount = user?.externalAccounts.find(
        (account) =>
          account.provider === "github" && account.verification?.error
      );
      if (failedAccount) {
        setFlow(IN_FLIGHT_FLOW[PendingLeg.GitHub]);
        await destroyExternalAccountReverified(failedAccount);
      }
      if (isCurrentAttempt()) {
        window.location.assign(buildRetryHref());
      }
    } catch (error: unknown) {
      if (isCurrentAttempt()) {
        const classified = classifyLinkThrow(error, PendingLeg.GitHub);
        setFlow({
          phase: LinkFlowPhase.Failed,
          description: classified.description,
        });
        reportClientFailure(apiClient, classified.report);
      }
    } finally {
      if (retryAttemptRef.current === attempt) {
        retryAttemptRef.current = null;
      }
    }
  };

  if (flow.phase === LinkFlowPhase.SignInRequired) {
    return (
      <AuthTransitionPanel
        action={
          <Button asChild className="w-full">
            <Link href={buildSignInFallbackHref(resumePath)}>
              Continue to sign in
            </Link>
          </Button>
        }
        description="Sign in to your Closedloop account first, then connect GitHub."
        provider={DesktopSignInProvider.GitHub}
        title="Sign in to connect GitHub"
      />
    );
  }

  if (flow.phase === LinkFlowPhase.Failed) {
    return (
      <AuthTransitionPanel
        action={
          <Button className="w-full" onClick={retryLink} type="button">
            Try again
          </Button>
        }
        description={flow.description}
        provider={DesktopSignInProvider.GitHub}
        title="We couldn't connect GitHub"
      />
    );
  }

  return (
    <AuthTransitionPanel
      busy
      description={
        flow.phase === LinkFlowPhase.Stalled
          ? STILL_CONNECTING_DESCRIPTION[flow.leg]
          : undefined
      }
      provider={DesktopSignInProvider.GitHub}
      title="Connecting your GitHub account"
    />
  );
}

async function completeLinkedFlow(input: {
  apiClient: ReturnType<typeof useApiClient>;
  navigate: (href: string) => void;
  queryClient: ReturnType<typeof useQueryClient>;
  resumeInstallationId: string | null;
  returnToPath: string;
}): Promise<string | null> {
  if (input.resumeInstallationId) {
    const claimed = await claimPendingInstallation(
      input.apiClient,
      input.resumeInstallationId
    );
    if (!claimed) {
      return RESUME_CLAIM_FAILURE_DESCRIPTION;
    }
  }
  await input.queryClient.invalidateQueries({ queryKey: githubKeys.all });
  const returnUrl = new URL(input.returnToPath, window.location.origin);
  returnUrl.searchParams.set("github", GitHubConnectReturnStatus.Connected);
  input.navigate(`${returnUrl.pathname}${returnUrl.search}`);
  return null;
}

async function claimPendingInstallation(
  apiClient: ReturnType<typeof useApiClient>,
  installationId: string
): Promise<boolean> {
  try {
    await apiClient.post<ConnectGitHubResponse>(
      "/integrations/github/connect",
      { installationId }
    );
    return true;
  } catch {
    return false;
  }
}

function buildRetryHref(): string {
  const retryUrl = new URL(window.location.href);
  retryUrl.searchParams.delete(GITHUB_CLERK_RELINK_ATTEMPTED_PARAM);
  return `${retryUrl.pathname}${retryUrl.search}`;
}

function buildLinkRequestPath(relinkAttempted: boolean): string {
  const marker = relinkAttempted
    ? `?${GITHUB_CLERK_RELINK_ATTEMPTED_PARAM}=1`
    : "";
  return `/integrations/github/clerk-link${marker}`;
}

async function activateSoleLinkOrganization(
  clerk: ReturnType<typeof useClerk>,
  user: NonNullable<ReturnType<typeof useUser>["user"]>,
  isCurrentAttempt: () => boolean
): Promise<string | null> {
  if (clerk.session?.lastActiveOrganizationId) {
    return null;
  }
  const memberships = await user.getOrganizationMemberships({ pageSize: 2 });
  if (
    !isCurrentAttempt() ||
    memberships.total_count !== 1 ||
    memberships.data.length !== 1
  ) {
    return null;
  }
  const organization = memberships.data[0].organization;
  await clerk.setActive({ organization: organization.id });
  return organization.slug;
}

async function resolveLinkReturnPath(
  clerk: ReturnType<typeof useClerk>,
  user: NonNullable<ReturnType<typeof useUser>["user"]>,
  returnToPath: string,
  isCurrentAttempt: () => boolean
): Promise<string> {
  const organizationSlug = await activateSoleLinkOrganization(
    clerk,
    user,
    isCurrentAttempt
  );
  if (!organizationSlug) {
    return returnToPath;
  }
  return (
    getCanonicalBranchViewReturnPath(
      new URLSearchParams(window.location.search).get("returnTo"),
      { orgSlug: organizationSlug }
    ) ?? returnToPath
  );
}
