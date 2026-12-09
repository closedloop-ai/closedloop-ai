"use client";

import {
  GitHubConnectAction,
  resolveGitHubConnectAction,
} from "../lib/github-connect-action";
import type { GitHubConnectTarget } from "../lib/github-connect-target";
import { useGitHubIntegrationStatus } from "./use-github-integration";

export function useGitHubConnectAction(
  authenticated: boolean,
  { enabled = true }: { enabled?: boolean } = {}
): GitHubConnectAction | null {
  const status = useGitHubIntegrationStatus({
    enabled: authenticated && enabled,
  });
  return resolveGitHubConnectAction({ status: status.data, authenticated });
}

export function useGitHubConnectActionTarget({
  authenticated,
  onConnect,
  action,
}: {
  authenticated: boolean;
  onConnect: () => void | Promise<void>;
  action?: GitHubConnectAction | null;
}): GitHubConnectTarget {
  const ownAction = useGitHubConnectAction(authenticated, {
    enabled: action === undefined,
  });
  const resolved = action === undefined ? ownAction : action;
  return { action: resolved ?? GitHubConnectAction.Connect, onConnect };
}

export function useGitHubConnectHrefTarget({
  authenticated,
  href,
}: {
  authenticated: boolean;
  href: string;
}): GitHubConnectTarget {
  const action = useGitHubConnectAction(authenticated);
  return { action: action ?? GitHubConnectAction.Connect, href };
}
