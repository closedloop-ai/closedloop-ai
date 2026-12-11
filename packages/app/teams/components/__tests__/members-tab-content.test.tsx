import { TeamRole } from "@repo/api/src/types/teams";
import { ONBOARDING_RETRY_COPY } from "@repo/app/onboarding/components/onboarding-retry-copy";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MembersTabContent } from "../members-tab-content";
import {
  type TeamMemberDraft,
  type TeamModalState,
  TeamModalTab,
} from "../use-team-modal";
import { makeUser } from "./team-fixtures";

afterEach(cleanup);

const BOB_OPTION = /bob Tester/;

const ADA = makeUser("ada");
const BOB = makeUser("bob");

function draft(
  userId: string,
  role: TeamRole = TeamRole.Member
): TeamMemberDraft {
  const user = makeUser(userId);
  return {
    draftId: `draft-${userId}`,
    role,
    teamMemberId: `member-${userId}`,
    user: {
      avatarUrl: user.avatarUrl,
      email: user.email,
      firstName: user.firstName,
      id: user.id,
      lastName: user.lastName,
    },
    userId,
  };
}

function state(overrides: Partial<TeamModalState> = {}): TeamModalState {
  return {
    activeTab: TeamModalTab.Members,
    availableUsers: [BOB],
    canManageMembers: true,
    configuredRepos: [],
    configuredReposUnavailable: false,
    currentUser: ADA,
    disableSubmit: false,
    error: null,
    handleAddMember: vi.fn(),
    handleClose: vi.fn(),
    handleDeleteTeam: vi.fn(),
    handleSubmit: vi.fn(),
    hasUnsavedChanges: false,
    isCreateOwnerPending: false,
    isCreateOwnerRetrying: false,
    isCreateOwnerUnavailable: false,
    isCurrentUserTeamAdmin: true,
    isDeleting: false,
    isEditMembersUnavailable: false,
    isEditMode: true,
    isSubmitting: false,
    loadingConfiguredRepos: false,
    loadingMembers: false,
    loadingUsers: false,
    memberDrafts: [draft("ada", TeamRole.Admin)],
    name: "Engineering",
    orgUsersPending: false,
    repoDrafts: [],
    retryCreateOwner: vi.fn(),
    selectedRole: TeamRole.Member,
    selectedUserId: "",
    setActiveTab: vi.fn(),
    setName: vi.fn(),
    setSelectedRole: vi.fn(),
    setSelectedUserId: vi.fn(),
    setShowDeleteDialog: vi.fn(),
    showDeleteDialog: false,
    showRepositoriesTab: false,
    stageAddRepo: vi.fn(),
    stageMemberRoleChange: vi.fn(),
    stageRemoveMember: vi.fn(),
    stageRemoveRepo: vi.fn(),
    stageSetPrimary: vi.fn(),
    stageToggleDefault: vi.fn(),
    team: undefined,
    usersError: null,
    usersUnavailable: false,
    ...overrides,
  };
}

function addButton() {
  return screen.getByRole("button", { name: "Add member" });
}

describe("MembersTabContent add controls", () => {
  it("enables Add only with a selected user, manage rights and hydrated drafts", () => {
    const s = state({ selectedUserId: BOB.id });
    render(<MembersTabContent state={s} />);
    expect(addButton()).toBeEnabled();
    fireEvent.click(addButton());
    expect(s.handleAddMember).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: "no selection", overrides: { selectedUserId: "" } },
    {
      name: "no manage rights",
      overrides: { canManageMembers: false, selectedUserId: BOB.id },
    },
    {
      name: "unhydrated drafts",
      overrides: { memberDrafts: null, selectedUserId: BOB.id },
    },
  ])("disables Add for $name", ({ overrides }) => {
    render(<MembersTabContent state={state(overrides)} />);
    expect(addButton()).toBeDisabled();
  });

  it.each([
    { name: "roster unavailable", overrides: { usersUnavailable: true } },
    { name: "roster pending", overrides: { orgUsersPending: true } },
    { name: "no manage rights", overrides: { canManageMembers: false } },
  ])("disables the user picker for $name", ({ overrides }) => {
    render(<MembersTabContent state={state(overrides)} />);
    expect(
      screen.getByRole("combobox", { name: "Team Members" })
    ).toBeDisabled();
  });

  it("disables the role picker without manage rights only", () => {
    render(
      <MembersTabContent
        state={state({ canManageMembers: false, memberDrafts: [] })}
      />
    );
    expect(screen.getByRole("combobox", { name: "Role" })).toBeDisabled();
    cleanup();
    render(<MembersTabContent state={state({ memberDrafts: [] })} />);
    expect(screen.getByRole("combobox", { name: "Role" })).toBeEnabled();
  });

  it("shows the roster error message, or the reload fallback for a non-Error", () => {
    render(
      <MembersTabContent
        state={state({
          usersError: new Error("Roster down"),
          usersUnavailable: true,
        })}
      />
    );
    expect(screen.getByText("Roster down")).toBeTruthy();
    cleanup();
    render(
      <MembersTabContent
        state={state({ usersError: null, usersUnavailable: true })}
      />
    );
    expect(screen.getByText("Reload the page and try again.")).toBeTruthy();
    cleanup();
    render(<MembersTabContent state={state()} />);
    expect(screen.queryByText("Reload the page and try again.")).toBeNull();
  });
});

describe("MembersTabContent user picker content", () => {
  function openPicker() {
    const trigger = screen.getByRole("combobox", { name: "Team Members" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    return screen.getByRole("listbox");
  }

  it("lists available users by display name and stages the pick", () => {
    const s = state();
    render(<MembersTabContent state={s} />);
    const list = openPicker();
    const option = within(list).getByRole("option", { name: BOB_OPTION });
    fireEvent.click(option);
    expect(s.setSelectedUserId).toHaveBeenCalledWith(BOB.id);
  });

  it("says no users are available for an empty roster", () => {
    render(<MembersTabContent state={state({ availableUsers: [] })} />);
    const list = openPicker();
    expect(within(list).getByText("No users available")).toBeTruthy();
  });

  it("shows neither users nor the empty copy while users load", () => {
    render(
      <MembersTabContent
        state={state({ availableUsers: [], loadingUsers: true })}
      />
    );
    const list = openPicker();
    expect(within(list).queryByText("No users available")).toBeNull();
    expect(within(list).queryAllByRole("option")).toHaveLength(0);
  });

  it("stages a role pick", () => {
    const s = state({ memberDrafts: [] });
    render(<MembersTabContent state={s} />);
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Role" }), {
      key: "Enter",
    });
    fireEvent.click(screen.getByRole("option", { name: "Admin" }));
    expect(s.setSelectedRole).toHaveBeenCalledWith(TeamRole.Admin);
  });
});

describe("MembersTabContent member list", () => {
  it("renders one row per draft", () => {
    render(
      <MembersTabContent
        state={state({ memberDrafts: [draft("ada"), draft("bob")] })}
      />
    );
    expect(screen.getByText("ada Tester")).toBeTruthy();
    expect(screen.getByText("bob Tester")).toBeTruthy();
    expect(screen.queryByText("No members yet. Add members above.")).toBeNull();
  });

  it("shows the empty copy for hydrated but empty drafts", () => {
    render(<MembersTabContent state={state({ memberDrafts: [] })} />);
    expect(screen.getByText("No members yet. Add members above.")).toBeTruthy();
  });

  it("shows the edit-mode members failure", () => {
    render(
      <MembersTabContent
        state={state({ isEditMembersUnavailable: true, memberDrafts: null })}
      />
    );
    expect(
      screen.getByText("We couldn't load this team's members")
    ).toBeTruthy();
  });

  it("shows only a spinner while edit-mode members load", () => {
    render(<MembersTabContent state={state({ memberDrafts: null })} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("No members yet. Add members above.")).toBeNull();
    expect(screen.queryByText("Loading your owner membership...")).toBeNull();
  });

  it("shows the create-mode owner failure with Retry that re-reads", () => {
    const s = state({
      isCreateOwnerPending: true,
      isCreateOwnerUnavailable: true,
      isEditMode: false,
      memberDrafts: null,
    });
    render(<MembersTabContent state={s} />);
    expect(screen.getByText("We couldn't load your account")).toBeTruthy();
    expect(screen.queryByText("Loading your owner membership...")).toBeNull();
    const retry = screen.getByRole("button", {
      name: ONBOARDING_RETRY_COPY.retryLabel,
    });
    expect(retry).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(retry);
    expect(s.retryCreateOwner).toHaveBeenCalledTimes(1);
  });

  it("keeps Retry focusable but inert while retrying", () => {
    const s = state({
      isCreateOwnerRetrying: true,
      isCreateOwnerUnavailable: true,
      isEditMode: false,
      memberDrafts: null,
    });
    render(<MembersTabContent state={s} />);
    const retry = screen.getByRole("button", {
      name: ONBOARDING_RETRY_COPY.retryingLabel,
    });
    expect(retry).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(retry);
    expect(s.retryCreateOwner).not.toHaveBeenCalled();
  });

  it("shows the owner-membership loader while /me is in flight in create mode", () => {
    render(
      <MembersTabContent
        state={state({
          isCreateOwnerPending: true,
          isEditMode: false,
          memberDrafts: null,
        })}
      />
    );
    expect(screen.getByText("Loading your owner membership...")).toBeTruthy();
  });

  it("shows neither failure nor owner loader between /me and the seed in create mode", () => {
    render(
      <MembersTabContent
        state={state({ isEditMode: false, memberDrafts: null })}
      />
    );
    expect(screen.queryByText("Loading your owner membership...")).toBeNull();
    expect(screen.queryByText("We couldn't load your account")).toBeNull();
  });
});
