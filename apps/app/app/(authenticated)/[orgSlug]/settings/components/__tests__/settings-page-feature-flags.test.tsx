import { PENSERO_INTEGRATION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { SettingsTab } from "../../settings-tabs";
import { SettingsPage } from "../settings-page";

const mockEnabledFlags = new Set<string>();

const mockUnresolvedFlags = new Set<string>();
const TAGS_TAB_NAME = "Tags";

const CLERK_USER_ID = "user_settings_page";

let mockFeatureFlaggedMounted = true;

vi.mock("@repo/app/shared/feature-flags/feature-flagged", () => ({
  FeatureFlagged: ({
    flag,
    children,
    fallback = null,
  }: {
    flag: string;
    children: ReactNode;
    fallback?: ReactNode;
  }) => {
    if (!mockFeatureFlaggedMounted) {
      return null;
    }
    return mockEnabledFlags.has(flag) ? children : fallback;
  },
}));

vi.mock("@repo/analytics/client", () => ({
  postHogFeatureFlagsEnabled: true,
  useFeatureFlag: (flag: string) =>
    mockUnresolvedFlags.has(flag)
      ? undefined
      : {
          key: flag,
          enabled: mockEnabledFlags.has(flag),
          variant: undefined,
          payload: undefined,
        },
  useFeatureFlagsLoaded: () => true,
  usePostHogDistinctId: () => CLERK_USER_ID,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(globalThis.location.search),
}));

const mockHasRole = vi.fn();

type ShowProps = {
  children: ReactNode;
  fallback?: ReactNode;
  when: (
    has: (params: { role: string } | { permission: string }) => boolean
  ) => boolean;
};

vi.mock("@repo/auth/client", () => ({
  OrganizationProfile: () => null,
  OrganizationSwitcher: () => null,
  Show: ({ children, fallback, when }: ShowProps) =>
    when(mockHasRole) ? children : fallback,
  UserProfile: () => <div data-testid="clerk-user-profile" />,
  useUser: () => ({ isLoaded: true, user: { id: CLERK_USER_ID } }),
}));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock(
  "@repo/app/custom-fields/components/custom-fields-settings-tab",
  () => ({
    CustomFieldsSettingsTab: () => null,
  })
);

vi.mock("@repo/app/shared/components/user-link", () => ({
  UserLink: () => null,
}));

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: [] }),
  useUpdateUser: () => ({ mutate: vi.fn() }),
}));

vi.mock("../api-keys-settings-panel", () => ({
  ApiKeysSettingsPanel: () => null,
}));

vi.mock("../github-integration-card", () => ({
  GitHubIntegrationCard: () => null,
}));

vi.mock("@repo/app/settings/v2/panels/plugins/google-drive-card", () => ({
  GoogleDriveCard: () => <div data-testid="google-integration-card" />,
}));

vi.mock(
  "@repo/app/settings/v2/panels/api-keys/pensero-credential-card",
  () => ({
    PenseroCredentialCard: () => <div data-testid="pensero-integration-card" />,
  })
);

vi.mock("../organization-slug-settings", () => ({
  OrganizationSlugSettings: () => null,
}));

vi.mock("../session-frustration-card", () => ({
  SessionFrustrationCard: () => null,
}));

vi.mock("../transcript-search-card", () => ({
  TranscriptSearchCard: () => null,
}));

vi.mock("@repo/app/tags/components/tags-settings-tab", () => ({
  TagsSettingsTab: () => <div data-testid="tags-settings-tab" />,
}));

const SETTINGS_URL = "/settings";

function renderSettings(initialTab: string, isAdmin: boolean) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const renderTree = (tab: string) => (
    <QueryClientProvider client={queryClient}>
      <SettingsPage initialTab={tab} isAdmin={isAdmin} />
    </QueryClientProvider>
  );
  const view = render(renderTree(initialTab), {
    wrapper: WebFeatureFlagProvider,
  });

  return {
    ...view,
    rerenderWithTab: (nextTab: string) => view.rerender(renderTree(nextTab)),
  };
}

function grantAdminRole() {
  mockHasRole.mockImplementation(
    (params: { role: string } | { permission: string }) =>
      "role" in params &&
      (params.role === "org:admin" || params.role === "org:owner")
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockEnabledFlags.clear();
  mockUnresolvedFlags.clear();
  mockFeatureFlaggedMounted = true;
  grantAdminRole();
  globalThis.history.replaceState({}, "", SETTINGS_URL);
});

describe("SettingsPage Tags tab", () => {
  it("shows the Tags tab trigger", () => {
    renderSettings(SettingsTab.Profile, true);
    expect(
      screen.getByRole("tab", { name: TAGS_TAB_NAME })
    ).toBeInTheDocument();
  });

  it("keeps the Tags tab active and renders its content on ?tab=tags", () => {
    renderSettings(SettingsTab.Tags, true);
    expect(screen.getByTestId("tags-settings-tab")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: TAGS_TAB_NAME })).toHaveAttribute(
      "aria-selected",
      "true"
    );
  });

  it("re-selects the requested tab when a soft navigation changes it", async () => {
    const { rerenderWithTab } = renderSettings(SettingsTab.Tags, true);

    await userEvent.click(screen.getByRole("tab", { name: "API Keys" }));
    expect(screen.getByRole("tab", { name: "API Keys" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    rerenderWithTab(SettingsTab.Profile);

    expect(screen.getByRole("tab", { name: "Profile" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getByRole("tab", { name: "API Keys" })).toHaveAttribute(
      "aria-selected",
      "false"
    );
  });

  it("keeps the Tags trigger on the first painted frame, before any flag gate mounts", () => {
    mockFeatureFlaggedMounted = false;

    renderSettings(SettingsTab.Tags, true);

    expect(screen.getByRole("tab", { name: TAGS_TAB_NAME })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(
      screen.getByRole("tabpanel", { name: TAGS_TAB_NAME })
    ).toBeInTheDocument();
  });
});

describe("SettingsPage pensero-integration flag gate (PenseroCredentialCard)", () => {
  it("hides PenseroCredentialCard when pensero-integration is OFF", () => {
    renderSettings(SettingsTab.Integrations, false);
    expect(
      screen.queryByTestId("pensero-integration-card")
    ).not.toBeInTheDocument();
  });

  it("hides PenseroCredentialCard when PostHog has not resolved the flag", () => {
    mockUnresolvedFlags.add(PENSERO_INTEGRATION_FEATURE_FLAG_KEY);
    renderSettings(SettingsTab.Integrations, false);
    expect(
      screen.queryByTestId("pensero-integration-card")
    ).not.toBeInTheDocument();
  });

  it("shows PenseroCredentialCard when pensero-integration is ON", () => {
    mockEnabledFlags.add(PENSERO_INTEGRATION_FEATURE_FLAG_KEY);
    renderSettings(SettingsTab.Integrations, false);
    expect(screen.getByTestId("pensero-integration-card")).toBeInTheDocument();
  });
});

describe("SettingsPage google-drive flag gate (GoogleDriveCard)", () => {
  it("hides GoogleDriveCard when google-drive is OFF", () => {
    renderSettings(SettingsTab.Integrations, false);
    expect(
      screen.queryByTestId("google-integration-card")
    ).not.toBeInTheDocument();
  });

  it("shows GoogleDriveCard when google-drive is ON", () => {
    mockEnabledFlags.add("google-drive");
    renderSettings(SettingsTab.Integrations, false);
    expect(screen.getByTestId("google-integration-card")).toBeInTheDocument();
  });
});
