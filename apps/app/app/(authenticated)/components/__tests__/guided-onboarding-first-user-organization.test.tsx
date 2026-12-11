// @vitest-environment jsdom

/**
 * ISS-11090 (PRD-754 UAT). A signup started from Closedloop Desktop finishes in
 * the browser, where Clerk's own choose-organization session task creates the
 * organization before the guided takeover runs over the authorize route. The
 * takeover's organization step then offered CreateOrganization to that first
 * user, and the web host's create handler made a SECOND organization and
 * switched the session to it, so the run restarted at Welcome on the new one.
 *
 * Drives the REAL web host, shared host and transition hook over one
 * QueryClient. Stubbed: the transport (it echoes each accepted command the way
 * the transition service persists it), Clerk, navigation, and the leaf reads
 * the organization step does not route on.
 */

import "@repo/typescript-config/vitest-jsdom-setup";
import type {
  GuidedOnboardingSnapshot,
  GuidedOnboardingTransitionRequest,
} from "@repo/api/src/types/onboarding-guided";
import { guidedOnboardingTransitionRequestSchema } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  restoreOnboardingState,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  createInitialOnboardingState,
  KnownFlag,
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import {
  IDLE_INVITE_OUTCOME,
  UNKNOWN_ORGANIZATION_MEMBERS,
} from "@repo/app/onboarding/components/guided-onboarding-data";
import { ORGANIZATION_SLUG_CONFLICT_MESSAGE } from "@repo/app/organizations/lib/organization-slug-conflict";
import { ApiError } from "@repo/app/shared/api/api-error";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebGuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  resyncOrganizationIdentity: vi.fn(),
  createOrganization: vi.fn(),
  navigate: vi.fn(),
  organization: null as {
    id: string;
    name: string;
    update?: (params: { name: string; slug?: string }) => Promise<unknown>;
  } | null,
  organizationIds: [] as string[],
  setActive: vi.fn(),
  updateOrganization: vi.fn(),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({
    get: mocks.apiGet,
    post: mocks.apiPost,
    put: mocks.apiPut,
  }),
}));

vi.mock("@repo/auth/client", () => ({
  useClerk: () => ({ signOut: vi.fn(() => Promise.resolve()) }),
  useOrganization: () => ({ organization: mocks.organization }),
  useOrganizationList: () => ({
    createOrganization: mocks.createOrganization,
    setActive: mocks.setActive,
  }),
  useUser: () => ({
    user: {
      emailAddresses: [],
      primaryEmailAddress: { emailAddress: "ada@example.test" },
    },
  }),
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: mocks.navigate, replace: vi.fn() }),
}));

vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => TAKEOVER_PATH,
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

vi.mock("@repo/app/onboarding/hooks/use-detected-desktop-os", () => ({
  useDetectedDesktopOs: () => null,
}));

const TAKEOVER_PATH = "/acme/sessions";
const SNAPSHOT_PATH_PREFIX = "/onboarding/guided/snapshot";
const TRANSITION_PATH = "/onboarding/guided/transition";
const ORGANIZATION_NAME_LABEL = "Name";
const CLERK_TASK_ORGANIZATION = {
  id: "org_from_clerk_task",
  name: "Acme",
} as const;
const CREATED_ORGANIZATION_ID = "org_created";
const DATABASE_ORGANIZATION_ID = "org_db_acme";
const ME_PATH = "/me";
const ORGANIZATION_UPDATE_PATH = `/organizations/${DATABASE_ORGANIZATION_ID}`;
const GET_STARTED = /get started/i;
const CONTINUE = /^continue$/i;
const BACK = /^back$/i;
const CREATE_ORGANIZATION = /create organization/i;
const CHOOSE_HEADING = /choose an organization/i;
const CREATE_HEADING = /you're the first one here/i;
const ORGANIZATION_URL = "https://app.closedloop.ai/acme";
const ORGANIZATION_SAVE_FAILED =
  "We couldn't save your organization. Please try again.";

let server: GuidedOnboardingSnapshot;

function seedMembership(membership: OrganizationMembership) {
  server = {
    ...server,
    context: { ...server.context, membership },
  };
}

function firstRunSnapshot(): GuidedOnboardingSnapshot {
  return {
    attemptId: null,
    context: {
      accountProvider: AccountProvider.GitHub,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: false,
      githubConnected: true,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.No,
      teamInvited: false,
      tourCompleted: false,
    },
    experienceVariant: null,
    restoreOutcome: OnboardingRestoreOutcome.Absent,
    revision: 0,
    state: serializeOnboardingState(createInitialOnboardingState()),
  };
}

function parkOnCreateOrganization() {
  parkOn(OnboardingPhase.CreateOrganization, [OnboardingPhase.Welcome]);
}

function parkOnChooseOrganization() {
  parkOn(OnboardingPhase.ChooseOrganization, [OnboardingPhase.Welcome]);
}

function parkOn(phase: OnboardingPhase, history: OnboardingPhase[]) {
  const parked: GuidedOnboardingSnapshot = {
    ...server,
    attemptId: "attempt-1",
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 1,
    state: serializeOnboardingState({
      ...createInitialOnboardingState(),
      history,
      phase,
    }),
  };
  mocks.apiGet.mockImplementation((path: string) => {
    if (path.startsWith(SNAPSHOT_PATH_PREFIX)) {
      return Promise.resolve(parked);
    }
    if (path === ME_PATH) {
      return Promise.resolve({ organizationId: DATABASE_ORGANIZATION_ID });
    }
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
}

function renderWebTakeover(orgId: string | null) {
  let bump: () => void = () => undefined;
  function Harness() {
    const [, setTick] = useState(0);
    bump = () => setTick((tick) => tick + 1);
    return <WebGuidedOnboardingDialogHost />;
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <AuthAdapterProvider
          adapter={{
            ...createStaticAuthAdapter({
              isLoaded: true,
              orgId,
              userId: "user-a",
            }),
            useOrganizationIdentityResync: () =>
              mocks.resyncOrganizationIdentity,
          }}
        >
          <Harness />
        </AuthAdapterProvider>
      </FeatureFlagAdapterProvider>
    </QueryClientProvider>
  );
  return { rerender: () => act(() => bump()) };
}

function clerkTaskOrganization() {
  return {
    ...CLERK_TASK_ORGANIZATION,
    update: mocks.updateOrganization,
  };
}

function postedCommands(): GuidedOnboardingTransitionRequest[] {
  return mocks.apiPost.mock.calls
    .filter(([path]) => path === TRANSITION_PATH)
    .map(([, body]) => guidedOnboardingTransitionRequestSchema.parse(body));
}

function postedPhases(): OnboardingPhase[] {
  return postedCommands().map(
    (command) =>
      restoreOnboardingState(command.state, OnboardingHost.Web).state.phase
  );
}

describe("guided organization step for a first user (ISS-11090)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.organization = null;
    server = firstRunSnapshot();
    mocks.apiGet.mockImplementation((path: string) => {
      if (path.startsWith(SNAPSHOT_PATH_PREFIX)) {
        return Promise.resolve(server);
      }
      if (path === ME_PATH) {
        return Promise.resolve({ organizationId: DATABASE_ORGANIZATION_ID });
      }
      return Promise.reject(new Error(`unexpected GET ${path}`));
    });
    mocks.apiPost.mockImplementation((path: string, body: unknown) => {
      if (path !== TRANSITION_PATH) {
        return Promise.reject(new Error(`unexpected POST ${path}`));
      }
      const command = guidedOnboardingTransitionRequestSchema.parse(body);
      server = {
        ...server,
        attemptId: "attempt-1",
        experienceVariant: command.experienceVariant,
        restoreOutcome: OnboardingRestoreOutcome.Restored,
        revision: server.revision + 1,
        state: command.state,
      };
      return Promise.resolve(server);
    });
    mocks.organizationIds = [];
    mocks.createOrganization.mockImplementation(() => {
      mocks.organizationIds.push(CREATED_ORGANIZATION_ID);
      return Promise.resolve({ id: CREATED_ORGANIZATION_ID, setLogo: vi.fn() });
    });
    mocks.apiPut.mockImplementation(
      (_path: string, body: { name: string; slug: string }) => {
        if (mocks.organization) {
          mocks.organization = { ...mocks.organization, name: body.name };
        }
        return Promise.resolve({
          id: DATABASE_ORGANIZATION_ID,
          name: body.name,
          slug: body.slug,
        });
      }
    );
    mocks.resyncOrganizationIdentity.mockResolvedValue(undefined);
    mocks.updateOrganization.mockResolvedValue(undefined);
    mocks.setActive.mockResolvedValue(undefined);
  });

  it("goes on past the organization Clerk's signup task made, with no choose step and no second organization", async () => {
    mocks.organization = { ...CLERK_TASK_ORGANIZATION };
    renderWebTakeover(CLERK_TASK_ORGANIZATION.id);

    const takeover = await screen.findByRole("dialog");
    fireEvent.click(
      within(takeover).getByRole("button", { name: GET_STARTED })
    );

    await waitFor(() =>
      expect(postedPhases()).toEqual([OnboardingPhase.InviteTeam])
    );
    expect(
      screen.queryByRole("dialog", { name: CHOOSE_HEADING })
    ).not.toBeInTheDocument();
    expect(screen.queryByText(CREATE_HEADING)).not.toBeInTheDocument();
    expect(mocks.createOrganization).not.toHaveBeenCalled();
    expect(mocks.setActive).not.toHaveBeenCalled();
  });

  it("shows a run already parked on CreateOrganization the choose step", async () => {
    mocks.organization = { ...CLERK_TASK_ORGANIZATION };
    parkOnCreateOrganization();
    renderWebTakeover(CLERK_TASK_ORGANIZATION.id);

    const chooseStep = await screen.findByRole("dialog", {
      name: CHOOSE_HEADING,
    });
    fireEvent.click(within(chooseStep).getByRole("button", { name: CONTINUE }));

    await waitFor(() =>
      expect(postedPhases()).toEqual([OnboardingPhase.InviteTeam])
    );
    expect(mocks.createOrganization).not.toHaveBeenCalled();
    expect(mocks.setActive).not.toHaveBeenCalled();
  });

  it("still creates exactly one organization for a first user with none", async () => {
    renderWebTakeover(null);

    const takeover = await screen.findByRole("dialog");
    fireEvent.click(
      within(takeover).getByRole("button", { name: GET_STARTED })
    );

    await waitFor(() =>
      expect(postedPhases()).toEqual([OnboardingPhase.CreateOrganization])
    );
    const createStep = await screen.findByRole("dialog", {
      name: CREATE_HEADING,
    });
    fireEvent.change(
      within(createStep).getByLabelText(ORGANIZATION_NAME_LABEL),
      {
        target: { value: "Acme" },
      }
    );
    fireEvent.click(
      within(createStep).getByRole("button", { name: CREATE_ORGANIZATION })
    );

    await waitFor(() =>
      expect(postedPhases()).toEqual([
        OnboardingPhase.CreateOrganization,
        OnboardingPhase.InviteTeam,
      ])
    );
    expect(mocks.createOrganization).toHaveBeenCalledTimes(1);
    expect(mocks.createOrganization).toHaveBeenCalledWith({
      name: "Acme",
      slug: "acme",
    });
    expect(mocks.setActive).toHaveBeenCalledWith({
      organization: CREATED_ORGANIZATION_ID,
    });
  });

  it("names the organization Clerk's task made without creating a second", async () => {
    mocks.organization = clerkTaskOrganization();
    mocks.organizationIds = [CLERK_TASK_ORGANIZATION.id];
    parkOnChooseOrganization();
    renderWebTakeover(CLERK_TASK_ORGANIZATION.id);

    const chooseStep = await screen.findByRole("dialog", {
      name: CHOOSE_HEADING,
    });
    const nameField = within(chooseStep).getByLabelText(
      ORGANIZATION_NAME_LABEL
    );
    expect(nameField).toHaveValue(CLERK_TASK_ORGANIZATION.name);

    fireEvent.change(nameField, { target: { value: "Ada Labs" } });
    const slugField = within(chooseStep).getByLabelText("Slug");
    expect(slugField).toHaveValue("acme");
    fireEvent.change(slugField, { target: { value: "Ada Labs" } });
    expect(slugField).toHaveValue("ada-labs");

    fireEvent.click(within(chooseStep).getByRole("button", { name: CONTINUE }));

    await waitFor(() =>
      expect(mocks.apiPut).toHaveBeenCalledWith(ORGANIZATION_UPDATE_PATH, {
        name: "Ada Labs",
        slug: "ada-labs",
      })
    );
    expect(mocks.updateOrganization).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(mocks.resyncOrganizationIdentity).toHaveBeenCalledWith("ada-labs")
    );
    await waitFor(() =>
      expect(postedPhases()).toEqual([OnboardingPhase.InviteTeam])
    );
    expect(mocks.createOrganization).not.toHaveBeenCalled();
    expect(mocks.setActive).not.toHaveBeenCalled();
    expect(mocks.organizationIds).toEqual([CLERK_TASK_ORGANIZATION.id]);
  });

  it("shows the organization's name when the Clerk read lands after the step", async () => {
    mocks.organization = null;
    parkOnChooseOrganization();
    const takeoverHandle = renderWebTakeover(CLERK_TASK_ORGANIZATION.id);
    const chooseStep = await screen.findByRole("dialog", {
      name: CHOOSE_HEADING,
    });

    mocks.organization = clerkTaskOrganization();
    takeoverHandle.rerender();

    await waitFor(() =>
      expect(
        within(chooseStep).getByLabelText(ORGANIZATION_NAME_LABEL)
      ).toHaveValue(CLERK_TASK_ORGANIZATION.name)
    );
  });

  it("withholds the naming affordance from a member of an existing organization", async () => {
    mocks.organization = clerkTaskOrganization();
    seedMembership(OrganizationMembership.ExistingMember);
    parkOnChooseOrganization();
    renderWebTakeover(CLERK_TASK_ORGANIZATION.id);

    const chooseStep = await screen.findByRole("dialog", {
      name: CHOOSE_HEADING,
    });
    expect(
      within(chooseStep).getByText(CLERK_TASK_ORGANIZATION.name)
    ).toBeInTheDocument();
    expect(
      within(chooseStep).queryByLabelText(ORGANIZATION_NAME_LABEL)
    ).toBeNull();
  });

  it("keeps the first user on the step when the rename fails", async () => {
    mocks.organization = clerkTaskOrganization();
    mocks.apiPut.mockRejectedValue(new Error("slug taken"));
    parkOnChooseOrganization();
    renderWebTakeover(CLERK_TASK_ORGANIZATION.id);

    const chooseStep = await screen.findByRole("dialog", {
      name: CHOOSE_HEADING,
    });
    fireEvent.change(
      within(chooseStep).getByLabelText(ORGANIZATION_NAME_LABEL),
      {
        target: { value: "Ada Labs" },
      }
    );
    fireEvent.click(within(chooseStep).getByRole("button", { name: CONTINUE }));

    expect(
      await within(chooseStep).findByText(ORGANIZATION_SAVE_FAILED)
    ).toBeInTheDocument();
    expect(postedPhases()).toEqual([]);
  });

  it("names a taken slug when the rename comes back as a conflict", async () => {
    mocks.organization = clerkTaskOrganization();
    mocks.apiPut.mockRejectedValue(new ApiError("Slug is unavailable", 409));
    parkOnChooseOrganization();
    renderWebTakeover(CLERK_TASK_ORGANIZATION.id);

    const chooseStep = await screen.findByRole("dialog", {
      name: CHOOSE_HEADING,
    });
    fireEvent.change(
      within(chooseStep).getByLabelText(ORGANIZATION_NAME_LABEL),
      {
        target: { value: "Ada Labs" },
      }
    );
    fireEvent.click(within(chooseStep).getByRole("button", { name: CONTINUE }));

    expect(
      await within(chooseStep).findByText(ORGANIZATION_SLUG_CONFLICT_MESSAGE)
    ).toBeInTheDocument();
    expect(within(chooseStep).queryByText(ORGANIZATION_SAVE_FAILED)).toBeNull();
    expect(postedPhases()).toEqual([]);
  });

  it("clears a rename failure across a Back and Start round trip", async () => {
    mocks.organization = clerkTaskOrganization();
    mocks.apiPut.mockRejectedValue(new Error("slug taken"));
    parkOnChooseOrganization();
    renderWebTakeover(CLERK_TASK_ORGANIZATION.id);

    const chooseStep = await screen.findByRole("dialog", {
      name: CHOOSE_HEADING,
    });
    fireEvent.change(
      within(chooseStep).getByLabelText(ORGANIZATION_NAME_LABEL),
      {
        target: { value: "Ada Labs" },
      }
    );
    fireEvent.click(within(chooseStep).getByRole("button", { name: CONTINUE }));
    expect(
      await within(chooseStep).findByText(ORGANIZATION_SAVE_FAILED)
    ).toBeInTheDocument();

    fireEvent.click(within(chooseStep).getByRole("button", { name: BACK }));
    await screen.findByRole("button", { name: GET_STARTED });
    expect(screen.queryByText(ORGANIZATION_SAVE_FAILED)).toBeNull();
  });

  it("advances a first user who edits nothing without any write", async () => {
    mocks.organization = clerkTaskOrganization();
    parkOnChooseOrganization();
    renderWebTakeover(CLERK_TASK_ORGANIZATION.id);

    const chooseStep = await screen.findByRole("dialog", {
      name: CHOOSE_HEADING,
    });
    await waitFor(() =>
      expect(
        within(chooseStep).getByLabelText(ORGANIZATION_NAME_LABEL)
      ).toHaveValue(CLERK_TASK_ORGANIZATION.name)
    );
    fireEvent.click(within(chooseStep).getByRole("button", { name: CONTINUE }));

    await waitFor(() =>
      expect(postedPhases()).toEqual([OnboardingPhase.InviteTeam])
    );
    expect(mocks.apiPut).not.toHaveBeenCalled();
    expect(mocks.resyncOrganizationIdentity).not.toHaveBeenCalled();
  });

  it("states the organization URL as https", async () => {
    renderWebTakeover(null);

    const takeover = await screen.findByRole("dialog");
    fireEvent.click(
      within(takeover).getByRole("button", { name: GET_STARTED })
    );

    const createStep = await screen.findByRole("dialog", {
      name: CREATE_HEADING,
    });

    expect(
      within(createStep).getByRole("link", { name: ORGANIZATION_URL })
    ).toHaveAttribute("href", ORGANIZATION_URL);
  });
});
