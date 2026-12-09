import { SIDEBAR_SEARCH_FIRST_FLAG_KEY } from "@repo/api/src/types/sidebar-search-first-flag";
import {
  AGENTS_NAV_FEATURE_FLAG_KEY,
  ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY,
  INBOX_NAV_FEATURE_FLAG_KEY,
  MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY,
  YOUR_TEAMS_NAV_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import {
  MY_ARTIFACTS_NAV_LABEL,
  MY_ARTIFACTS_NAV_PATH,
} from "@repo/app/shared/lib/my-artifacts-nav";
import { ShellNavigationRouteId } from "@repo/app/shared/lib/shell-navigation-contract";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type React from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import {
  GlobalSidebar,
  LABS_MOVED_NAV_SECTION_STORAGE_KEY,
  LABS_NAV_SECTION_STORAGE_KEY,
} from "../sidebar";
import { primaryNavTitle } from "./primary-nav-title.test-helpers";

const LABS_SECTION_TITLE = "Labs";

const enabledFlags = new Set<string>();

const mockUseFeatureFlag = vi.fn((flag: string) => ({
  key: flag,
  enabled: enabledFlags.has(flag),
  variant: undefined,
  payload: undefined,
}));

const mockUseOrganization = vi.fn();
const mockUseParams = vi.fn();

const ALL_ITEM_FLAGS = [
  INBOX_NAV_FEATURE_FLAG_KEY,
  AGENTS_NAV_FEATURE_FLAG_KEY,
];

vi.mock("@repo/auth/client", () => ({
  CreateOrganization: () => null,
  useAuth: () => ({ isSignedIn: true }),
  useClerk: () => ({ signOut: vi.fn() }),
  useOrganization: () => mockUseOrganization(),
  useOrganizationList: () => ({ isLoaded: true, userMemberships: null }),
  useUser: () => ({
    isLoaded: true,
    user: {
      fullName: "Test User",
      imageUrl: null,
      primaryEmailAddress: { emailAddress: "test@example.com" },
    },
  }),
}));

vi.mock("@repo/app/desktop/hooks/use-electron-release", () => ({
  useLatestElectronRelease: () => ({
    data: null,
    isError: false,
    isPending: false,
  }),
}));

vi.mock(
  "@repo/app/settings/v2/components/workspace-menu/workspace-menu",
  () => ({
    WorkspaceMenu: () => <div data-testid="workspace-menu">Workspace</div>,
  })
);

vi.mock("@repo/analytics/client", () => ({
  postHogFeatureFlagsEnabled: false,
  useFeatureFlag: (flag: string) => mockUseFeatureFlag(flag),
  useFeatureFlagsLoaded: () => true,
  usePostHogDistinctId: () => undefined,
}));

const shellAuthSnapshot = {
  getToken: () => Promise.resolve(null),
  isLoaded: true,
  orgId: "org_a" as string | null,
  userId: "user_a" as string | null,
};

vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => ({
  useAuthSnapshot: () => shellAuthSnapshot,
  useOptionalAuthSnapshot: () => shellAuthSnapshot,
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ clear: vi.fn() }),
}));

vi.mock(
  "@/lib/workspace-menu-host/use-active-organization-record-name",
  () => ({
    useActiveOrganizationRecordName: () => null,
  })
);

vi.mock("@repo/design-system/components/ui/sidebar", () => ({
  Sidebar: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar">{children}</div>
  ),
  SidebarHeader: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-header">{children}</div>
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
  SidebarInset: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-inset">{children}</div>
  ),
  SidebarMenu: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-menu">{children}</div>
  ),
  SidebarGroupLabel: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-group-label">{children}</div>
  ),
  SidebarNavLinkItem: ({
    href,
    title,
    trailing,
  }: {
    href?: string;
    title: React.ReactNode;
    trailing?: React.ReactNode;
  }) => (
    <div data-testid="sidebar-nav-link-item">
      {href ? <a href={href}>{title}</a> : <span>{title}</span>}
      {trailing}
    </div>
  ),
  SidebarMenuButton: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-menu-button">{children}</div>
  ),
  SidebarMenuItem: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-menu-item">{children}</div>
  ),
  SidebarSeparator: () => <div data-testid="sidebar-separator" />,
}));

vi.mock("next/navigation", () => ({
  useParams: () => mockUseParams(),
  usePathname: vi.fn(() => "/test-org"),
  useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn() })),
  useSearchParams: vi.fn(() => new URLSearchParams()),
}));

vi.mock("@/lib/environment", () => ({ appEnvironment: "local" }));

vi.mock("../search", () => ({
  Search: () => <div data-testid="search">Search</div>,
}));

vi.mock("../sidebar-teams", () => ({
  SidebarTeams: () => <div data-testid="sidebar-teams">Teams</div>,
}));

vi.mock("../guided-onboarding-dialog-host", () => ({
  WebGuidedOnboardingDialogHost: () => null,
}));

vi.mock("../inbox-badge", () => ({
  InboxBadge: () => <span data-testid="inbox-badge" />,
}));

vi.mock("@repo/app/agents/components/agents-nav-badge", () => ({
  AgentsNavBadge: () => <span data-testid="agents-nav-badge" />,
}));

vi.mock("@repo/app/onboarding/components/guided-getting-started-card", () => ({
  GuidedGettingStartedCard: () => null,
}));

const mockSetDevModeEnabled = vi.fn();
const devModeState = {
  isDevModeAvailable: true,
  isDevModeEnabled: true,
  setDevModeEnabled: (enabled: boolean) => mockSetDevModeEnabled(enabled),
};

vi.mock("@repo/app/shared/feature-flags/dev-mode/dev-mode-provider", () => ({
  useDevMode: () => devModeState,
}));

vi.mock("@repo/app/organizations/components/invite-team-dialog", () => ({
  InviteTeamDialog: ({ trigger }: { trigger?: React.ReactNode }) => (
    <div data-testid="invite-team-dialog">{trigger}</div>
  ),
}));

function renderSidebar() {
  render(
    <GlobalSidebar>
      <div>Content</div>
    </GlobalSidebar>,
    { wrapper: WebFeatureFlagProvider }
  );
}

function sectionNamed(name: string): HTMLElement {
  const section = screen
    .getAllByTestId("sidebar-group")
    .find(
      (candidate) => within(candidate).queryByRole("button", { name }) !== null
    );
  if (!section) {
    throw new Error(`No sidebar section labelled "${name}" was rendered`);
  }
  return section;
}

function labsSection(): HTMLElement {
  return sectionNamed(LABS_SECTION_TITLE);
}

function signInAs(role: string) {
  mockUseOrganization.mockReturnValue({
    organization: { id: "org-123", slug: "test-org" },
    isLoaded: true,
    membership: { role },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  enabledFlags.clear();
  globalThis.localStorage.clear();
  mockUseParams.mockReturnValue({ orgSlug: "test-org" });
  signInAs("org:admin");
});

afterEach(cleanup);

describe("ISS-15209 — Search first", () => {
  test("AC-3 / AC-4: uses the independent cross-surface assignment key", () => {
    expect(SIDEBAR_SEARCH_FIRST_FLAG_KEY).toBe("sidebar-search-first");
  });

  test.each([false, true])(
    "AC-1 / AC-3 / AC-5: Search precedes Dashboard with Labs enabled %s",
    (labsEnabled) => {
      enabledFlags.add(SIDEBAR_SEARCH_FIRST_FLAG_KEY);
      if (labsEnabled) {
        enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
      }

      renderSidebar();

      const search = screen.getByTestId("search");
      const dashboard = screen.getByRole("link", { name: "Dashboard" });
      expect(screen.getAllByTestId("search")).toHaveLength(1);
      expect(search.compareDocumentPosition(dashboard)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      );
      if (labsEnabled) {
        expect(within(labsSection()).queryByTestId("search")).toBeNull();
        const labsToggle = within(labsSection()).getByRole("button", {
          name: LABS_SECTION_TITLE,
        });
        fireEvent.click(labsToggle);
      } else {
        expect(
          screen.queryByRole("button", { name: LABS_SECTION_TITLE })
        ).toBeNull();
      }

      expect(screen.getAllByTestId("search")).toHaveLength(1);
      expect(
        screen.getByRole("link", { name: "Dashboard" })
      ).toBeInTheDocument();
    }
  );

  test("AC-2 / AC-5: absent assignment keeps Search in Labs", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

    renderSidebar();

    expect(within(labsSection()).getByTestId("search")).toBeInTheDocument();
    expect(screen.getAllByTestId("search")).toHaveLength(1);
  });
});

describe("ISS-8759 — Search moves under Labs (AC3)", () => {
  test("renders Search inside the Labs section, and nowhere else, when Labs is on", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

    renderSidebar();

    expect(screen.getAllByTestId("search")).toHaveLength(1);
    expect(within(labsSection()).getByTestId("search")).toBeInTheDocument();
  });

  test("hides Search with the rows when the user collapses the Labs section", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

    renderSidebar();

    const labs = labsSection();
    expect(within(labs).getByTestId("search")).toBeInTheDocument();

    fireEvent.click(
      within(labs).getByRole("button", { name: LABS_SECTION_TITLE })
    );

    expect(within(labsSection()).queryByTestId("search")).toBeNull();
    expect(screen.queryByTestId("search")).toBeNull();
    expect(
      within(labsSection()).getByRole("button", { name: LABS_SECTION_TITLE })
    ).toBeInTheDocument();
  });
});

describe("ISS-8759 — what stays and what moves (AC1)", () => {
  test("keeps Dashboard, Sessions and Branches out of Labs", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

    renderSidebar();

    const labs = labsSection();
    for (const stayed of ["Dashboard", "Sessions", "Branches"]) {
      expect(screen.getByRole("link", { name: stayed })).toBeInTheDocument();
      expect(within(labs).queryByRole("link", { name: stayed })).toBeNull();
    }
    const artifacts = sectionNamed("Artifacts");
    expect(
      within(artifacts).getByRole("link", { name: "Sessions" })
    ).toBeInTheDocument();
    expect(
      within(artifacts).getByRole("link", { name: "Branches" })
    ).toBeInTheDocument();
  });

  test("keeps Documents and Issues in Artifacts, ahead of Sessions and Branches", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
    for (const flag of ALL_ITEM_FLAGS) {
      enabledFlags.add(flag);
    }

    renderSidebar();

    const labs = labsSection();
    const artifacts = sectionNamed("Artifacts");
    expect(
      within(artifacts)
        .getAllByRole("link")
        .map((link) => link.textContent)
    ).toEqual(["Documents", "Issues", "Sessions", "Branches", "Agents"]);
    for (const stayed of ["Documents", "Issues", "Agents"]) {
      expect(within(labs).queryByRole("link", { name: stayed })).toBeNull();
      expect(screen.getAllByRole("link", { name: stayed })).toHaveLength(1);
    }
  });
});

describe("ISS-8759 — reachability of the moved rows", () => {
  test("AC5 — a NON-ADMIN member sees Search inside Labs", () => {
    signInAs("org:member");
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
    for (const flag of ALL_ITEM_FLAGS) {
      enabledFlags.add(flag);
    }

    renderSidebar();

    const labs = labsSection();
    expect(within(labs).getByTestId("search")).toBeInTheDocument();
  });

  test.each([false, true])(
    "keeps Agents and its badge in Artifacts with Labs enabled %s",
    (labsEnabled) => {
      if (labsEnabled) {
        enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
      }
      enabledFlags.add(AGENTS_NAV_FEATURE_FLAG_KEY);

      renderSidebar();

      const artifacts = sectionNamed("Artifacts");
      expect(
        within(artifacts).getByRole("link", { name: "Agents" })
      ).toHaveAttribute("href", "/test-org/agents");
      expect(
        within(artifacts).getByTestId("agents-nav-badge")
      ).toBeInTheDocument();
      expect(screen.getAllByRole("link", { name: "Agents" })).toHaveLength(1);
      if (labsEnabled) {
        expect(
          within(labsSection()).queryByRole("link", {
            name: primaryNavTitle(ShellNavigationRouteId.Agents),
          })
        ).toBeNull();
      }
    }
  );

  test("keeps Agents' own per-item flag authoritative in Artifacts", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

    renderSidebar();

    expect(
      screen.queryByRole("link", {
        name: primaryNavTitle(ShellNavigationRouteId.Agents),
      })
    ).toBeNull();
    expect(screen.queryByTestId("agents-nav-badge")).toBeNull();
    expect(
      within(sectionNamed("Artifacts")).getByRole("link", { name: "Sessions" })
    ).toBeInTheDocument();
  });
});

describe("ISS-8759 — the moved Labs section persists under its own key", () => {
  function enableMovedShape() {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
    for (const flag of ALL_ITEM_FLAGS) {
      enabledFlags.add(flag);
    }
  }

  test("a pre-rollout collapsed Labs does not hide the moved controls", () => {
    globalThis.localStorage.setItem(LABS_NAV_SECTION_STORAGE_KEY, "false");
    enableMovedShape();

    renderSidebar();

    expect(within(labsSection()).getByTestId("search")).toBeInTheDocument();
  });

  test("collapsing the moved section leaves the pre-move preference untouched, so a rollback restores it", () => {
    enableMovedShape();

    renderSidebar();

    fireEvent.click(
      within(labsSection()).getByRole("button", { name: LABS_SECTION_TITLE })
    );

    expect(
      globalThis.localStorage.getItem(LABS_MOVED_NAV_SECTION_STORAGE_KEY)
    ).toBe("false");
    expect(
      globalThis.localStorage.getItem(LABS_NAV_SECTION_STORAGE_KEY)
    ).toBeNull();
  });
});

describe("ISS-9891 — the Labs section takes the dev-mode switch", () => {
  function footer(): HTMLElement {
    return screen.getByTestId("sidebar-footer");
  }

  function devModeSwitch(scope: HTMLElement) {
    return within(scope).queryByRole("switch", { name: "Dev mode" });
  }

  test("the switch renders under Labs and nowhere else when Labs is on", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

    renderSidebar();

    const labs = labsSection();
    expect(screen.getAllByRole("switch", { name: "Dev mode" })).toHaveLength(1);
    expect(devModeSwitch(labs)).toBeInTheDocument();
  });

  test("a rule marks where the destinations end and the controls begin", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

    renderSidebar();

    expect(
      within(labsSection()).getByTestId("sidebar-separator")
    ).toBeInTheDocument();
  });

  test("the moved dev-mode switch still operates the choice", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

    renderSidebar();

    const moved = within(labsSection()).getByRole("switch", {
      name: "Dev mode",
    });
    expect(moved).toHaveAttribute("aria-checked", "true");

    fireEvent.click(moved);

    expect(mockSetDevModeEnabled).toHaveBeenCalledWith(false);
  });

  test("when Labs is off, only the dev-mode switch keeps a fallback home", () => {
    renderSidebar();

    expect(devModeSwitch(footer())).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: LABS_SECTION_TITLE })
    ).toBeNull();
    expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
  });

  test("the moved controls share the section's fate when Labs is collapsed", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

    renderSidebar();

    const labs = labsSection();
    expect(devModeSwitch(labs)).toBeInTheDocument();

    fireEvent.click(
      within(labs).getByRole("button", { name: LABS_SECTION_TITLE })
    );

    expect(screen.queryByRole("switch", { name: "Dev mode" })).toBeNull();
    expect(
      within(labsSection()).getByRole("button", { name: LABS_SECTION_TITLE })
    ).toBeInTheDocument();
  });

  test("AC5 — a NON-ADMIN member gets the moved switch", () => {
    signInAs("org:member");
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

    renderSidebar();

    const labs = labsSection();
    expect(devModeSwitch(labs)).toBeInTheDocument();
  });
});

describe("ISS-13149 — Your Teams outside Labs", () => {
  function enableLabs() {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
  }

  test("renders nowhere with its key off, even with Labs on", () => {
    enableLabs();

    renderSidebar();

    expect(labsSection()).toBeInTheDocument();
    expect(screen.queryByTestId("sidebar-teams")).toBeNull();
  });

  test("renders once, outside Labs, with its key on and Labs on", () => {
    enableLabs();
    enabledFlags.add(YOUR_TEAMS_NAV_FEATURE_FLAG_KEY);

    renderSidebar();

    expect(screen.getAllByTestId("sidebar-teams")).toHaveLength(1);
    expect(within(labsSection()).queryByTestId("sidebar-teams")).toBeNull();
  });

  test("renders with its key on and every Labs key off", () => {
    enabledFlags.add(YOUR_TEAMS_NAV_FEATURE_FLAG_KEY);

    renderSidebar();

    expect(
      screen.queryByRole("button", { name: LABS_SECTION_TITLE })
    ).toBeNull();
    expect(screen.getByTestId("sidebar-teams")).toBeInTheDocument();
  });
});

describe("the menu key — the moved shape with and without the Labs menu", () => {
  test("applies the moved shape with no Labs menu while the menu key is off", () => {
    for (const flag of ALL_ITEM_FLAGS) {
      enabledFlags.add(flag);
    }

    renderSidebar();

    expect(
      screen.queryByRole("button", { name: LABS_SECTION_TITLE })
    ).toBeNull();
    expect(screen.queryByTestId("search")).toBeNull();
    expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-footer")).toBeInTheDocument();
  });

  test("renders the Labs menu with the moved controls when the menu key is on", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
    for (const flag of ALL_ITEM_FLAGS) {
      enabledFlags.add(flag);
    }

    renderSidebar();

    expect(within(labsSection()).getByTestId("search")).toBeInTheDocument();
  });

  test("keeps the dev-mode switch in the footer when the menu key is off", () => {
    renderSidebar();

    expect(
      screen.queryByRole("button", { name: LABS_SECTION_TITLE })
    ).toBeNull();
    expect(
      within(screen.getByTestId("sidebar-footer")).getByRole("switch", {
        name: "Dev mode",
      })
    ).toBeInTheDocument();
  });
});

describe("ISS-13525 — Inbox outside Labs behind its own flag", () => {
  function enableInboxPrerequisites() {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
    enabledFlags.add(INBOX_NAV_FEATURE_FLAG_KEY);
  }

  test("renders Inbox and its badge outside Labs when the key is on", () => {
    enableInboxPrerequisites();

    renderSidebar();

    expect(screen.getAllByRole("link", { name: "Inbox" })).toHaveLength(1);
    expect(screen.getByTestId("inbox-badge")).toBeInTheDocument();
    const labs = labsSection();
    expect(within(labs).queryByRole("link", { name: "Inbox" })).toBeNull();
    expect(within(labs).queryByTestId("inbox-badge")).toBeNull();
    expect(screen.getByRole("link", { name: "Inbox" })).toHaveAttribute(
      "href",
      "/test-org/inbox"
    );
  });

  test("renders no Inbox row or badge in the moved shape when the key is off", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

    renderSidebar();

    expect(screen.queryByRole("link", { name: "Inbox" })).toBeNull();
    expect(screen.queryByTestId("inbox-badge")).toBeNull();
    expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
  });

  test("places Inbox directly below Dashboard in both shapes", () => {
    const navOrder = () =>
      screen
        .getAllByRole("link")
        .map((link) => link.textContent?.trim())
        .filter((label) => label === "Dashboard" || label === "Inbox");
    const adjacent = () => {
      const links = screen.getAllByRole("link");
      const dashboard = links.findIndex(
        (link) => link.textContent?.trim() === "Dashboard"
      );
      return links[dashboard + 1]?.textContent?.trim();
    };

    enabledFlags.add(INBOX_NAV_FEATURE_FLAG_KEY);
    renderSidebar();
    expect(navOrder()).toEqual(["Dashboard", "Inbox"]);
    expect(adjacent()).toBe("Inbox");
    cleanup();

    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
    renderSidebar();
    expect(navOrder()).toEqual(["Dashboard", "Inbox"]);
    expect(adjacent()).toBe("Inbox");
  });

  test("the key alone decides Inbox in the shape outside the Labs rollout", () => {
    renderSidebar();
    expect(screen.queryByRole("link", { name: "Inbox" })).toBeNull();
    cleanup();

    enabledFlags.add(INBOX_NAV_FEATURE_FLAG_KEY);
    renderSidebar();
    expect(screen.getByRole("link", { name: "Inbox" })).toBeInTheDocument();
  });
});

describe("ISS-14869 — My Artifacts at the top level behind its own flag", () => {
  function myArtifactsLinks() {
    return screen.queryAllByRole("link", { name: MY_ARTIFACTS_NAV_LABEL });
  }

  test("renders once, directly under Inbox, with its key on and Labs closed", () => {
    enabledFlags.add(INBOX_NAV_FEATURE_FLAG_KEY);
    enabledFlags.add(MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY);

    renderSidebar();

    expect(
      screen.queryByRole("button", { name: LABS_SECTION_TITLE })
    ).toBeNull();
    expect(myArtifactsLinks()).toHaveLength(1);
    const links = screen.getAllByRole("link");
    const inboxIndex = links.findIndex((link) =>
      link.textContent?.includes("Inbox")
    );
    expect(links[inboxIndex + 1]).toHaveTextContent(MY_ARTIFACTS_NAV_LABEL);
    expect(links[inboxIndex + 1]).toHaveAttribute(
      "href",
      `/test-org${MY_ARTIFACTS_NAV_PATH}`
    );
    expect(
      within(sectionNamed("Artifacts")).queryByRole("link", {
        name: MY_ARTIFACTS_NAV_LABEL,
      })
    ).toBeNull();
  });

  test("renders outside Artifacts and Labs with its key on and Labs open", () => {
    enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
    enabledFlags.add(MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY);

    renderSidebar();

    expect(myArtifactsLinks()).toHaveLength(1);
    expect(
      within(sectionNamed("Artifacts")).queryByRole("link", {
        name: MY_ARTIFACTS_NAV_LABEL,
      })
    ).toBeNull();
    expect(
      within(labsSection()).queryByRole("link", {
        name: MY_ARTIFACTS_NAV_LABEL,
      })
    ).toBeNull();
  });

  test.each([false, true])(
    "renders nowhere with its key off, Labs open %s",
    (labsOpen) => {
      if (labsOpen) {
        enabledFlags.add(ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);
      }

      renderSidebar();

      expect(myArtifactsLinks()).toHaveLength(0);
      expect(
        within(sectionNamed("Artifacts")).getByRole("link", {
          name: "Sessions",
        })
      ).toBeInTheDocument();
    }
  );
});
