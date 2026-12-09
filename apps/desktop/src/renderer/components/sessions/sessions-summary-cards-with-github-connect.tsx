import { SessionsSummaryCards } from "@repo/app/agents/components/sessions/sessions-summary-cards";
import {
  resolveGitHubConnectAction,
  resolveGitHubGateConnected,
} from "@repo/app/github/lib/github-connect-action";
import type { ComponentProps } from "react";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import { isDesktopAuthSettled } from "../../shared-agent-sessions/desktop-auth-signed-out";
import { DesktopConnectStatus } from "../../shared-branches/desktop-connect-status";
import { useDesktopGitHubIntegrationStatus } from "../../shared-branches/desktop-github-integration-status";
import {
  DesktopGitHubConnectState,
  useDesktopGitHubConnect,
} from "../branches/use-desktop-github-connect";

export function SessionsSummaryCardsWithGitHubConnect(
  props: ComponentProps<typeof SessionsSummaryCards>
) {
  const { connectState, githubConnect, githubConnected } =
    useDesktopSessionsGitHubConnectGate(props.authenticated ?? true);
  return (
    <>
      <DesktopSessionsConnectOutcome state={connectState} />
      <SessionsSummaryCards
        {...props}
        githubConnect={githubConnect}
        githubConnected={githubConnected}
      />
    </>
  );
}

export function useDesktopSessionsGitHubConnectGate(authenticated: boolean): {
  connectState: DesktopGitHubConnectState;
  githubConnect: ReturnType<typeof useDesktopGitHubConnect>["connectTarget"];
  githubConnected: boolean | undefined;
} {
  const status = useDesktopGitHubIntegrationStatus();
  const { state: authState } = useDesktopAuth();
  const authSettled = isDesktopAuthSettled(authState.status);
  const { connectState, connectTarget } = useDesktopGitHubConnect({
    connectAction: resolveGitHubConnectAction({ authenticated, status }),
    returnTo: "/sessions",
  });
  return {
    connectState,
    githubConnect: connectTarget,
    githubConnected: resolveGitHubGateConnected({
      authSettled,
      authenticated,
      status,
    }),
  };
}

export function DesktopSessionsConnectOutcome({
  state,
}: {
  state: DesktopGitHubConnectState;
}) {
  if (state === DesktopGitHubConnectState.Idle) {
    return null;
  }
  return (
    <div className="px-4 pb-3">
      <DesktopConnectStatus state={state} variant="list" />
    </div>
  );
}
