import { useBranchesQueryContext } from "@repo/app/branches/data-source/provider";
import { branchesKeys } from "@repo/app/branches/hooks/use-branches";
import {
  useGitHubConnectAction,
  useGitHubConnectActionTarget,
} from "@repo/app/github/hooks/use-github-connect-action";
import { githubKeys } from "@repo/app/github/hooks/use-github-integration";
import type { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import type {
  DesktopBrowserSignInResult,
  GitHubConnectOpenRequest,
} from "../../types/desktop-api";

export const DesktopGitHubConnectState = {
  Idle: "idle",
  Pending: "pending",
  Opened: "opened",
  SignInRequired: "sign_in_required",
  Failed: "failed",
} as const;
export type DesktopGitHubConnectState =
  (typeof DesktopGitHubConnectState)[keyof typeof DesktopGitHubConnectState];

export type UseDesktopGitHubConnectOptions = {
  returnTo: string;
  invalidateQueryKeys?: readonly (readonly unknown[])[];
  connectAction?: GitHubConnectAction | null;
  returnToDesktop?: boolean;
};

export function useDesktopGitHubConnect(
  options: string | UseDesktopGitHubConnectOptions
): {
  connectState: DesktopGitHubConnectState;
  connectGitHub: () => Promise<void>;
  connectTarget: GitHubConnectTarget;
  connectAction: GitHubConnectAction | null;
} {
  const { returnTo, invalidateQueryKeys, connectAction, returnToDesktop } =
    typeof options === "string" ? { returnTo: options } : options;
  const auth = useDesktopAuth();
  const queryClient = useQueryClient();
  const { queryClient: branchesQueryClient } = useBranchesQueryContext();
  const [connectState, setConnectState] = useState<DesktopGitHubConnectState>(
    DesktopGitHubConnectState.Idle
  );
  const [signedOut, setSignedOut] = useState(
    auth.state.status !== "authenticated"
  );
  const nowSignedOut = auth.state.status !== "authenticated";
  if (signedOut !== nowSignedOut) {
    setSignedOut(nowSignedOut);
    if (nowSignedOut) {
      setConnectState(DesktopGitHubConnectState.Idle);
    }
  }

  const connectGitHub = useCallback(async () => {
    setConnectState(DesktopGitHubConnectState.Pending);
    if (auth.state.status !== "authenticated") {
      let signIn: DesktopBrowserSignInResult | null = null;
      try {
        signIn = await auth.beginSignIn(undefined, undefined, undefined, {
          confirmAccount: true,
        });
      } catch {
        signIn = null;
      }
      if (!signIn?.ok) {
        setConnectState(
          signIn?.reason === "declined"
            ? DesktopGitHubConnectState.Idle
            : DesktopGitHubConnectState.SignInRequired
        );
        return;
      }
    }
    try {
      const result = await window.desktopApi.openGitHubConnect(
        githubConnectOpenRequest(returnTo, returnToDesktop)
      );
      if (!result.ok) {
        setConnectState(DesktopGitHubConnectState.Failed);
        return;
      }
    } catch {
      setConnectState(DesktopGitHubConnectState.Failed);
      return;
    }
    queryClient
      .invalidateQueries({ queryKey: githubKeys.all })
      .catch(() => undefined);
    branchesQueryClient
      .invalidateQueries({ queryKey: branchesKeys.all })
      .catch(() => undefined);
    for (const queryKey of invalidateQueryKeys ?? []) {
      queryClient.invalidateQueries({ queryKey }).catch(() => undefined);
    }
    setConnectState(DesktopGitHubConnectState.Opened);
  }, [
    auth,
    branchesQueryClient,
    invalidateQueryKeys,
    queryClient,
    returnTo,
    returnToDesktop,
  ]);

  const authenticated = auth.state.status === "authenticated";
  const ownAction = useGitHubConnectAction(authenticated, {
    enabled: connectAction === undefined,
  });
  const resolvedAction =
    connectAction === undefined ? ownAction : connectAction;
  const connectTarget = useGitHubConnectActionTarget({
    action: resolvedAction,
    authenticated,
    onConnect: connectGitHub,
  });

  return {
    connectState,
    connectGitHub,
    connectTarget,
    connectAction: resolvedAction,
  };
}

function githubConnectOpenRequest(
  returnTo: string,
  returnToDesktop: boolean | undefined
): GitHubConnectOpenRequest {
  return returnToDesktop === true
    ? { returnTo, returnToDesktop }
    : { returnTo };
}
