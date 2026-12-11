import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { SettingsPage } from "../components/settings-page";
import { SettingsTab } from "../settings-tabs";

const RE_PROFILE_TAB = /^Profile$/;
const RE_ORGANIZATION_TAB = /^Organization$/;
const ARIA_SELECTED = "aria-selected";
const CLERK_USER_ID = "user_settings_soft_nav";

vi.mock("@repo/auth/client", () => ({
  OrganizationProfile: () => <div data-testid="clerk-organization-profile" />,
  UserProfile: () => <div data-testid="clerk-user-profile" />,
  Show: ({ children }: { children: ReactNode }) => children,
  useUser: () => ({ isLoaded: true, user: { id: CLERK_USER_ID } }),
}));

vi.mock("@repo/auth/components/appearance", () => ({
  embeddedOrganizationProfileAppearance: {},
  embeddedProfileAppearance: {},
}));

vi.mock("@repo/analytics/client", () => ({
  postHogFeatureFlagsEnabled: true,
  useFeatureFlag: () => ({ enabled: true }),
  useFeatureFlagsLoaded: () => true,
  usePostHogDistinctId: () => CLERK_USER_ID,
}));

vi.mock("@repo/app/shared/feature-flags/feature-flagged", () => ({
  FeatureFlagged: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => new URLSearchParams(),
}));

vi.mock(
  "@repo/app/custom-fields/components/custom-fields-settings-tab",
  () => ({ CustomFieldsSettingsTab: () => null })
);

vi.mock("@repo/app/tags/components/tags-settings-tab", () => ({
  TagsSettingsTab: () => null,
}));

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: [] }),
  useUpdateUser: () => ({ mutate: vi.fn() }),
}));

vi.mock("../components/organization-slug-settings", () => ({
  OrganizationSlugSettings: () => null,
}));

vi.mock("../components/transcript-search-card", () => ({
  TranscriptSearchCard: () => null,
}));

vi.mock("../components/session-frustration-card", () => ({
  SessionFrustrationCard: () => null,
}));

vi.mock("../components/api-keys-settings-panel", () => ({
  ApiKeysSettingsPanel: () => null,
}));

vi.mock("../components/github-integration-card", () => ({
  GitHubIntegrationCard: () => null,
}));

vi.mock("@repo/app/settings/v2/panels/plugins/google-drive-card", () => ({
  GoogleDriveCard: () => null,
}));

function renderSettings(initialTab: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <SettingsPage initialTab={initialTab} isAdmin={false} />
    </QueryClientProvider>,
    { wrapper: WebFeatureFlagProvider }
  );

  return {
    ...view,
    rerenderWithTab: (nextTab: string) =>
      view.rerender(
        <QueryClientProvider client={queryClient}>
          <SettingsPage initialTab={nextTab} isAdmin={false} />
        </QueryClientProvider>
      ),
  };
}

describe("SettingsPage — tab selection across a search-params-only navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("selects the tab the initial props ask for", () => {
    renderSettings(SettingsTab.Profile);

    expect(screen.getByRole("tab", { name: RE_PROFILE_TAB })).toHaveAttribute(
      ARIA_SELECTED,
      "true"
    );
  });

  it("moves to the new tab when only the URL's tab changes (soft navigation)", () => {
    const { rerenderWithTab } = renderSettings(SettingsTab.Profile);

    rerenderWithTab(SettingsTab.Organization);

    expect(
      screen.getByRole("tab", { name: RE_ORGANIZATION_TAB })
    ).toHaveAttribute(ARIA_SELECTED, "true");
    expect(screen.getByRole("tab", { name: RE_PROFILE_TAB })).toHaveAttribute(
      ARIA_SELECTED,
      "false"
    );
  });

  it("leaves a user's own tab choice alone when the requested tab has not changed", async () => {
    const { rerenderWithTab } = renderSettings(SettingsTab.Profile);

    await userEvent.click(
      screen.getByRole("tab", { name: RE_ORGANIZATION_TAB })
    );
    rerenderWithTab(SettingsTab.Profile);

    expect(
      screen.getByRole("tab", { name: RE_ORGANIZATION_TAB })
    ).toHaveAttribute(ARIA_SELECTED, "true");
  });
});
