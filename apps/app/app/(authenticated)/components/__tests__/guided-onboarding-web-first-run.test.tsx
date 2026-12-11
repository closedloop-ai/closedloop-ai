// @vitest-environment jsdom

/**
 * ISS-11072 / ISS-11143: a first-run Web reader stays on the page they
 * opened, under the guided takeover, and is never routed to `/onboarding`.
 * Drives the REAL web host, shared host and snapshot query over one QueryClient
 * beside the content region, as the authenticated layout mounts them. Stubbed: the
 * transport, Clerk, navigation, and the leaf reads the takeover's first
 * screens do not route on.
 */

import "@repo/typescript-config/vitest-jsdom-setup";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  KnownFlag,
  OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import {
  IDLE_INVITE_OUTCOME,
  UNKNOWN_ORGANIZATION_MEMBERS,
} from "@repo/app/onboarding/components/guided-onboarding-data";
import { guidedOnboardingKeys } from "@repo/app/onboarding/hooks/use-guided-onboarding";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import {
  queryRetryDelay,
  shouldRetryQuery,
} from "@repo/app/shared/query/query-client";
import {
  type DefaultOptions,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { WebGuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";

const ME_PATH = "/me";
const CURRENT_USER = { id: "user-a", organizationId: "org-db-a" };

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  navigate: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: mocks.apiGet, post: vi.fn() }),
}));

vi.mock("@repo/auth/client", () => ({
  useClerk: () => ({ signOut: vi.fn(() => Promise.resolve()) }),
  useOrganization: () => ({ organization: { name: "Acme" } }),
  useOrganizationList: () => ({
    createOrganization: vi.fn(),
    setActive: vi.fn(),
  }),
  useUser: () => ({
    user: {
      emailAddresses: [],
      primaryEmailAddress: { emailAddress: "ada@example.test" },
    },
  }),
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: mocks.navigate, replace: mocks.replace }),
}));

vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => DASHBOARD_PATH,
}));

vi.mock("@repo/app/github/hooks/use-github-integration", () => ({
  useGitHubIntegrationStatus: () => ({ data: null }),
}));

vi.mock("@/hooks/use-github-authorize-href", () => ({
  useGitHubAuthorizeHref: () => "/github/connect",
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useNavOrgSlug: () => "acme",
}));

vi.mock("@repo/app/onboarding/hooks/use-onboarding-invite-team", () => ({
  useOnboardingInviteTeam: () => ({
    invite: vi.fn(),
    invitedEmails: [],
    outcome: IDLE_INVITE_OUTCOME,
  }),
}));

vi.mock(
  "@repo/app/onboarding/hooks/use-onboarding-organization-members",
  () => ({
    useOnboardingOrganizationMembers: () => UNKNOWN_ORGANIZATION_MEMBERS,
  })
);

vi.mock("@repo/app/shared/settings-host/use-local-sync-policy", () => ({
  useLocalSyncPolicy: () => ({
    isWriting: false,
    state: { status: "loading" },
    supported: false,
    write: vi.fn(),
    writeOutcome: null,
  }),
}));

describe("guided first run on Web (ISS-11072, ISS-11143)", () => {
  let mounts = 0;

  beforeEach(() => {
    vi.clearAllMocks();
    mounts = 0;
  });

  it("keeps a new organization's reader on the Dashboard under the Welcome takeover, through a background refetch", async () => {
    let answerSnapshot: () => void = () => undefined;
    const snapshotAnswered = new Promise<void>((resolve) => {
      answerSnapshot = resolve;
    });
    serve(FRESH_RUN, Promise.resolve(), snapshotAnswered);
    const queryClient = renderShell();

    await waitFor(() =>
      expect(
        mocks.apiGet.mock.calls.some(([path]) =>
          String(path).startsWith(SNAPSHOT_PATH_PREFIX)
        )
      ).toBe(true)
    );
    expect(screen.getByText(CONTENT_TEXT)).toBeInTheDocument();
    await act(async () => {
      answerSnapshot();
      await snapshotAnswered;
    });

    const takeover = await screen.findByRole("dialog");
    expect(
      within(takeover).getByText(WELCOME_HEADING_TEXT)
    ).toBeInTheDocument();
    expect(await screen.findByText(CONTENT_TEXT)).toBeInTheDocument();

    let answerRefetch: () => void = () => undefined;
    const refetched = new Promise<void>((resolve) => {
      answerRefetch = resolve;
    });
    const readsBefore = mocks.apiGet.mock.calls.length;
    serve(FRESH_RUN, refetched);
    act(() => {
      queryClient.invalidateQueries();
    });
    await waitFor(() =>
      expect(
        mocks.apiGet.mock.calls
          .slice(readsBefore)
          .map((call) => String(call[0]))
          .map((path) =>
            path.startsWith(SNAPSHOT_PATH_PREFIX) ? SNAPSHOT_PATH_PREFIX : path
          )
          .sort()
      ).toEqual([ME_PATH, SNAPSHOT_PATH_PREFIX].sort())
    );
    expect(screen.getByText(CONTENT_TEXT)).toBeInTheDocument();

    await act(async () => {
      answerRefetch();
      await refetched;
    });
    expect(screen.getByText(CONTENT_TEXT)).toBeInTheDocument();
    expect(mounts).toBe(1);
  });

  it("opens the Welcome takeover once a failed guided read's retry answers", {
    timeout: 10_000,
  }, async () => {
    let guidedReads = 0;
    mocks.apiGet.mockImplementation((path: string) => {
      if (path === ME_PATH) {
        return Promise.resolve(CURRENT_USER);
      }
      guidedReads += 1;
      return guidedReads === 1
        ? Promise.reject(new TypeError("Failed to fetch"))
        : Promise.resolve(FRESH_RUN);
    });
    const queryClient = renderShell({
      retry: shouldRetryQuery,
      retryDelay: queryRetryDelay,
    });

    await waitFor(() =>
      expect(
        queryClient.getQueryState(
          guidedOnboardingKeys.snapshot(OnboardingHost.Web, "org-a", "user-a")
        )?.fetchFailureCount
      ).toBe(1)
    );
    expect(guidedReads).toBe(1);

    const takeover = await screen.findByRole("dialog", undefined, {
      timeout: 5000,
    });
    expect(
      within(takeover).getByText(WELCOME_HEADING_TEXT)
    ).toBeInTheDocument();
    expect(await screen.findByText(CONTENT_TEXT)).toBeInTheDocument();
    expect(guidedReads).toBe(2);
  });

  it("resumes a run persisted mid-takeover", async () => {
    serve(RUN_PARKED_ON_INVITE);
    renderShell();

    const takeover = await screen.findByRole("dialog");
    expect(within(takeover).getByText(INVITE_HEADING_TEXT)).toBeInTheDocument();
    expect(await screen.findByText(CONTENT_TEXT)).toBeInTheDocument();
  });

  function ContentRegion() {
    useEffect(() => {
      mounts += 1;
    }, []);
    return <div>{CONTENT_TEXT}</div>;
  }

  function renderShell(
    queries: DefaultOptions["queries"] = { retry: false }
  ): QueryClient {
    const queryClient = new QueryClient({ defaultOptions: { queries } });
    render(
      <QueryClientProvider client={queryClient}>
        <AuthAdapterProvider
          adapter={createStaticAuthAdapter({
            isLoaded: true,
            orgId: "org-a",
            userId: "user-a",
          })}
        >
          <WebGuidedOnboardingDialogHost />
          <ContentRegion />
        </AuthAdapterProvider>
      </QueryClientProvider>,
      { wrapper: WebFeatureFlagProvider }
    );
    return queryClient;
  }
});

const DASHBOARD_PATH = "/acme/dashboard";
const SNAPSHOT_PATH_PREFIX = "/onboarding/guided/snapshot";
const CONTENT_TEXT = "content region";
const WELCOME_HEADING_TEXT = "Discover how you (and your team) build with AI.";
const INVITE_HEADING_TEXT = "Invite people you build with";

const FRESH_RUN = snapshot(
  {
    accountProvider: null,
    history: [],
    organizationEstablished: false,
    phase: OnboardingPhase.Welcome,
    resuming: false,
  },
  { attemptId: null, revision: 0 }
);

const RUN_PARKED_ON_INVITE = snapshot(
  {
    accountProvider: AccountProvider.GitHub,
    history: [OnboardingPhase.Welcome, OnboardingPhase.CreateOrganization],
    organizationEstablished: true,
    phase: OnboardingPhase.InviteTeam,
    resuming: false,
  },
  { attemptId: "attempt-1", revision: 3 }
);

function serve(
  guidedRun: GuidedOnboardingSnapshot,
  answered: Promise<void> = Promise.resolve(),
  guidedAnswered: Promise<void> = answered
) {
  mocks.apiGet.mockImplementation(async (path: string) => {
    await answered;
    if (path.startsWith(SNAPSHOT_PATH_PREFIX)) {
      await guidedAnswered;
      return guidedRun;
    }
    if (path === ME_PATH) {
      return CURRENT_USER;
    }
    throw new Error(`unexpected GET ${path}`);
  });
}

function snapshot(
  state: OnboardingMachineState,
  attempt: { attemptId: string | null; revision: number }
): GuidedOnboardingSnapshot {
  const persisted = attempt.attemptId !== null;
  return {
    attemptId: attempt.attemptId,
    context: {
      accountProvider: AccountProvider.GitHub,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: false,
      githubConnected: false,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.No,
      teamInvited: false,
      tourCompleted: false,
    },
    experienceVariant: persisted ? WorkspaceExperience.V2 : null,
    restoreOutcome: persisted
      ? OnboardingRestoreOutcome.Restored
      : OnboardingRestoreOutcome.Absent,
    revision: attempt.revision,
    state: serializeOnboardingState(state),
  };
}
