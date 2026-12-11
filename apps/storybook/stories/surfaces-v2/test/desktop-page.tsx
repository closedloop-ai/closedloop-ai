import { BranchBackLabel } from "@repo/app/branches/lib/branch-back-href";
import {
  SidebarInset,
  SidebarProvider,
} from "@repo/design-system/components/ui/sidebar";
import { type ReactNode, useEffect, useRef } from "react";
import { waitFor } from "storybook/test";
import { Sidebar } from "../../../../desktop/src/renderer/components/layout/Sidebar";
import { DESKTOP_LABS_NAV_SECTION_STORAGE_KEY } from "../../../../desktop/src/renderer/components/layout/sidebar-persistence";
import { Topbar } from "../../../../desktop/src/renderer/components/layout/Topbar";
import { InviteSpotlightProvider } from "../../../../desktop/src/renderer/components/onboarding/invite-spotlight";
import { DesktopFeatureFlagProvider } from "../../../../desktop/src/renderer/feature-flags/desktop-feature-flag-provider";
import { buildBreadcrumbs } from "../../../../desktop/src/renderer/navigation/breadcrumb-model";
import {
  NavSection,
  navSectionFor,
} from "../../../../desktop/src/renderer/navigation/nav-config";
import type { NavId } from "../../../../desktop/src/renderer/navigation/route-table";
import { useDesktopNavGates } from "../../../../desktop/src/renderer/navigation/use-nav-gates";
import { DesktopAuthProvider } from "../../../../desktop/src/renderer/shared-agent-sessions/desktop-auth-provider";
import { DesktopAuthStatus } from "../../../../desktop/src/shared/contracts";
import { DESKTOP_LABS_NAV_FEATURE_FLAG_KEY } from "../../../../desktop/src/shared/feature-flags-labs-detail";
import { expectActiveNavItem } from "../live-route";

export const DESKTOP_STORY_USER_ID = "user_test";
export const DESKTOP_STORY_ORGANIZATION_ID = "org_test";

const BASE_FLAGS: Record<string, boolean> = {
  [DESKTOP_LABS_NAV_FEATURE_FLAG_KEY]: true,
};

type Bridge = Record<string, unknown>;

function signedInBridge(flags: Record<string, boolean>): Bridge {
  return {
    getRuntimeStatus: () => Promise.resolve({ isPackaged: true }),
    getDesktopAuthState: () =>
      Promise.resolve({
        status: DesktopAuthStatus.Authenticated,
        userId: DESKTOP_STORY_USER_ID,
        organizationId: DESKTOP_STORY_ORGANIZATION_ID,
      }),
    getDesktopIdentity: () =>
      Promise.resolve({
        email: "dana@example.com",
        name: "Dana Reyes",
        organizationName: "ClosedLoop",
      }),
    getDesktopFeatureFlags: () =>
      Promise.resolve({
        userId: DESKTOP_STORY_USER_ID,
        resolved: true,
        flags: { ...BASE_FLAGS, ...flags },
      }),
  };
}

function pinOnline(): () => void {
  const own = Object.getOwnPropertyDescriptor(navigator, "onLine");
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    get: () => true,
  });
  return () => {
    if (own) {
      Object.defineProperty(navigator, "onLine", own);
    } else {
      Reflect.deleteProperty(navigator, "onLine");
    }
  };
}

function openLabsSection(): () => void {
  let previous: string | null = null;
  try {
    previous = localStorage.getItem(DESKTOP_LABS_NAV_SECTION_STORAGE_KEY);
    localStorage.setItem(DESKTOP_LABS_NAV_SECTION_STORAGE_KEY, "true");
  } catch {
    return () => undefined;
  }
  return () => {
    try {
      if (previous === null) {
        localStorage.removeItem(DESKTOP_LABS_NAV_SECTION_STORAGE_KEY);
      } else {
        localStorage.setItem(DESKTOP_LABS_NAV_SECTION_STORAGE_KEY, previous);
      }
    } catch {}
  };
}

function installBridge(bridge: Bridge): () => void {
  const original = Object.getOwnPropertyDescriptor(window, "desktopApi");
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: bridge,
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

function DesktopFrame({
  navId,
  sidebarOpen,
  children,
}: {
  navId: NavId;
  sidebarOpen: boolean;
  children: ReactNode;
}) {
  const { hiddenNavIds } = useDesktopNavGates();
  const breadcrumbs = buildBreadcrumbs({
    detailSessionId: null,
    detailBranchId: null,
    detailAgentSlug: null,
    detailTitle: null,
    detailTitleSettled: false,
    navId,
    sessionsListHref: "/sessions",
    branchBackHref: "/branches",
    branchBackLabel: BranchBackLabel.Branches,
    agentsListHref: "/agents",
  });
  return (
    <SidebarProvider
      className="h-screen overflow-hidden bg-[var(--background)] text-[var(--foreground)]"
      defaultOpen={sidebarOpen}
    >
      {/* As `App.tsx` mounts it: inside the sidebar provider, around the
          sidebar and the inset. It withholds unless the bridge answers a
          recorded sync consent, so only a story that stubs one sees it. */}
      <InviteSpotlightProvider>
        <Sidebar activeNav={navId} hiddenNavIds={hiddenNavIds} />
        <SidebarInset className="min-w-0 overflow-hidden">
          <Topbar breadcrumbs={breadcrumbs} />
          <div
            className="flex-1 overflow-auto"
            data-testid="desktop-content-viewport"
          >
            {children}
          </div>
        </SidebarInset>
      </InviteSpotlightProvider>
    </SidebarProvider>
  );
}

/**
 * `navId` is the page's desktop destination; `flags` adds desktop flag
 * assignments; `bridge` adds the preload methods the page reads;
 * `sidebarOpen` false starts the sidebar collapsed, as a user who collapsed it
 * last run would see it.
 */
export function DesktopPage({
  navId,
  flags = {},
  bridge = {},
  sidebarOpen = true,
  children,
}: {
  navId: NavId;
  flags?: Record<string, boolean>;
  bridge?: Bridge;
  sidebarOpen?: boolean;
  children: ReactNode;
}) {
  const restore = useRef<(() => void) | null>(null);
  if (restore.current === null) {
    const restoreBridge = installBridge({
      ...signedInBridge(flags),
      ...bridge,
    });
    const restoreLabs =
      navSectionFor(navId) === NavSection.Labs
        ? openLabsSection()
        : () => undefined;
    const restoreOnline = pinOnline();
    restore.current = () => {
      restoreOnline();
      restoreLabs();
      restoreBridge();
    };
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
        <DesktopFrame navId={navId} sidebarOpen={sidebarOpen}>
          {children}
        </DesktopFrame>
      </DesktopFeatureFlagProvider>
    </DesktopAuthProvider>
  );
}

export async function expectActiveDesktopNavItem(
  canvasElement: HTMLElement,
  name: string
) {
  await waitFor(() => expectActiveNavItem(canvasElement, name), {
    timeout: 5000,
  });
}
