import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
import { type ReactNode, useEffect, useRef } from "react";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { DesktopFeatureFlagProvider } from "../../feature-flags/desktop-feature-flag-provider";
import { NavId } from "../../navigation/route-table";
import { DesktopAuthProvider } from "../../shared-agent-sessions/desktop-auth-provider";
import { assertTextAbsent, waitForText } from "../story-text-assertions";
import { Sidebar } from "./Sidebar";

const meta = {
  title: "Composites v1.0/Desktop Shell/Sidebar Account Footer",
  tags: ["deprecated"],
  component: Sidebar,
  parameters: { layout: "fullscreen" },
};

export default meta;

export const Guest = {
  render: () => stage({ signedIn: false }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await waitForText(canvasElement, GUEST_LABEL);
    assertTextAbsent(canvasElement, ORG_NAME);
    assertTextAbsent(canvasElement, ACCOUNT_FALLBACK);
  },
};

export const SignedIn = {
  render: () => stage({ signedIn: true }),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await waitForText(canvasElement, ORG_NAME);
    assertTextAbsent(canvasElement, GUEST_LABEL);
  },
};

const GUEST_LABEL = "Guest";
const ORG_NAME = "Northwind Engineering";
const ACCOUNT_FALLBACK = "Account";

type Fixture = { signedIn: boolean };

function installBridge({ signedIn }: Fixture): () => void {
  const original = Object.getOwnPropertyDescriptor(window, "desktopApi");
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getRuntimeStatus: () => Promise.resolve({ isPackaged: false }),
      getDesktopAuthState: () =>
        Promise.resolve(
          signedIn
            ? {
                status: DesktopAuthStatus.Authenticated,
                userId: "user_story",
                organizationId: "org_story",
              }
            : {
                status: DesktopAuthStatus.SignedOut,
                userId: null,
                organizationId: null,
              }
        ),
      getDesktopIdentity: () =>
        Promise.resolve(
          signedIn
            ? {
                email: "ada@northwind.dev",
                name: "Ada Lovelace",
                organizationName: "Northwind Engineering",
              }
            : null
        ),
    },
    writable: true,
  });
  return () => {
    if (original) {
      Object.defineProperty(window, "desktopApi", original);
      return;
    }
    Reflect.deleteProperty(window, "desktopApi");
  };
}

function stage(fixture: Fixture): ReactNode {
  return <SidebarFooterStage fixture={fixture} />;
}

function SidebarFooterStage({ fixture }: { fixture: Fixture }) {
  const restore = useRef<(() => void) | null>(null);
  if (restore.current === null) {
    restore.current = installBridge(fixture);
  }
  useEffect(
    () => () => {
      restore.current?.();
      restore.current = null;
    },
    []
  );

  return (
    <DesktopAuthProvider>
      <DesktopFeatureFlagProvider>
        <SidebarProvider>
          <Sidebar activeNav={NavId.Sessions} />
        </SidebarProvider>
      </DesktopFeatureFlagProvider>
    </DesktopAuthProvider>
  );
}
