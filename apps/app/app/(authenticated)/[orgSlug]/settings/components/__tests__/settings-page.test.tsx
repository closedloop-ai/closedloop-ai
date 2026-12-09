import { GITHUB_ERROR_CODES } from "@repo/api/src/types/github-status";
import { OrgAdminRole } from "@repo/api/src/types/org-admin-role";
import { githubKeys } from "@repo/app/github/hooks/use-github-integration";
import {
  embeddedOrganizationProfileAppearance,
  embeddedProfileAppearance,
} from "@repo/auth/components/appearance";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { SettingsTab } from "../../settings-tabs";
import { SettingsPage } from "../settings-page";

const mockSearchParams = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockUserProfile = vi.fn();
const mockOrganizationProfile = vi.fn();

const CARD_ANCHOR = "github-integration";

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings",
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => mockSearchParams(),
}));

vi.mock("@repo/app/shared/feature-flags/feature-flagged", () => ({
  FeatureFlagged: ({ children }: { children: ReactNode }) => <>{children}</>,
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
  OrganizationProfile: (props: Record<string, unknown>) => {
    mockOrganizationProfile(props);
    return <EmbeddedAccountUiDouble headings={ORGANIZATION_EMBED_HEADINGS} />;
  },
  OrganizationSwitcher: () => null,
  Show: ({ children, fallback, when }: ShowProps) =>
    when(mockHasRole) ? children : fallback,
  UserProfile: (props: Record<string, unknown>) => {
    mockUserProfile(props);
    return <EmbeddedAccountUiDouble headings={PROFILE_EMBED_HEADINGS} />;
  },
  useUser: () => ({ isLoaded: true, user: { id: "user_settings_page" } }),
}));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
  },
}));

vi.mock(
  "@repo/app/custom-fields/components/custom-fields-settings-tab",
  () => ({
    CustomFieldsSettingsTab: () => <div>custom-fields-panel</div>,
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
  GitHubIntegrationCard: () => <div id={CARD_ANCHOR} tabIndex={-1} />,
}));

vi.mock("@repo/app/settings/v2/panels/plugins/google-drive-card", () => ({
  GoogleDriveCard: () => null,
}));

vi.mock(
  "@repo/app/settings/v2/panels/api-keys/pensero-credential-card",
  () => ({
    PenseroCredentialCard: () => null,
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

function grantAdminRole() {
  mockHasRole.mockImplementation(
    (params: { role: string } | { permission: string }) =>
      "role" in params &&
      (params.role === "org:admin" || params.role === "org:owner")
  );
}

function denyAdminRole() {
  mockHasRole.mockReturnValue(false);
}

function grantOwnerRoleOnly() {
  mockHasRole.mockImplementation(
    (params: { role: string } | { permission: string }) =>
      "role" in params && params.role === OrgAdminRole.Owner
  );
}

describe("SettingsPage GitHub callback recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams.mockReturnValue(new URLSearchParams());
    grantAdminRole();
  });

  it("invalidates GitHub queries when returning from GitHub connect", async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams("github=connected"));
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    render(
      <QueryClientProvider client={queryClient}>
        <SettingsPage initialTab="integrations" isAdmin={false} />
      </QueryClientProvider>,
      { wrapper: WebFeatureFlagProvider }
    );

    await waitFor(() =>
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: githubKeys.all,
      })
    );
    expect(mockToastSuccess).toHaveBeenCalledWith(
      "GitHub connected successfully"
    );
  });

  it("preserves URL params and skips invalidation on requires_confirmation", async () => {
    mockSearchParams.mockReturnValue(
      new URLSearchParams(
        "github=requires_confirmation&priorAccountId=1&priorAccountLogin=old&newAccountId=2&newAccountLogin=new&newInstallationId=99"
      )
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const replaceStateSpy = vi.spyOn(globalThis.history, "replaceState");

    render(
      <QueryClientProvider client={queryClient}>
        <SettingsPage initialTab="integrations" isAdmin={false} />
      </QueryClientProvider>,
      { wrapper: WebFeatureFlagProvider }
    );

    await waitFor(() => {
      expect(invalidateSpy).not.toHaveBeenCalled();
      expect(replaceStateSpy).not.toHaveBeenCalled();
    });
    expect(mockToastSuccess).not.toHaveBeenCalled();
    expect(mockToastError).not.toHaveBeenCalled();

    replaceStateSpy.mockRestore();
  });

  it.each([
    [GITHUB_ERROR_CODES.NOT_AUTHENTICATED, "Please sign in to connect GitHub."],
    [
      GITHUB_ERROR_CODES.NOT_CONFIGURED,
      "GitHub integration is not configured.",
    ],
    [
      GITHUB_ERROR_CODES.MISSING_PARAMS,
      "Invalid authorization request. Please try again.",
    ],
    [
      GITHUB_ERROR_CODES.INVALID_STATE,
      "Security validation failed. Please try again.",
    ],
    [
      GITHUB_ERROR_CODES.CONNECTION_FAILED,
      "Failed to connect to GitHub. Please try again.",
    ],
    [
      GITHUB_ERROR_CODES.OAUTH_FAILED,
      "Authorization failed. Please try again.",
    ],
    ["unknown_code", "An error occurred."],
  ])(
    "toasts the exact message for GitHub error code %s",
    async (code, message) => {
      mockSearchParams.mockReturnValue(
        new URLSearchParams({ github: "error", code })
      );
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });

      render(
        <QueryClientProvider client={queryClient}>
          <SettingsPage initialTab="integrations" isAdmin={false} />
        </QueryClientProvider>,
        { wrapper: WebFeatureFlagProvider }
      );

      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(message));
    }
  );

  it.each([
    ["an empty code", "github=error&code="],
    ["no code param at all", "github=error"],
  ])(
    "still toasts the generic error message with %s",
    async (_label, query) => {
      mockSearchParams.mockReturnValue(new URLSearchParams(query));
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });

      render(
        <QueryClientProvider client={queryClient}>
          <SettingsPage initialTab="integrations" isAdmin={false} />
        </QueryClientProvider>,
        { wrapper: WebFeatureFlagProvider }
      );

      await waitFor(() =>
        expect(mockToastError).toHaveBeenCalledWith("An error occurred.")
      );
    }
  );

  it.each(["__proto__", "constructor"])(
    "uses the generic error message for prototype key %s",
    async (code) => {
      mockSearchParams.mockReturnValue(
        new URLSearchParams({ github: "error", code })
      );
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });

      render(
        <QueryClientProvider client={queryClient}>
          <SettingsPage initialTab="integrations" isAdmin={false} />
        </QueryClientProvider>,
        { wrapper: WebFeatureFlagProvider }
      );

      await waitFor(() =>
        expect(mockToastError).toHaveBeenCalledWith("An error occurred.")
      );
    }
  );
});

describe("SettingsPage tab list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams.mockReturnValue(new URLSearchParams());
    grantAdminRole();
  });

  function renderSettings(isAdmin: boolean) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <SettingsPage initialTab="profile" isAdmin={isAdmin} />
      </QueryClientProvider>,
      { wrapper: WebFeatureFlagProvider }
    );
  }

  it("does not render an Admin tab for admins (FEA-3975)", () => {
    renderSettings(true);

    expect(
      screen.queryByRole("tab", { name: "Admin" })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "Custom Fields" })
    ).toBeInTheDocument();
  });

  it("gates the Custom Fields panel body behind the admin role, not just the tab", () => {
    denyAdminRole();
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <SettingsPage initialTab={SettingsTab.CustomFields} isAdmin={true} />
      </QueryClientProvider>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(screen.queryByText("custom-fields-panel")).not.toBeInTheDocument();
    expect(screen.getByText("Admins only")).toBeInTheDocument();
  });

  it("shows the Custom Fields panel body to an org owner who is not an admin", () => {
    grantOwnerRoleOnly();
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <SettingsPage initialTab={SettingsTab.CustomFields} isAdmin={true} />
      </QueryClientProvider>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(screen.getByText("custom-fields-panel")).toBeInTheDocument();
    expect(screen.queryByText("Admins only")).not.toBeInTheDocument();
  });

  it("labels the compute/integrations tab honestly (FEA-3976)", () => {
    renderSettings(false);

    expect(
      screen.getByRole("tab", { name: "Compute & Integrations" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "Integrations" })
    ).not.toBeInTheDocument();
  });

  it("does not render the empty More Integrations placeholder (FEA-3976)", () => {
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <SettingsPage initialTab={SettingsTab.Integrations} isAdmin={false} />
      </QueryClientProvider>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(screen.queryByText("More Integrations")).not.toBeInTheDocument();
  });
});

describe("SettingsPage embedded Clerk theming (FEA-3965)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams.mockReturnValue(new URLSearchParams());
    grantAdminRole();
  });

  it("renders UserProfile wired to the design-system embedded appearance", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <SettingsPage initialTab="profile" isAdmin={false} />
      </QueryClientProvider>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(mockUserProfile).toHaveBeenCalledWith(
      expect.objectContaining({ appearance: embeddedProfileAppearance })
    );
  });

  it("renders OrganizationProfile wired to the org embedded appearance", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <SettingsPage initialTab="organization" isAdmin={false} />
      </QueryClientProvider>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(mockOrganizationProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        appearance: embeddedOrganizationProfileAppearance,
      })
    );
  });
});

describe("SettingsPage card deep-link fragment", () => {
  const scrollIntoView = vi.fn();
  let originalScrollIntoView: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams.mockReturnValue(new URLSearchParams());
    grantAdminRole();
    originalScrollIntoView = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "scrollIntoView"
    );
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
      writable: true,
    });
  });

  afterEach(() => {
    if (originalScrollIntoView) {
      Object.defineProperty(
        Element.prototype,
        "scrollIntoView",
        originalScrollIntoView
      );
    } else {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
    globalThis.location.hash = "";
  });

  function renderSettings() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <SettingsPage initialTab={SettingsTab.Integrations} isAdmin />
      </QueryClientProvider>,
      { wrapper: WebFeatureFlagProvider }
    );
  }

  it("scrolls the fragment's card into view and focuses it after mount", () => {
    globalThis.location.hash = `#${CARD_ANCHOR}`;

    renderSettings();

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(document.activeElement?.id).toBe(CARD_ANCHOR);
  });

  it("leaves scroll position alone when the URL carries no fragment", () => {
    renderSettings();

    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(document.activeElement?.id).not.toBe(CARD_ANCHOR);
  });

  it("does not throw when the fragment names no card on the page", () => {
    globalThis.location.hash = "#no-such-card";

    renderSettings();

    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(screen.getByText("Settings")).toBeInTheDocument();
  });
});

describe("SettingsPage heading outline (ISS-5151)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams.mockReturnValue(new URLSearchParams());
    grantAdminRole();
  });

  it.each([
    {
      tab: SettingsTab.Profile,
      demoted: PROFILE_EMBED_HEADINGS,
    },
    {
      tab: SettingsTab.Organization,
      demoted: ORGANIZATION_EMBED_HEADINGS,
    },
  ])(
    "leaves the $tab tab with one level-1 heading and demotes the embed's",
    async ({ tab, demoted }) => {
      renderTab(tab);

      await waitFor(() =>
        expect(
          screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)
        ).toEqual(["Settings"])
      );
      expect(
        screen
          .getAllByRole("heading", { level: 2 })
          .map((h) => h.textContent)
          .filter((text) => demoted.includes(text ?? ""))
      ).toEqual(demoted);
    }
  );

  it.each([
    { tab: SettingsTab.CustomFields, label: "Custom Fields" },
    { tab: SettingsTab.Integrations, label: "Compute & Integrations" },
    { tab: SettingsTab.ApiKeys, label: "API Keys" },
  ])(
    "leaves the $tab tab — which embeds nothing — with its single page heading",
    async ({ tab, label }) => {
      renderTab(tab);

      expect(screen.getByRole("tab", { name: label })).toHaveAttribute(
        "aria-selected",
        "true"
      );
      await waitFor(() =>
        expect(
          screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)
        ).toEqual(["Settings"])
      );
    }
  );
});

const PROFILE_EMBED_HEADINGS = ["Account", "Profile details"];

const ORGANIZATION_EMBED_HEADINGS = ["Organization", "General"];

function EmbeddedAccountUiDouble({
  headings,
}: Readonly<{ headings: readonly string[] }>) {
  return (
    <div>
      {headings.map((heading) => (
        <h1 key={heading}>{heading}</h1>
      ))}
    </div>
  );
}

function renderTab(tab: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <SettingsPage initialTab={tab} isAdmin />
    </QueryClientProvider>,
    { wrapper: WebFeatureFlagProvider }
  );
}
