// @vitest-environment jsdom

import { GUIDED_ONBOARDING_FIRST_RUN_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import type { OnboardingJoinableOrganization } from "@repo/app/onboarding/components/guided-onboarding-data";
import { OnboardingJoinAuthority } from "@repo/app/onboarding/components/guided-onboarding-data";
import type { OrganizationDetails } from "@repo/app/onboarding/components/guided-onboarding-types";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { WebGuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";

type CapturedGuidedHostProps = {
  allowStagedOrganizationLogo?: boolean;
  discovery?: unknown;
  brand?: ReactNode;
  joinableOrganization?: OnboardingJoinableOrganization;
  pendingOrganizationInvitation?: {
    join: { authority: string; id: string };
    name: string;
  };
  onCreateOrganization?: (
    organization: OrganizationDetails
  ) => Promise<void> | void;
  onJoinOrganization?: (join: {
    authority: string;
    id: string;
  }) => Promise<void> | void;
  onRetryJoinableOrganizationLookup?: () => Promise<void> | void;
};

function membershipPage(names: string[]) {
  return {
    data: names.map((name) => ({
      organization: { id: `org_${name.replace(/\s/g, "_")}`, name },
    })),
    isError: false,
    isFetching: false,
    isLoading: false,
    revalidate: mocks.revalidateMemberships,
  };
}

function quietEmptyPage() {
  return {
    count: 0,
    data: [],
    isError: false,
    isFetching: false,
    isLoading: false,
  };
}

function setOnline(online: boolean) {
  Object.defineProperty(globalThis.navigator, "onLine", {
    configurable: true,
    value: online,
    writable: true,
  });
}

function fetchingPage() {
  return { data: [], isError: false, isFetching: true, isLoading: true };
}

function invitationPage(names: string[]) {
  return {
    data: names.map((name) => ({
      accept: mocks.acceptInvitation,
      id: `inv_${name.replace(/\s/g, "_")}`,
      publicOrganizationData: { id: `org_${name.replace(/\s/g, "_")}`, name },
    })),
    isError: false,
    isFetching: false,
    isLoading: false,
    revalidate: mocks.revalidateInvitations,
  };
}

function renderAfterLookupReports(settled: {
  invitations?: unknown;
  memberships?: unknown;
}) {
  mocks.userMemberships = fetchingPage();
  mocks.userInvitations = fetchingPage();

  const view = render(hostTree(), { wrapper: WebFeatureFlagProvider });
  mocks.userMemberships = settled.memberships ?? membershipPage([]);
  mocks.userInvitations = settled.invitations ?? invitationPage([]);
  view.rerender(hostTree());
}

const mocks = vi.hoisted(() => ({
  acceptInvitation: vi.fn(),
  apiGet: vi.fn(),
  apiPut: vi.fn(),
  createOrganization: vi.fn(),
  firstRunEnabled: true,
  organizationListRequest: vi.fn(),
  revalidateInvitations: vi.fn(),
  revalidateMemberships: vi.fn(),
  organizationListLoaded: true,
  organizationLoaded: true,
  userInvitations: null as unknown,
  userMemberships: null as unknown,
  githubStatus: { data: null },
  guidedHostProps: null as CapturedGuidedHostProps | null,
  navigate: vi.fn(),
  organization: null as { name?: string } | null,
  pathname: "/acme/dashboard",
  setActive: vi.fn(),
  setLogo: vi.fn(),
  signOut: vi.fn(),
  slug: "acme",
  user: {
    emailAddresses: [],
    primaryEmailAddress: { emailAddress: "ada@example.test" },
  },
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({
    get: mocks.apiGet,
    post: vi.fn(),
    put: mocks.apiPut,
  }),
}));

vi.mock(
  "@repo/app/onboarding/components/guided-onboarding-dialog-host",
  () => ({
    GuidedOnboardingDialogHost: (props: CapturedGuidedHostProps) => {
      mocks.guidedHostProps = props;
      return null;
    },
  })
);

vi.mock("@repo/app/github/hooks/use-github-integration", () => ({
  useGitHubIntegrationStatus: () => mocks.githubStatus,
}));

vi.mock("@repo/analytics/client", () => ({
  useFeatureFlag: (key: string) =>
    key === GUIDED_ONBOARDING_FIRST_RUN_FLAG_KEY
      ? { enabled: mocks.firstRunEnabled }
      : undefined,
}));

vi.mock("@repo/auth/client", () => ({
  useClerk: () => ({ signOut: mocks.signOut }),
  useOrganization: () => ({
    isLoaded: mocks.organizationLoaded,
    organization: mocks.organization,
  }),
  useOrganizationList: (request?: unknown) => {
    mocks.organizationListRequest(request);
    return {
      createOrganization: mocks.createOrganization,
      isLoaded: mocks.organizationListLoaded,
      setActive: mocks.setActive,
      userInvitations: mocks.userInvitations,
      userMemberships: mocks.userMemberships,
    };
  },
  useUser: () => ({ user: mocks.user }),
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: mocks.navigate }),
}));

vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => mocks.pathname,
}));

vi.mock("@/hooks/use-github-authorize-href", () => ({
  useGitHubAuthorizeHref: () => "/github/connect",
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useNavOrgSlug: () => mocks.slug,
}));

describe("WebGuidedOnboardingDialogHost", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    setOnline(true);
    mocks.guidedHostProps = null;
    mocks.organization = null;
    mocks.firstRunEnabled = true;
    mocks.organizationLoaded = true;
    mocks.organizationListLoaded = true;
    mocks.userMemberships = membershipPage([]);
    mocks.userInvitations = invitationPage([]);
    mocks.pathname = "/acme/dashboard";
    mocks.slug = "acme";
    mocks.user = {
      emailAddresses: [],
      primaryEmailAddress: { emailAddress: "ada@example.test" },
    };
    mocks.createOrganization.mockResolvedValue({
      id: "org_created",
      setLogo: mocks.setLogo,
    });
    mocks.setLogo.mockResolvedValue({ id: "org_created" });
    mocks.setActive.mockResolvedValue(undefined);
    mocks.revalidateMemberships.mockResolvedValue(undefined);
    mocks.revalidateInvitations.mockResolvedValue(undefined);
    mocks.acceptInvitation.mockResolvedValue({
      publicOrganizationData: { id: "org_accepted" },
    });
    mocks.apiGet.mockResolvedValue({
      id: "user-a",
      organizationId: "org-db-a",
    });
  });

  it("hands the wizard the full brand lockup: one mark then one wordmark", () => {
    renderHost();

    const { container } = render(<div>{expectGuidedHostProps().brand}</div>, {
      wrapper: WebFeatureFlagProvider,
    });
    const lockup = container.firstElementChild?.firstElementChild;
    const parts = [...(lockup?.children ?? [])];

    expect(parts.map((part) => part.tagName.toLowerCase())).toEqual([
      "svg",
      "span",
    ]);
    expect(parts[1]?.textContent).toBe("Closedloop.ai");

    expect(parts[0]?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll("svg")).toHaveLength(1);
  });

  it("hands the wizard no locally-measured discovery, so it can list no sources", () => {
    renderHost();

    expect("discovery" in expectGuidedHostProps()).toBe(false);
  });

  it("persists created organization details and staged logo through Clerk", async () => {
    renderHost();

    const props = expectGuidedHostProps();
    const logoFile = new File(["logo"], "logo.png", { type: "image/png" });
    await props.onCreateOrganization?.({
      logoFile,
      name: "Acme Research",
      slug: "acme-research",
    });

    expect(props.allowStagedOrganizationLogo).toBe(true);
    expect(mocks.createOrganization).toHaveBeenCalledWith({
      name: "Acme Research",
      slug: "acme-research",
    });
    expect(mocks.setLogo).toHaveBeenCalledWith({ file: logoFile });
    expect(mocks.setActive).toHaveBeenCalledWith({
      organization: "org_created",
    });
  });

  it("states a settled, empty organization lookup as none rather than as a pending one", () => {
    renderAfterLookupReports({});

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "none",
    });
  });

  // ISS-15004 (PRD-856 R10.3): an account already acting in an organization,
  // typically a self-created empty one, still has its pending invitation offered.
  it("offers a pending invitation beside an active organization", () => {
    mocks.organization = { name: "Self Made" };
    renderAfterLookupReports({ invitations: invitationPage(["Acme Co"]) });

    expect(expectGuidedHostProps().pendingOrganizationInvitation).toEqual({
      join: { authority: "invitation", id: "inv_Acme_Co" },
      name: "Acme Co",
    });
  });

  it("offers no invitation when no organization is active, where the Join row already carries it", () => {
    mocks.organization = null;
    renderAfterLookupReports({ invitations: invitationPage(["Acme Co"]) });

    expect(
      expectGuidedHostProps().pendingOrganizationInvitation
    ).toBeUndefined();
  });

  it("offers no invitation to an active organization with nothing pending", () => {
    mocks.organization = { name: "Self Made" };
    renderAfterLookupReports({});

    expect(
      expectGuidedHostProps().pendingOrganizationInvitation
    ).toBeUndefined();
  });

  it("keeps the pending arm while the membership lookup has not reported", () => {
    mocks.userMemberships = fetchingPage();

    render(hostTree(), { wrapper: WebFeatureFlagProvider });

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "unknown",
    });
  });

  it("keeps the pending arm while the invitation lookup has not reported", () => {
    mocks.userInvitations = fetchingPage();

    render(hostTree(), { wrapper: WebFeatureFlagProvider });

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "unknown",
    });
  });

  it("keeps the pending arm until the organization list itself has loaded", () => {
    mocks.organizationListLoaded = false;

    renderAfterLookupReports({});

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "unknown",
    });
  });

  it("keeps the pending arm until the active organization has loaded", () => {
    mocks.organizationLoaded = false;

    renderAfterLookupReports({});

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "unknown",
    });
  });

  it("reports a failed membership read as unavailable, never as an empty one", () => {
    renderAfterLookupReports({
      memberships: { ...membershipPage([]), isError: true },
    });

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "unavailable",
    });
  });

  it("reports a failed invitation read as unavailable, never as an empty one", () => {
    renderAfterLookupReports({
      invitations: { ...invitationPage([]), isError: true },
    });

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "unavailable",
    });
  });

  it("re-reads both Clerk lists when the failed-lookup arm retries", async () => {
    renderAfterLookupReports({
      memberships: { ...membershipPage([]), isError: true },
    });

    await expectGuidedHostProps().onRetryJoinableOrganizationLookup?.();

    expect(mocks.revalidateMemberships).toHaveBeenCalledTimes(1);
    expect(mocks.revalidateInvitations).toHaveBeenCalledTimes(1);
  });

  it("keeps the failure arm, marked retrying, while a failed read is re-fetched", () => {
    renderAfterLookupReports({
      memberships: { ...membershipPage([]), isError: true, isFetching: true },
    });

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      lookupRetrying: true,
      status: "unavailable",
    });
  });

  it("leaves the failure arm unmarked while no re-read is in flight", () => {
    renderAfterLookupReports({
      memberships: { ...membershipPage([]), isError: true, isFetching: false },
    });

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "unavailable",
    });
  });

  it("offers a membership the account holds outside its active organization", () => {
    renderAfterLookupReports({
      memberships: membershipPage(["Acme Research"]),
    });

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      join: {
        authority: OnboardingJoinAuthority.Membership,
        id: "org_Acme_Research",
      },
      name: "Acme Research",
      status: "available",
    });
  });

  it("activates a membership when the reader presses Join", async () => {
    renderAfterLookupReports({
      memberships: membershipPage(["Acme Research"]),
    });

    await expectGuidedHostProps().onJoinOrganization?.({
      authority: OnboardingJoinAuthority.Membership,
      id: "org_Acme_Research",
    });

    expect(mocks.setActive).toHaveBeenCalledWith({
      organization: "org_Acme_Research",
    });
    expect(mocks.acceptInvitation).not.toHaveBeenCalled();
  });

  it("accepts an invitation before activating its organization", async () => {
    renderAfterLookupReports({
      invitations: invitationPage(["Acme Research"]),
    });

    await expectGuidedHostProps().onJoinOrganization?.({
      authority: OnboardingJoinAuthority.Invitation,
      id: "inv_Acme_Research",
    });

    expect(mocks.acceptInvitation).toHaveBeenCalledTimes(1);
    expect(mocks.setActive).toHaveBeenCalledWith({
      organization: "org_accepted",
    });
  });

  it("rejects rather than silently succeeding when the invitation is gone", async () => {
    renderAfterLookupReports({
      invitations: invitationPage(["Acme Research"]),
    });

    await expect(
      expectGuidedHostProps().onJoinOrganization?.({
        authority: OnboardingJoinAuthority.Invitation,
        id: "inv_revoked",
      })
    ).rejects.toThrow("That invitation is no longer available.");
    expect(mocks.setActive).not.toHaveBeenCalled();
  });

  it("propagates a failed activation instead of reporting a join it did not make", async () => {
    mocks.setActive.mockRejectedValue(new Error("clerk down"));
    renderAfterLookupReports({
      memberships: membershipPage(["Acme Research"]),
    });

    await expect(
      expectGuidedHostProps().onJoinOrganization?.({
        authority: OnboardingJoinAuthority.Membership,
        id: "org_Acme_Research",
      })
    ).rejects.toThrow("clerk down");
  });

  it("offers an organization the account was invited to", () => {
    renderAfterLookupReports({
      invitations: invitationPage(["Acme Research"]),
    });

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      join: {
        authority: OnboardingJoinAuthority.Invitation,
        id: "inv_Acme_Research",
      },
      name: "Acme Research",
      status: "available",
    });
  });

  it("names the active organization ahead of the lookup, with no join target", () => {
    mocks.organization = { name: "Acme" };

    renderAfterLookupReports({
      memberships: membershipPage(["Acme Research"]),
    });

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      name: "Acme",
      status: "available",
    });
  });

  it("does not mistake a paused, never-run lookup for a settled empty one", () => {
    setOnline(false);
    mocks.userMemberships = quietEmptyPage();
    mocks.userInvitations = quietEmptyPage();

    render(hostTree(), { wrapper: WebFeatureFlagProvider });

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "unknown",
    });
  });

  it("keeps the pending arm when a started lookup pauses before it answers", () => {
    mocks.userMemberships = fetchingPage();
    mocks.userInvitations = fetchingPage();
    const view = render(hostTree(), { wrapper: WebFeatureFlagProvider });
    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "unknown",
    });

    setOnline(false);
    mocks.userMemberships = quietEmptyPage();
    mocks.userInvitations = quietEmptyPage();
    view.rerender(hostTree());

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "unknown",
    });
  });

  it("reads a warm cache hit with nothing in flight as a settled empty lookup", () => {
    mocks.userMemberships = quietEmptyPage();
    mocks.userInvitations = quietEmptyPage();

    render(hostTree(), { wrapper: WebFeatureFlagProvider });

    expect(expectGuidedHostProps().joinableOrganization).toEqual({
      status: "none",
    });
  });

  it("requests the membership and invitation lists once the gate is open", () => {
    render(hostTree(), { wrapper: WebFeatureFlagProvider });

    expect(mocks.organizationListRequest).toHaveBeenCalledWith({
      userInvitations: true,
      userMemberships: true,
    });
  });
});

function renderHost() {
  render(hostTree(), { wrapper: WebFeatureFlagProvider });
}

function hostTree() {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
        <WebGuidedOnboardingDialogHost />
      </AuthAdapterProvider>
    </QueryClientProvider>
  );
}

function expectGuidedHostProps(): CapturedGuidedHostProps {
  if (!mocks.guidedHostProps) {
    throw new Error("Guided host props were not captured.");
  }
  return mocks.guidedHostProps;
}
