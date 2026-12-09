import { INSIGHTS_FEATURE_FLAG_KEY } from "@repo/api/src/types/insights";
import {
  AGENTS_NAV_FEATURE_FLAG_KEY,
  ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY,
  LOST_WORK_NAV_FEATURE_FLAG_KEY,
  TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY,
  TOKENOPS_WASTE_NAV_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { MY_ARTIFACTS_NAV_LABEL } from "@repo/app/shared/lib/my-artifacts-nav";
import { withProjectNavOrigin } from "@repo/app/shared/lib/nav-project-origin";
import { ShellNavigationRouteId } from "@repo/app/shared/lib/shell-navigation-contract";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type React from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { useHideShellInset } from "../shell-inset";
import { GlobalSidebar, LABS_MOVED_NAV_SECTION_STORAGE_KEY } from "../sidebar";
import { primaryNavTitle } from "./primary-nav-title.test-helpers";

const LABS_SECTION_TITLE = "Labs";
const INSIGHTS_NAV_TITLE = "Insights";

const sidebarHarness = vi.hoisted(() => ({
  guidedGettingStartedCard: vi.fn(),
  pathname: "/test-org",
  searchParams: new URLSearchParams(),
}));

const mockQueryClientClear = vi.fn();
let mockQueryClient = { clear: mockQueryClientClear };
const mockUseOrganization = vi.fn();
const mockUseParams = vi.fn();
const AGENT_SESSIONS_DASHBOARD_LINK_RE = /agent sessions dashboard/i;
const RETIRED_ROUTINES_PATH = "/routines";

const flagResult = (flag: string, enabled: boolean) => ({
  key: flag,
  enabled,
  variant: undefined,
  payload: undefined,
});

const mockUseFeatureFlag = vi.fn((flag: string) => flagResult(flag, true));

const onlyLabsContainerEnabled = (flag: string) =>
  flagResult(flag, flag === ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY);

vi.mock("@repo/auth/client", () => ({
  CreateOrganization: () => null,
  useClerk: () => ({ signOut: vi.fn() }),
  useOrganizationList: () => ({ isLoaded: true, userMemberships: null }),
  useUser: () => ({
    isLoaded: true,
    user: {
      fullName: "Test User",
      imageUrl: null,
      primaryEmailAddress: { emailAddress: "test@example.com" },
    },
  }),
  useOrganization: () => mockUseOrganization(),
  useAuth: () => ({ isSignedIn: true }),
}));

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

vi.mock("@repo/app/shell/v2/hooks/use-navigation-view-model", async () => {
  const { PENDING_NAVIGATION_VIEW_MODEL } = await vi.importActual<
    typeof import("@repo/api/src/types/navigation-view-model")
  >("@repo/api/src/types/navigation-view-model");
  return { useNavigationViewModel: () => PENDING_NAVIGATION_VIEW_MODEL };
});

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => mockQueryClient,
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
  SidebarContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-content">{children}</div>
  ),
  SidebarFooter: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-footer">{children}</div>
  ),
  SidebarGroup: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-group">{children}</div>
  ),
  SidebarGroupContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-group-content">{children}</div>
  ),
  SidebarGroupLabel: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-group-label">{children}</div>
  ),
  SidebarHeader: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-header">{children}</div>
  ),
  SidebarInset: (props: React.ComponentProps<"main">) => (
    <main data-testid="sidebar-inset" {...props} />
  ),
  SidebarMenu: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="sidebar-menu">{children}</div>
  ),
  SidebarNavLinkItem: ({
    href,
    title,
    icon,
    isActive,
    trailing,
  }: {
    href?: string;
    title: React.ReactNode;
    icon?: React.ReactNode;
    isActive?: boolean;
    trailing?: React.ReactNode;
  }) => (
    <div data-testid="sidebar-nav-link-item">
      {icon}
      {href ? (
        <a data-active={isActive} href={href}>
          {title}
        </a>
      ) : (
        <span>{title}</span>
      )}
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
  usePathname: () => sidebarHarness.pathname,
  useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn() })),
  useSearchParams: () => sidebarHarness.searchParams,
}));

vi.mock("@/lib/environment", () => ({
  appEnvironment: "local",
}));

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
  InboxBadge: () => null,
}));

vi.mock("@repo/app/agents/components/agents-nav-badge", () => ({
  AgentsNavBadge: () => null,
}));

vi.mock("@repo/app/onboarding/components/guided-getting-started-card", () => ({
  GuidedGettingStartedCard: (props: Record<string, unknown>) => {
    sidebarHarness.guidedGettingStartedCard(props);
    return null;
  },
}));

const createMockOrganization = (overrides?: Record<string, unknown>) => ({
  id: "org-123",
  name: "Test Organization",
  slug: "test-org",
  imageUrl: "https://example.com/org.jpg",
  hasImage: true,
  publicMetadata: {},
  membersCount: 5,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

beforeEach(() => {
  sidebarHarness.guidedGettingStartedCard.mockClear();
  sidebarHarness.pathname = "/test-org";
  sidebarHarness.searchParams = new URLSearchParams();
  mockQueryClient = { clear: mockQueryClientClear };
  mockUseParams.mockReturnValue({ orgSlug: "test-org" });
});

describe("GlobalSidebar - Cache Invalidation", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();

    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization(),
      isLoaded: true,
    });
  });

  test("does not clear cache on initial mount", () => {
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization(),
      isLoaded: true,
    });

    render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(mockQueryClientClear).not.toHaveBeenCalled();
  });

  test("clears the cache when the org changes across a sidebar remount", () => {
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization({ id: "org-a", slug: "org-a" }),
      isLoaded: true,
    });

    const { unmount } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(mockQueryClientClear).not.toHaveBeenCalled();

    unmount();
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization({ id: "org-b", slug: "org-b" }),
      isLoaded: true,
    });

    render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(mockQueryClientClear).toHaveBeenCalledTimes(1);
  });

  test("does not clear cache when organization metadata changes but ID stays same", () => {
    const { rerender } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization({ id: "org-123", name: "Original" }),
      isLoaded: true,
    });

    rerender(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>
    );

    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization({
        id: "org-123",
        name: "Updated Name",
      }),
      isLoaded: true,
    });

    rerender(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>
    );

    expect(mockQueryClientClear).not.toHaveBeenCalled();
  });
});

describe("GlobalSidebar - Cross-org nav hrefs (ISS-6567)", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("builds nav hrefs from the active org, not a foreign URL slug", () => {
    mockUseParams.mockReturnValue({ orgSlug: "craft-five" });
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization({ slug: "closedloop-ai" }),
      isLoaded: true,
    });

    const { container } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    const hrefs = [...container.querySelectorAll("a")].map((anchorEl) =>
      anchorEl.getAttribute("href")
    );

    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.some((href) => href?.startsWith("/closedloop-ai/"))).toBe(
      true
    );
    expect(hrefs.filter((href) => href?.includes("craft-five"))).toEqual([]);
  });

  test("renders no nav hrefs at all until the active org resolves", () => {
    mockUseParams.mockReturnValue({ orgSlug: "craft-five" });
    mockUseOrganization.mockReturnValue({
      organization: null,
      isLoaded: false,
    });

    const { container } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    const hrefs = [...container.querySelectorAll("a")].map((anchorEl) =>
      anchorEl.getAttribute("href")
    );

    expect(hrefs).toEqual([]);
    expect(hrefs.filter((href) => href?.startsWith("//"))).toEqual([]);
    expect(hrefs.filter((href) => href?.includes("craft-five"))).toEqual([]);
    expect(screen.getByText(MY_ARTIFACTS_NAV_LABEL)).toBeInTheDocument();
  });
});

describe("GlobalSidebar - Feature Flag Hydration", () => {
  afterEach(() => {
    cleanup();
    globalThis.localStorage.clear();
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );
  });
  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.localStorage.clear();

    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization(),
      isLoaded: true,
    });
  });

  test("does not render a separate Agent Management section", async () => {
    render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    await waitFor(() => {
      expect(screen.getByText("Artifacts")).toBeInTheDocument();
      expect(screen.queryByText("Agent Management")).toBeNull();
    });
    expect(screen.getByText("Teams")).toBeInTheDocument();
  });

  test("persists Labs state under the moved section's own key", async () => {
    mockUseFeatureFlag.mockImplementation(onlyLabsContainerEnabled);

    render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: LABS_SECTION_TITLE })
    );

    expect(
      globalThis.localStorage.getItem(LABS_MOVED_NAV_SECTION_STORAGE_KEY)
    ).toBe("false");
  });

  test("uses canonical browser QA routes for insights and agent sessions", () => {
    const { getByRole, queryByRole } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(getByRole("link", { name: INSIGHTS_NAV_TITLE })).toHaveAttribute(
      "href",
      "/test-org/insights"
    );
    expect(getByRole("link", { name: "Sessions" })).toHaveAttribute(
      "href",
      "/test-org/sessions"
    );
    expect(queryByRole("link", { name: "Agent Monitoring" })).toBeNull();
    expect(
      document.querySelector('a[href="/test-org/agent-sessions/dashboard"]')
    ).toBeNull();
    expect(
      queryByRole("link", { name: AGENT_SESSIONS_DASHBOARD_LINK_RE })
    ).toBeNull();
  });
});

describe("GlobalSidebar - Agents nav (insights + admin catalog)", () => {
  afterEach(() => {
    cleanup();
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseFeatureFlag.mockImplementation(onlyLabsContainerEnabled);
  });

  test("no longer renders an Agent Insights link", () => {
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization(),
      membership: { role: "org:member" },
      isLoaded: true,
    });

    const { queryByRole } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(queryByRole("link", { name: "Agent Insights" })).toBeNull();
  });

  test("renders no Labs section at all when the Labs container flag is off", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, flag !== ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY)
    );
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization(),
      membership: { role: "org:admin" },
      isLoaded: true,
    });

    const { queryByRole, queryByText } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(queryByText(LABS_SECTION_TITLE)).toBeNull();
    expect(queryByRole("link", { name: INSIGHTS_NAV_TITLE })).toBeNull();
    expect(queryByRole("link", { name: "Sessions" })).not.toBeNull();
  });

  test("renders the Labs section and its items when the container flag is on", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization(),
      membership: { role: "org:admin" },
      isLoaded: true,
    });

    const { getByRole, getByText } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(getByText(LABS_SECTION_TITLE)).toBeInTheDocument();
    expect(getByRole("link", { name: INSIGHTS_NAV_TITLE })).toHaveAttribute(
      "href",
      "/test-org/insights"
    );
  });

  test.each([
    {
      openKey: LOST_WORK_NAV_FEATURE_FLAG_KEY,
      shown: "Lost work",
      hidden: "TokenOps waste",
      href: "/test-org/insights/lost-work",
    },
    {
      openKey: TOKENOPS_WASTE_NAV_FEATURE_FLAG_KEY,
      shown: "TokenOps waste",
      hidden: "Lost work",
      href: "/test-org/insights/tokenops-waste",
    },
    {
      openKey: TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY,
      shown: "Token capitalization",
      hidden: "TokenOps waste",
      href: "/test-org/insights/token-capitalization",
    },
  ])(
    "renders only $shown when only its own key is on inside the Labs container",
    ({ openKey, shown, hidden, href }) => {
      mockUseFeatureFlag.mockImplementation((flag: string) =>
        flagResult(
          flag,
          onlyLabsContainerEnabled(flag).enabled || flag === openKey
        )
      );
      mockUseOrganization.mockReturnValue({
        organization: createMockOrganization(),
        membership: { role: "org:admin" },
        isLoaded: true,
      });

      const { getByRole, queryByRole } = render(
        <GlobalSidebar>
          <div>Content</div>
        </GlobalSidebar>,
        { wrapper: WebFeatureFlagProvider }
      );

      expect(getByRole("link", { name: shown })).toHaveAttribute("href", href);
      expect(queryByRole("link", { name: hidden })).toBeNull();
    }
  );

  test("hides both Lost work and TokenOps waste with only the Labs container on", () => {
    mockUseFeatureFlag.mockImplementation(onlyLabsContainerEnabled);
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization(),
      membership: { role: "org:admin" },
      isLoaded: true,
    });

    const { getByText, queryByRole } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(getByText(LABS_SECTION_TITLE)).toBeInTheDocument();
    expect(queryByRole("link", { name: "Lost work" })).toBeNull();
    expect(queryByRole("link", { name: "Token capitalization" })).toBeNull();
    expect(queryByRole("link", { name: "TokenOps waste" })).toBeNull();
  });

  test("keeps per-item Labs flags authoritative inside an open container", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, flag !== INSIGHTS_FEATURE_FLAG_KEY)
    );
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization(),
      membership: { role: "org:admin" },
      isLoaded: true,
    });

    const { getByRole, queryByRole, getByText } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(getByText(LABS_SECTION_TITLE)).toBeInTheDocument();
    expect(getByRole("link", { name: "Lost work" })).toBeInTheDocument();
    expect(queryByRole("link", { name: INSIGHTS_NAV_TITLE })).toBeNull();
  });

  test("no longer renders the retired Loops Labs link (ISS-4477)", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization(),
      membership: { role: "org:admin" },
      isLoaded: true,
    });

    const { queryByRole } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(queryByRole("link", { name: "Loops" })).toBeNull();
  });
});

describe("GlobalSidebar - Artifacts section flag gating", () => {
  afterEach(() => {
    cleanup();
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization(),
      isLoaded: true,
    });
  });

  test("keeps the Artifacts section rendered for the always-on items even when every flag is off", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, false)
    );

    const { getByText, queryByText } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(getByText("Artifacts")).not.toBeNull();
    expect(getByText("Branches")).not.toBeNull();
    expect(getByText("Sessions")).not.toBeNull();
    expect(
      queryByText(primaryNavTitle(ShellNavigationRouteId.Documents))
    ).not.toBeNull();
    expect(
      queryByText(primaryNavTitle(ShellNavigationRouteId.Issues))
    ).not.toBeNull();
    expect(
      queryByText(primaryNavTitle(ShellNavigationRouteId.Agents))
    ).toBeNull();
  });

  test("renders Agents when its flag is ON", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(
        flag,
        flag === AGENTS_NAV_FEATURE_FLAG_KEY ||
          flag === ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY
      )
    );

    const { getByText } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(getByText("Agents")).not.toBeNull();
  });

  test("highlights Issues for an issue detail with no flag assignment", () => {
    sidebarHarness.pathname = "/test-org/documents/ISS-81";
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, false)
    );

    render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(
      screen.getByRole("link", {
        name: primaryNavTitle(ShellNavigationRouteId.Issues),
      })
    ).toHaveAttribute("data-active", "true");
  });

  test("ISS-14520: lights no nav row for an issue opened from a project", () => {
    const href = withProjectNavOrigin("/test-org/documents/ISS-81", {
      teamId: "team-1",
      projectId: "project-1",
    });
    sidebarHarness.pathname = "/test-org/documents/ISS-81";
    sidebarHarness.searchParams = new URLSearchParams(href.split("?")[1]);
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, false)
    );

    render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(
      screen.getByRole("link", {
        name: primaryNavTitle(ShellNavigationRouteId.Issues),
      })
    ).toHaveAttribute("data-active", "false");
  });

  test("offers no Routines link even with every flag ON (PRD-797 AC-001.1)", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );

    const { queryAllByRole } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(
      queryAllByRole("link").filter((link) =>
        link.getAttribute("href")?.endsWith(RETIRED_ROUTINES_PATH)
      )
    ).toEqual([]);
  });

  test("renders the Documents and Issues nav items without flag assignments", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, false)
    );

    const { getByRole } = render(
      <GlobalSidebar>
        <div>Content</div>
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(
      getByRole("link", {
        name: primaryNavTitle(ShellNavigationRouteId.Documents),
      })
    ).toHaveAttribute("href", "/test-org/documents");
    expect(
      getByRole("link", {
        name: primaryNavTitle(ShellNavigationRouteId.Issues),
      })
    ).toHaveAttribute("href", "/test-org/issues");
  });
});

describe("GlobalSidebar - shell inset under a modal (ISS-14573)", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseOrganization.mockReturnValue({
      organization: createMockOrganization(),
      isLoaded: true,
    });
  });

  test("a page that hides the shell inset takes the main landmark out of the accessibility tree", async () => {
    function HidingPage() {
      useHideShellInset(true);
      return <div>Content</div>;
    }
    render(
      <GlobalSidebar>
        <HidingPage />
      </GlobalSidebar>,
      { wrapper: WebFeatureFlagProvider }
    );

    await waitFor(() => {
      expect(screen.queryByRole("main")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("main", { hidden: true })).toHaveAttribute(
      "aria-hidden",
      "true"
    );
  });
});
