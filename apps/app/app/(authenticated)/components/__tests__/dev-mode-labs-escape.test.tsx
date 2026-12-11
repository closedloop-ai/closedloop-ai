import { LABS_NAV_SECTION_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { DEV_MODE_FLAG_KEY } from "@repo/api/src/types/dev-mode-flag";
import { DEV_MODE_ESCAPE_TARGET_PROPS } from "@repo/app/shared/feature-flags/dev-mode/dev-mode-escape-focus";
import {
  ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY,
  YOUR_TEAMS_NAV_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type React from "react";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { GlobalSidebar } from "../sidebar";

const LABS_SECTION_TITLE = "Labs";

const devModeStore = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { enabled: true };
  return {
    getSnapshot: () => state.enabled,
    reset: () => {
      state.enabled = true;
      listeners.clear();
    },
    set: (enabled: boolean) => {
      state.enabled = enabled;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

const enabledFlags = vi.hoisted(() => new Set<string>());

vi.mock("@repo/app/shared/feature-flags/dev-mode/dev-mode-provider", () => ({
  useDevMode: () => ({
    isDevModeAvailable: true,
    isDevModeEnabled: useSyncExternalStore(
      devModeStore.subscribe,
      devModeStore.getSnapshot,
      devModeStore.getSnapshot
    ),
    setDevModeEnabled: (enabled: boolean) => devModeStore.set(enabled),
  }),
}));

vi.mock("@repo/analytics/client", () => ({
  postHogFeatureFlagsEnabled: false,
  useFeatureFlagsLoaded: () => true,
  usePostHogDistinctId: () => undefined,
  useFeatureFlag: (flag: string) => {
    const devModeOn = useSyncExternalStore(
      devModeStore.subscribe,
      devModeStore.getSnapshot,
      devModeStore.getSnapshot
    );
    const suppressed = devModeOn ? false : flag !== DEV_MODE_FLAG_KEY;
    return {
      enabled: suppressed ? false : enabledFlags.has(flag),
      key: flag,
      payload: undefined,
      variant: undefined,
    };
  },
}));

vi.mock("@repo/auth/client", () => ({
  useAuth: () => ({ isSignedIn: true }),
  useOrganization: () => ({
    isLoaded: true,
    membership: { role: "org:member" },
    organization: { id: "org-123", slug: "test-org" },
  }),
  useUser: () => ({ isLoaded: true, user: { id: "user-123" } }),
}));

const shellAuthSnapshot = {
  getToken: () => Promise.resolve(null),
  isLoaded: true,
  orgId: "org-123" as string | null,
  userId: "user-1" as string | null,
};

vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => ({
  useAuthSnapshot: () => shellAuthSnapshot,
  useOptionalAuthSnapshot: () => shellAuthSnapshot,
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ clear: vi.fn() }),
}));

vi.mock("@repo/design-system/components/ui/sidebar", () => ({
  Sidebar: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar">{children}</div>
  ),
  SidebarContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-content">{children}</div>
  ),
  SidebarFooter: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-footer">{children}</div>
  ),
  SidebarGroup: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-group">{children}</div>
  ),
  SidebarGroupLabel: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-group-label">{children}</div>
  ),
  SidebarHeader: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-header">{children}</div>
  ),
  SidebarInset: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-inset">{children}</div>
  ),
  SidebarMenu: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-menu">{children}</div>
  ),
  SidebarMenuButton: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-menu-button">{children}</div>
  ),
  SidebarMenuItem: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-menu-item">{children}</div>
  ),
  SidebarNavLinkItem: ({
    href,
    title,
  }: {
    href?: string;
    title: React.ReactNode;
  }) => (
    <div data-testid="sidebar-nav-link-item">
      {href ? <a href={href}>{title}</a> : <span>{title}</span>}
    </div>
  ),
  SidebarSeparator: () => <div data-testid="sidebar-separator" />,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ orgSlug: "test-org" }),
  usePathname: () => "/test-org",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/environment", () => ({ appEnvironment: "local" }));
vi.mock("../search", () => ({ Search: () => <div>Search</div> }));
vi.mock("../sidebar-teams", () => ({
  SidebarTeams: () => <div data-testid="sidebar-teams">Teams</div>,
}));
vi.mock("../workspace-header", () => ({
  WorkspaceHeader: () => <div data-testid="workspace-header" />,
}));
vi.mock("../guided-onboarding-dialog-host", () => ({
  WebGuidedOnboardingDialogHost: () => null,
}));
vi.mock("../inbox-badge", () => ({ InboxBadge: () => null }));
vi.mock("@repo/app/agents/components/agents-nav-badge", () => ({
  AgentsNavBadge: () => null,
}));
vi.mock("@repo/app/onboarding/components/guided-getting-started-card", () => ({
  GuidedGettingStartedCard: () => null,
}));
vi.mock("@repo/app/organizations/components/invite-team-dialog", () => ({
  InviteTeamDialog: ({ trigger }: { trigger?: React.ReactNode }) => (
    <div data-testid="invite-team-dialog">{trigger}</div>
  ),
}));

vi.mock("../account-menu", () => ({
  AccountMenu: () => (
    <button type="button" {...DEV_MODE_ESCAPE_TARGET_PROPS}>
      Account Menu
    </button>
  ),
}));

function renderSidebar() {
  render(
    <GlobalSidebar>
      <button type="button">Content action</button>
    </GlobalSidebar>,
    { wrapper: WebFeatureFlagProvider }
  );
}

function labsSection(): HTMLElement {
  const section = screen.getAllByTestId("sidebar-group").find(
    (candidate) =>
      within(candidate).queryByRole("button", {
        name: LABS_SECTION_TITLE,
      }) !== null
  );
  if (!section) {
    throw new Error("No Labs sidebar section was rendered");
  }
  return section;
}

function footer(): HTMLElement {
  return screen.getByTestId("sidebar-footer");
}

function devModeSwitch(scope: HTMLElement): HTMLElement {
  return within(scope).getByRole("switch", { name: "Dev mode" });
}

function queryDevModeSwitch(scope: HTMLElement): HTMLElement | null {
  return within(scope).queryByRole("switch", { name: "Dev mode" });
}

beforeEach(() => {
  devModeStore.reset();
  enabledFlags.clear();
  enabledFlags.add(LABS_NAV_SECTION_FEATURE_FLAG_KEY);
  enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
  globalThis.localStorage.clear();
});

afterEach(cleanup);

describe("PR #6961 — the workspace tree keeps a way back out of the customer view", () => {
  test("turning dev mode off from Labs leaves a footer switch that turns it back on", () => {
    renderSidebar();

    expect(devModeSwitch(labsSection())).toBeInTheDocument();
    expect(queryDevModeSwitch(footer())).toBeNull();

    fireEvent.click(devModeSwitch(labsSection()));

    expect(
      screen.queryByRole("button", { name: LABS_SECTION_TITLE })
    ).toBeNull();
    const fallback = devModeSwitch(footer());
    expect(fallback).toHaveAttribute("aria-checked", "false");

    fireEvent.click(fallback);

    expect(devModeSwitch(labsSection())).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(queryDevModeSwitch(footer())).toBeNull();
    expect(screen.getAllByRole("switch", { name: "Dev mode" })).toHaveLength(1);
  });
});

describe("PR #6961 P2 — the transition hands orphaned focus to the durable escape target", () => {
  test("the off-transition focuses the footer fallback switch", async () => {
    renderSidebar();

    fireEvent.click(devModeSwitch(labsSection()));

    await waitFor(() => expect(devModeSwitch(footer())).toHaveFocus());
  });

  test("the on-transition focuses the switch back in Labs", async () => {
    devModeStore.set(false);
    renderSidebar();

    fireEvent.click(devModeSwitch(footer()));

    await waitFor(() => expect(devModeSwitch(labsSection())).toHaveFocus());
  });

  test("focus that survived the transition is never stolen", async () => {
    renderSidebar();
    const survivor = screen.getByRole("button", { name: "Content action" });
    survivor.focus();

    fireEvent.click(devModeSwitch(labsSection()));

    expect(devModeSwitch(footer())).toBeInTheDocument();
    await Promise.resolve();
    expect(survivor).toHaveFocus();
  });
});

describe("ISS-11248 — suppression hides Your Teams", () => {
  test("the customer view leaves Your Teams nowhere, and keeps the way back", () => {
    enabledFlags.add(YOUR_TEAMS_NAV_FEATURE_FLAG_KEY);
    renderSidebar();

    expect(screen.getByTestId("sidebar-teams")).toBeTruthy();
    expect(within(labsSection()).queryByTestId("sidebar-teams")).toBeNull();

    fireEvent.click(devModeSwitch(labsSection()));

    expect(
      screen.queryByRole("button", { name: LABS_SECTION_TITLE })
    ).toBeNull();
    expect(screen.queryByTestId("sidebar-teams")).toBeNull();
    expect(devModeSwitch(footer())).toHaveAttribute("aria-checked", "false");
  });
});
