import { CustomerViewProvider } from "@repo/analytics/customer-view";
import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag";
import { DEV_MODE_EXEMPT_FLAG_KEYS } from "@repo/app/shared/feature-flags/dev-mode/dev-mode-contract";
import {
  AGENTS_NAV_FEATURE_FLAG_KEY,
  ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { cleanup, render, screen } from "@testing-library/react";
import type React from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { GlobalSidebar } from "@/app/(authenticated)/components/sidebar";

const FALLBACK_FEATURE_FLAGS_STORAGE_KEY = "closedloop:e2e-feature-flags";
const AGENTS_BADGE_TEST_ID = "agents-nav-badge";

const { postHogFeatureFlagMock } = vi.hoisted(() => ({
  postHogFeatureFlagMock: vi.fn(),
}));

vi.mock("@posthog/next", () => ({
  useFeatureFlag: (flag: string) => postHogFeatureFlagMock(flag),
  usePostHog: vi.fn(() => ({
    identify: vi.fn(),
    capture: vi.fn(),
    reset: vi.fn(),
    startSessionRecording: vi.fn(),
    stopSessionRecording: vi.fn(),
    set_config: vi.fn(),
  })),
}));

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
  useOrganization: () => ({
    organization: {
      id: "org-123",
      name: "Test Organization",
      slug: "test-org",
    },
    isLoaded: true,
  }),
  useAuth: () => ({ isSignedIn: true }),
}));

const authSnapshot = {
  getToken: () => Promise.resolve(null),
  isLoaded: true,
  orgId: "org_a" as string | null,
  userId: "user_a" as string | null,
};

vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => ({
  useAuthSnapshot: () => authSnapshot,
  useOptionalAuthSnapshot: () => authSnapshot,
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

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ clear: vi.fn() }),
}));

vi.mock(
  "@/lib/workspace-menu-host/use-active-organization-record-name",
  () => ({
    useActiveOrganizationRecordName: () => null,
  })
);

vi.mock("next/navigation", () => ({
  useParams: () => ({ orgSlug: "test-org" }),
  usePathname: () => "/test-org",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/environment", () => ({ appEnvironment: "local" }));

vi.mock("@repo/app/agents/components/agents-nav-badge", () => ({
  AgentsNavBadge: () => <span data-testid={AGENTS_BADGE_TEST_ID} />,
}));

vi.mock("@repo/app/onboarding/components/guided-getting-started-card", () => ({
  GuidedGettingStartedCard: () => null,
}));

vi.mock("@repo/design-system/components/ui/sidebar", () => {
  const passthrough =
    (testId: string) =>
    ({ children }: { children?: React.ReactNode }) => (
      <div data-testid={testId}>{children}</div>
    );
  return {
    Sidebar: passthrough("sidebar"),
    SidebarContent: passthrough("sidebar-content"),
    SidebarFooter: passthrough("sidebar-footer"),
    SidebarGroup: passthrough("sidebar-group"),
    SidebarGroupContent: passthrough("sidebar-group-content"),
    SidebarGroupLabel: passthrough("sidebar-group-label"),
    SidebarHeader: passthrough("sidebar-header"),
    SidebarInset: passthrough("sidebar-inset"),
    SidebarMenu: passthrough("sidebar-menu"),
    SidebarMenuButton: passthrough("sidebar-menu-button"),
    SidebarMenuItem: passthrough("sidebar-menu-item"),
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
    SidebarSeparator: () => <div data-testid="sidebar-separator" />,
  };
});

vi.mock("@/app/(authenticated)/components/search", () => ({
  Search: () => null,
}));
vi.mock("@/app/(authenticated)/components/sidebar-teams", () => ({
  SidebarTeams: () => null,
}));
vi.mock("@/app/(authenticated)/components/account-menu", () => ({
  AccountMenu: () => null,
}));
vi.mock(
  "@/app/(authenticated)/components/guided-onboarding-dialog-host",
  () => ({
    WebGuidedOnboardingDialogHost: () => null,
  })
);
vi.mock("@/app/(authenticated)/components/inbox-badge", () => ({
  InboxBadge: () => null,
}));
vi.mock("@repo/app/organizations/components/invite-team-dialog", () => ({
  InviteTeamDialog: ({ trigger }: { trigger?: React.ReactNode }) => (
    <div>{trigger}</div>
  ),
}));

beforeEach(() => {
  postHogFeatureFlagMock.mockReset();
});

afterEach(() => {
  cleanup();
  localStorage.removeItem(FALLBACK_FEATURE_FLAGS_STORAGE_KEY);
});

describe("agentsNav key parity (ISS-5041)", () => {
  test("the web alias resolves to the shared @repo/api constant", () => {
    expect(AGENTS_NAV_FEATURE_FLAG_KEY).toBe(AGENTS_NAV_FLAG_KEY);
  });

  test("the shared constant is the literal the desktop settings store persists", () => {
    expect(AGENTS_NAV_FLAG_KEY).toBe("agentsNav");
  });
});

describe("Agents nav under the customer view (ISS-7835 / ISS-5041)", () => {
  test("a staff viewer who leaves dev mode does NOT see Agents", () => {
    renderSidebar({ agentsFlagOn: true, inDevMode: false });

    expect(queryAgentsLink()).toBeNull();
    expect(screen.queryByTestId(AGENTS_BADGE_TEST_ID)).toBeNull();
    expect(screen.getByRole("link", { name: "Sessions" })).toBeInTheDocument();
  });

  test("the same staff viewer DOES see Agents while in dev mode", () => {
    renderSidebar({ agentsFlagOn: true, inDevMode: true });

    expect(queryAgentsLink()).toHaveAttribute("href", "/test-org/agents");
    expect(screen.getByTestId(AGENTS_BADGE_TEST_ID)).toBeInTheDocument();
  });

  test("a viewer whose org is not entitled does NOT see Agents", () => {
    renderSidebar({ agentsFlagOn: false, inDevMode: true });

    expect(queryAgentsLink()).toBeNull();
    expect(screen.getByRole("link", { name: "Sessions" })).toBeInTheDocument();
  });

  test("leaving dev mode hides Agents with no reload and no cache clear", () => {
    const { rerender } = renderSidebar({
      agentsFlagOn: true,
      inDevMode: true,
    });
    expect(queryAgentsLink()).not.toBeNull();

    rerender(
      <CustomerViewProvider active exemptFlagKeys={DEV_MODE_EXEMPT_FLAG_KEYS}>
        <GlobalSidebar>
          <div />
        </GlobalSidebar>
      </CustomerViewProvider>
    );

    expect(queryAgentsLink()).toBeNull();
  });
});

function queryAgentsLink() {
  return screen.queryByRole("link", { name: "Agents" });
}

function renderSidebar({
  agentsFlagOn,
  inDevMode,
}: {
  agentsFlagOn: boolean;
  inDevMode: boolean;
}) {
  postHogFeatureFlagMock.mockImplementation((flag: string) => {
    if (flag === ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY) {
      return true;
    }
    return flag === AGENTS_NAV_FEATURE_FLAG_KEY ? agentsFlagOn : false;
  });
  localStorage.setItem(
    FALLBACK_FEATURE_FLAGS_STORAGE_KEY,
    JSON.stringify({
      [ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY]: true,
      ...(agentsFlagOn ? { [AGENTS_NAV_FEATURE_FLAG_KEY]: true } : {}),
    })
  );

  return render(
    <CustomerViewProvider
      active={!inDevMode}
      exemptFlagKeys={DEV_MODE_EXEMPT_FLAG_KEYS}
    >
      <GlobalSidebar>
        <div />
      </GlobalSidebar>
    </CustomerViewProvider>,
    { wrapper: WebFeatureFlagProvider }
  );
}
