import type { ReactNode } from "react";
import {
  type DesktopAuthState,
  DesktopAuthStatus,
} from "../../shared/contracts";
import { DesktopAuthProvider } from "../shared-agent-sessions/desktop-auth-provider";
import { DesktopSessionExpiredBanner } from "./desktop-session-expired-banner";

const meta = {
  title: "Composites v1.0/Desktop Shell/Desktop Session Expired Banner",
  tags: ["deprecated"],
  component: DesktopSessionExpiredBanner,
  parameters: {
    layout: "fullscreen",
  },
};

export default meta;

export const NeedsReauth = {
  render: () =>
    renderScenario({
      caption: "Refresh failed - the recovery prompt with its sign-in action.",
      state: {
        status: DesktopAuthStatus.RefreshFailed,
        userId: null,
        organizationId: null,
      },
    }),
};

export const Authenticated = {
  render: () =>
    renderScenario({
      caption: "Authenticated - no banner.",
      state: {
        status: DesktopAuthStatus.Authenticated,
        userId: "user_story",
        organizationId: "org_story",
      },
    }),
};

export const SignedOut = {
  render: () =>
    renderScenario({
      caption: "Signed out deliberately - no banner.",
      state: {
        status: DesktopAuthStatus.SignedOut,
        userId: null,
        organizationId: null,
      },
    }),
};

export const Loading = {
  render: () =>
    renderScenario({
      caption: "Auth state still loading - no banner.",
      state: {
        status: DesktopAuthStatus.Loading,
        userId: null,
        organizationId: null,
      },
    }),
};

type SessionExpiredScenario = {
  caption: string;
  state: DesktopAuthState;
};

function installDesktopAuthFixture(state: SessionExpiredScenario["state"]) {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      beginDesktopSignIn: () => new Promise(() => undefined),
      cancelDesktopSignIn: () => Promise.resolve(),
      getDesktopAuthState: () => Promise.resolve(state),
      signOutDesktop: () => Promise.resolve(),
    },
    writable: true,
  });
}

function renderScenario({ caption, state }: SessionExpiredScenario): ReactNode {
  installDesktopAuthFixture(state);
  return (
    <DesktopAuthProvider>
      <div className="flex flex-col">
        <DesktopSessionExpiredBanner />
        <p className="px-4 py-3 text-muted-foreground text-sm">{caption}</p>
      </div>
    </DesktopAuthProvider>
  );
}
