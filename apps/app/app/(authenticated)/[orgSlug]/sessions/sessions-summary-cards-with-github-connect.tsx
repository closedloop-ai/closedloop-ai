"use client";

import { SessionsSummaryCards } from "@repo/app/agents/components/sessions/sessions-summary-cards";
import { useGitHubConnectHrefTarget } from "@repo/app/github/hooks/use-github-connect-action";
import { useGitHubIntegrationStatus } from "@repo/app/github/hooks/use-github-integration";
import { resolveGitHubGateConnected } from "@repo/app/github/lib/github-connect-action";
import type { ComponentProps } from "react";
import { useGitHubAuthorizeHref } from "@/hooks/use-github-authorize-href";
import { useOrgSlug } from "@/hooks/use-org-slug";

export function SessionsSummaryCardsWithGitHubConnect(
  props: ComponentProps<typeof SessionsSummaryCards>
) {
  const githubGate = useSessionsGitHubConnectGate();
  return <SessionsSummaryCards {...props} {...githubGate} />;
}

export function useSessionsGitHubConnectGate(): Pick<
  ComponentProps<typeof SessionsSummaryCards>,
  "githubConnect" | "githubConnected"
> {
  const orgSlug = useOrgSlug();
  const status = useGitHubIntegrationStatus();
  const href = useGitHubAuthorizeHref({ returnTo: `/${orgSlug}/sessions` });
  const githubConnect = useGitHubConnectHrefTarget({
    authenticated: true,
    href,
  });
  return {
    githubConnect,
    githubConnected: resolveGitHubGateConnected({
      authenticated: true,
      status: status.data,
    }),
  };
}
