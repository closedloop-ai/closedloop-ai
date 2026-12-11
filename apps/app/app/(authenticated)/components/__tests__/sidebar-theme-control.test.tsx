import { WORKSPACE_MENU_TRIGGER_LABEL } from "@repo/api/src/types/workspace-menu";
import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { ThemeProvider } from "@repo/design-system/providers/theme";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type React from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { installPointerCaptureShims } from "@/__tests__/helpers/pointer-capture-shims";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { GlobalSidebar } from "../sidebar";

installPointerCaptureShims();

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

vi.mock("@repo/app/onboarding/hooks/use-desktop-presence", () => ({
  useDesktopAppPresence: () => ({ loading: false, running: false }),
}));
vi.mock("@repo/app/desktop/hooks/use-electron-release", () => ({
  useLatestElectronRelease: () => ({
    data: null,
    isError: false,
    isPending: false,
  }),
}));

vi.mock("../guided-onboarding-dialog-host", () => ({
  WebGuidedOnboardingDialogHost: () => null,
}));

vi.mock("@repo/app/onboarding/components/guided-getting-started-card", () => ({
  GuidedGettingStartedCard: () => null,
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
vi.mock("../inbox-badge", () => ({ InboxBadge: () => null }));
vi.mock("@repo/app/agents/components/agents-nav-badge", () => ({
  AgentsNavBadge: () => null,
}));
vi.mock("@repo/app/organizations/components/invite-team-dialog", () => ({
  InviteTeamDialog: ({ trigger }: { trigger?: React.ReactNode }) => (
    <div>{trigger}</div>
  ),
}));

const THEME_STORAGE_KEY = "theme";
const THEME_TRIGGER_LABEL = "Theme";

const INTERACTION_TIMEOUT_MS = 30_000;

function renderSidebar() {
  return render(
    <ThemeProvider>
      <SidebarProvider>
        <GlobalSidebar envBadge={null}>
          <div>Content</div>
        </GlobalSidebar>
      </SidebarProvider>
    </ThemeProvider>,
    { wrapper: WebFeatureFlagProvider }
  );
}

async function chooseThemeFromShell(
  triggerLabel: string,
  themeLabel: string
): Promise<HTMLElement> {
  const user = userEvent.setup();

  await user.click(screen.getByRole("button", { name: triggerLabel }));
  const menu = await screen.findByRole("menu");

  await user.click(
    within(menu).getByRole("menuitem", { name: THEME_TRIGGER_LABEL })
  );

  const option = await screen.findByRole("menuitemradio", {
    name: themeLabel,
  });
  await user.click(option);
  return option;
}

describe("GlobalSidebar — theme control reachability (ISS-9889)", () => {
  beforeEach(() => {
    mockUseOrganizationList.mockClear();
    document.documentElement.className = "";
  });

  afterEach(() => {
    document.documentElement.className = "";
  });

  test(
    "a signed-in user reaches the theme control from the workspace menu and switching applies",
    async () => {
      renderSidebar();

      const option = await chooseThemeFromShell(
        WORKSPACE_MENU_TRIGGER_LABEL,
        "Dark"
      );

      expect(option).toHaveAttribute("aria-checked", "true");
      expect(document.documentElement).toHaveClass("dark");
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    },
    INTERACTION_TIMEOUT_MS
  );

  test(
    "the choice is restored on the next load, not just written",
    async () => {
      const view = renderSidebar();

      await chooseThemeFromShell(WORKSPACE_MENU_TRIGGER_LABEL, "Light");
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");

      view.unmount();
      document.documentElement.className = "";
      render(
        <ThemeProvider>
          <div />
        </ThemeProvider>,
        { wrapper: WebFeatureFlagProvider }
      );

      await waitFor(() =>
        expect(document.documentElement).toHaveClass("light")
      );
    },
    INTERACTION_TIMEOUT_MS
  );
});
