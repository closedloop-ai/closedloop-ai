import { cleanup, render, screen, within } from "@testing-library/react";
import type React from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { GlobalSidebar } from "../sidebar";

const mockUseOrganizationList = vi.fn(() => ({
  isLoaded: true,
  setActive: vi.fn(),
  userMemberships: { data: [], hasNextPage: false, isLoading: false },
}));

vi.mock("@repo/auth/client", () => ({
  CreateOrganization: () => null,
  useAuth: () => ({ isSignedIn: true }),
  useClerk: () => ({ signOut: vi.fn() }),
  useOrganization: () => ({
    isLoaded: true,
    membership: { role: "org:member" },
    organization: {
      id: "org-123",
      imageUrl: null,
      name: "Test Organization",
      slug: "test-org",
    },
  }),
  useOrganizationList: (...args: unknown[]) =>
    mockUseOrganizationList(...(args as [])),
  useUser: () => ({
    isLoaded: true,
    user: {
      fullName: "Test User",
      imageUrl: null,
      primaryEmailAddress: { emailAddress: "test@example.com" },
    },
  }),
}));

vi.mock("@repo/analytics/client", () => ({
  postHogFeatureFlagsEnabled: false,
  useFeatureFlag: (flag: string) => ({
    enabled: true,
    key: flag,
    payload: undefined,
    variant: undefined,
  }),
  useFeatureFlagsLoaded: () => true,
  usePostHogDistinctId: () => undefined,
}));

const shellAuthSnapshot = {
  getToken: () => Promise.resolve(null),
  isLoaded: true,
  orgId: "org-123",
  userId: "user-1",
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

vi.mock("../guided-onboarding-dialog-host", () => ({
  WebGuidedOnboardingDialogHost: () => null,
}));

vi.mock("@repo/app/onboarding/components/guided-getting-started-card", () => ({
  GuidedGettingStartedCard: () => null,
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
  SidebarGroupContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  SidebarGroupLabel: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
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
  SidebarSeparator: () => <div data-testid="sidebar-separator" />,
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
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ orgSlug: "test-org" }),
  usePathname: () => "/test-org",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/environment", () => ({ appEnvironment: "local" }));
vi.mock("../search", () => ({ Search: () => <div>Search</div> }));
vi.mock("../sidebar-teams", () => ({ SidebarTeams: () => <div>Teams</div> }));
vi.mock("../account-menu", () => ({
  AccountMenu: () => <div data-testid="account-menu">Account Menu</div>,
}));
vi.mock("../inbox-badge", () => ({ InboxBadge: () => null }));
vi.mock("@repo/app/agents/components/agents-nav-badge", () => ({
  AgentsNavBadge: () => null,
}));
vi.mock("@repo/app/organizations/components/invite-team-dialog", () => ({
  InviteTeamDialog: ({ trigger }: { trigger?: React.ReactNode }) => (
    <div data-testid="invite-team-dialog">{trigger}</div>
  ),
}));

function renderSidebar() {
  return render(
    <GlobalSidebar envBadge="localhost">
      <div>Content</div>
    </GlobalSidebar>,
    { wrapper: WebFeatureFlagProvider }
  );
}

describe("GlobalSidebar — workspace chrome (ISS-8370 D7)", () => {
  beforeEach(() => {
    mockUseOrganizationList.mockClear();
  });

  afterEach(cleanup);

  test("renders the workspace menu in the header and no legacy footer rows", () => {
    renderSidebar();

    const header = screen.getByTestId("sidebar-header");
    expect(within(header).getByTestId("workspace-menu")).toBeInTheDocument();
    expect(screen.queryByTestId("account-menu")).not.toBeInTheDocument();
    expect(screen.queryByTestId("invite-team-dialog")).not.toBeInTheDocument();
    const footer = screen.getByTestId("sidebar-footer");
    expect(within(footer).getByText("localhost")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sessions" })).toHaveAttribute(
      "href",
      "/test-org/sessions"
    );
    expect(mockUseOrganizationList).toHaveBeenCalled();
  });
});
