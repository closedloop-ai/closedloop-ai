import { TeamRole, type TeamWithCounts } from "@repo/api/src/types/teams";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { FixtureRoute } from "../../../shared/storybook/fixture-fetch";
import {
  type TeamModalState,
  TeamModalTab,
  useTeamModal,
} from "../use-team-modal";
import {
  createRouteRecorder,
  makeGithubRepo,
  makeMember,
  makeTeam,
  makeTeamRepo,
  makeUser,
} from "./team-fixtures";

const ME = "me";
const FORM_ID = "modal-form";
const SERVER_FAILURE = { status: 500, error: "Server exploded" };

type HarnessProps = {
  team?: TeamWithCounts;
  onCreated?: (team: TeamWithCounts) => void;
  onSuccess?: () => void;
  onClose: () => void;
  capture: (state: TeamModalState) => void;
};

function Harness({ capture, ...args }: HarnessProps) {
  const state = useTeamModal(args);
  capture(state);
  return <form data-testid={FORM_ID} onSubmit={state.handleSubmit} />;
}

function mount(routes: FixtureRoute[], props: Partial<HarnessProps> = {}) {
  const onClose = props.onClose ?? vi.fn();
  let latest: TeamModalState | null = null;
  const view = render(
    <AppCoreStoryProviders apiRoutes={routes}>
      <Harness
        {...props}
        capture={(state) => {
          latest = state;
        }}
        onClose={onClose}
      />
    </AppCoreStoryProviders>
  );
  const state = (): TeamModalState => {
    if (!latest) {
      throw new Error("hook state not captured");
    }
    return latest;
  };
  const submit = () => fireEvent.submit(screen.getByTestId(FORM_ID));
  return { state, submit, onClose, unmount: view.unmount };
}

function baseRoutes() {
  const recorder = createRouteRecorder();
  const { route } = recorder;
  const orgUsers = ["me", "bob", "carol", "dave"].map(makeUser);
  return {
    ...recorder,
    me: route("GET", "/me", () => makeUser(ME)),
    users: route("GET", "/users", () => orgUsers),
  };
}

function editRoutes(extra: FixtureRoute[] = []) {
  const base = baseRoutes();
  const members = [
    makeMember(ME, TeamRole.Owner),
    makeMember("bob"),
    makeMember("carol"),
  ];
  const routes = [
    ...extra,
    base.route("GET", "/teams/team-a/members", () => members),
    base.me,
    base.users,
  ];
  return { ...base, routes };
}

describe("useTeamModal create mode", () => {
  it("seeds the current user as Owner and gates submit on a name", async () => {
    const { me, users } = baseRoutes();
    const { state } = mount([me, users]);
    expect(state().isCreateOwnerPending).toBe(true);
    await waitFor(() => expect(state().memberDrafts).not.toBeNull());
    expect(state().memberDrafts).toEqual([
      expect.objectContaining({
        draftId: `seed:${ME}`,
        teamMemberId: null,
        userId: ME,
        role: TeamRole.Owner,
      }),
    ]);
    expect(state().isCreateOwnerPending).toBe(false);
    expect(state().canManageMembers).toBe(true);
    expect(state().showRepositoriesTab).toBe(false);
    expect(state().disableSubmit).toBe(true);
    act(() => state().setName("Platform"));
    expect(state().hasUnsavedChanges).toBe(true);
    expect(state().disableSubmit).toBe(false);
  });

  it("creates the team, then adds every staged member except the owner", async () => {
    const r = baseRoutes();
    const created = makeTeam({ id: "team-new", name: "Platform" });
    const routes = [
      r.route("POST", "/teams", () => created),
      r.route("POST", "/teams/team-new/members", () => ({})),
      r.me,
      r.users,
    ];
    const onCreated = vi.fn();
    const onSuccess = vi.fn();
    const { state, submit, onClose } = mount(routes, { onCreated, onSuccess });
    await waitFor(() => expect(state().memberDrafts).not.toBeNull());
    act(() => state().setName("  Platform  "));
    act(() => state().setSelectedUserId("bob"));
    act(() => state().setSelectedRole(TeamRole.Admin));
    act(() => state().handleAddMember());
    expect(state().selectedUserId).toBe("");
    expect(state().selectedRole).toBe(TeamRole.Member);
    expect(state().availableUsers.map((u) => u.id)).toEqual(["carol", "dave"]);
    submit();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(r.writes()).toEqual([
      { method: "POST", path: "/teams", body: { name: "Platform" } },
      {
        method: "POST",
        path: "/teams/team-new/members",
        body: { userId: "bob", role: TeamRole.Admin },
      },
    ]);
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ id: "team-new" })
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores submit when the name is blank", async () => {
    const r = baseRoutes();
    const { state, submit } = mount([r.me, r.users]);
    await waitFor(() => expect(state().memberDrafts).not.toBeNull());
    act(() => state().setName("   "));
    submit();
    expect(r.writes()).toEqual([]);
    expect(state().error).toBeNull();
  });

  it("shows the server message when team creation fails and does not close", async () => {
    const r = baseRoutes();
    const routes = [
      r.route(
        "POST",
        "/teams",
        () => ({}),
        () => SERVER_FAILURE
      ),
      r.me,
      r.users,
    ];
    const { state, submit, onClose } = mount(routes);
    await waitFor(() => expect(state().memberDrafts).not.toBeNull());
    act(() => state().setName("Platform"));
    submit();
    await waitFor(() => expect(state().error).toBe(SERVER_FAILURE.error));
    expect(onClose).not.toHaveBeenCalled();
    expect(state().isSubmitting).toBe(false);
  });

  describe("retry after a partial member failure", () => {
    function partialFailureSetup() {
      const r = baseRoutes();
      const created = makeTeam({ id: "team-new", name: "Platform" });
      const memberPostCount = () =>
        r.calls.filter(
          (c) => c.method === "POST" && c.path === "/teams/team-new/members"
        ).length;
      const routes = [
        r.route("POST", "/teams", () => created),
        r.route("PUT", "/teams/team-new", () => ({})),
        r.route("DELETE", "/teams/team-new/members/*", () => ({})),
        r.route("PUT", "/teams/team-new/members/*", () => ({})),
        r.route(
          "POST",
          "/teams/team-new/members",
          () => ({}),
          () =>
            memberPostCount() === 1
              ? { status: 500, error: "Carol failed" }
              : undefined
        ),
        r.me,
        r.users,
      ];
      return { r, routes };
    }

    async function firstAttempt() {
      const setup = partialFailureSetup();
      const onCreated = vi.fn();
      const view = mount(setup.routes, { onCreated });
      await waitFor(() => expect(view.state().memberDrafts).not.toBeNull());
      act(() => view.state().setName("Platform"));
      for (const id of ["bob", "carol"]) {
        act(() => view.state().setSelectedUserId(id));
        act(() => view.state().handleAddMember());
      }
      view.submit();
      await waitFor(() => expect(view.state().error).toBe("Carol failed"));
      return { ...setup, ...view, onCreated };
    }

    it("reuses the created team and removes an applied member the user dropped", async () => {
      const t = await firstAttempt();
      expect(t.onCreated).not.toHaveBeenCalled();
      act(() => t.state().stageRemoveMember("new:bob"));
      t.submit();
      await waitFor(() => expect(t.onCreated).toHaveBeenCalledTimes(1));
      expect(t.r.writes().map((c) => `${c.method} ${c.path}`)).toEqual([
        "POST /teams",
        "POST /teams/team-new/members",
        "POST /teams/team-new/members",
        "DELETE /teams/team-new/members/bob",
        "POST /teams/team-new/members",
      ]);
      expect(t.state().error).toBeNull();
    });

    it("updates the role of an already-applied member instead of re-adding", async () => {
      const t = await firstAttempt();
      expect(t.onCreated).not.toHaveBeenCalled();
      act(() => t.state().stageMemberRoleChange("new:bob", TeamRole.Admin));
      t.submit();
      await waitFor(() => expect(t.onCreated).toHaveBeenCalledTimes(1));
      const retry = t.r.writes().slice(3);
      expect(retry).toEqual([
        {
          method: "PUT",
          path: "/teams/team-new/members/bob",
          body: { role: TeamRole.Admin },
        },
        expect.objectContaining({
          method: "POST",
          path: "/teams/team-new/members",
          body: { userId: "carol", role: TeamRole.Member },
        }),
      ]);
    });

    it("renames the already-created team on retry and hands the renamed team to onCreated", async () => {
      const t = await firstAttempt();
      expect(t.onCreated).not.toHaveBeenCalled();
      act(() => t.state().setName("Renamed"));
      t.submit();
      await waitFor(() => expect(t.onCreated).toHaveBeenCalledTimes(1));
      expect(t.onCreated).toHaveBeenCalledWith(
        expect.objectContaining({ id: "team-new", name: "Renamed" })
      );
      expect(
        t.r.writes().filter((c) => c.path === "/teams" && c.method === "POST")
      ).toHaveLength(1);
      expect(t.r.writes()).toContainEqual({
        method: "PUT",
        path: "/teams/team-new",
        body: { name: "Renamed" },
      });
    });
  });

  it("surfaces a rename failure on retry without finishing the save", async () => {
    const r = baseRoutes();
    const created = makeTeam({ id: "team-new", name: "Platform" });
    let failMember = true;
    const routes: FixtureRoute[] = [
      r.route("POST", "/teams", () => created),
      r.route(
        "PUT",
        "/teams/team-new",
        () => ({}),
        () => SERVER_FAILURE
      ),
      r.route(
        "POST",
        "/teams/team-new/members",
        () => ({}),
        () => (failMember ? { status: 500, error: "member failed" } : undefined)
      ),
      r.me,
      r.users,
    ];
    const onCreated = vi.fn();
    const { state, submit } = mount(routes, { onCreated });
    await waitFor(() => expect(state().memberDrafts).not.toBeNull());
    act(() => state().setName("Platform"));
    act(() => state().setSelectedUserId("bob"));
    act(() => state().handleAddMember());
    submit();
    await waitFor(() => expect(state().error).toBe("member failed"));
    failMember = false;
    act(() => state().setName("Other"));
    submit();
    await waitFor(() => expect(state().error).toBe(SERVER_FAILURE.error));
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("reports an unavailable owner, blocks submit, and recovers on retry", async () => {
    const r = baseRoutes();
    let meFails = true;
    const routes = [
      r.route(
        "GET",
        "/me",
        () => makeUser(ME),
        () => (meFails ? SERVER_FAILURE : undefined)
      ),
      r.users,
    ];
    const { state } = mount(routes);
    await waitFor(() => expect(state().isCreateOwnerUnavailable).toBe(true));
    expect(state().isCreateOwnerPending).toBe(false);
    expect(state().memberDrafts).toBeNull();
    act(() => state().setName("Platform"));
    expect(state().disableSubmit).toBe(true);
    meFails = false;
    act(() => state().retryCreateOwner());
    await waitFor(() => expect(state().memberDrafts).not.toBeNull());
    expect(state().isCreateOwnerUnavailable).toBe(false);
    expect(state().disableSubmit).toBe(false);
  });

  it("refuses to stage a member before the drafts hydrate or for an unknown user", async () => {
    const r = baseRoutes();
    const { state } = mount([r.me, r.users]);
    act(() => state().setSelectedUserId("bob"));
    act(() => state().handleAddMember());
    expect(state().memberDrafts).toBeNull();
    expect(state().selectedUserId).toBe("bob");
    await waitFor(() => expect(state().memberDrafts).not.toBeNull());
    act(() => state().setSelectedUserId("ghost"));
    act(() => state().handleAddMember());
    expect(state().memberDrafts).toHaveLength(1);
    expect(state().selectedUserId).toBe("ghost");
    act(() => state().setSelectedUserId(""));
    act(() => state().handleAddMember());
    expect(state().memberDrafts).toHaveLength(1);
  });

  it("deleting without a team resolves false and calls nothing", async () => {
    const r = baseRoutes();
    const { state } = mount([r.me, r.users]);
    await expect(state().handleDeleteTeam()).resolves.toBe(false);
    expect(r.writes()).toEqual([]);
  });
});

describe("useTeamModal edit mode members", () => {
  it("applies removals, then additions, then role updates in order", async () => {
    const e = editRoutes();
    const routes = [
      e.route("DELETE", "/teams/team-a/members/*", () => ({})),
      e.route("POST", "/teams/team-a/members", () => ({})),
      e.route("PUT", "/teams/team-a/members/*", () => ({})),
      ...e.routes,
    ];
    const onSuccess = vi.fn();
    const { state, submit, onClose } = mount(routes, {
      team: makeTeam(),
      onSuccess,
    });
    await waitFor(() => expect(state().memberDrafts).toHaveLength(3));
    await waitFor(() => expect(state().isCurrentUserTeamAdmin).toBe(true));
    expect(state().canManageMembers).toBe(true);
    expect(state().hasUnsavedChanges).toBe(false);
    expect(state().disableSubmit).toBe(true);
    act(() => state().stageRemoveMember("m-bob"));
    act(() => state().setSelectedUserId("dave"));
    act(() => state().setSelectedRole(TeamRole.Admin));
    act(() => state().handleAddMember());
    act(() => state().stageMemberRoleChange("m-carol", TeamRole.Admin));
    expect(state().hasUnsavedChanges).toBe(true);
    submit();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(e.writes()).toEqual([
      { method: "DELETE", path: "/teams/team-a/members/bob", body: undefined },
      {
        method: "POST",
        path: "/teams/team-a/members",
        body: { userId: "dave", role: TeamRole.Admin },
      },
      {
        method: "PUT",
        path: "/teams/team-a/members/carol",
        body: { role: TeamRole.Admin },
      },
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stops at the first failing write and keeps the dialog open with the message", async () => {
    const e = editRoutes();
    const routes = [
      e.route(
        "DELETE",
        "/teams/team-a/members/*",
        () => ({}),
        () => SERVER_FAILURE
      ),
      e.route("POST", "/teams/team-a/members", () => ({})),
      ...e.routes,
    ];
    const onSuccess = vi.fn();
    const { state, submit, onClose } = mount(routes, {
      team: makeTeam(),
      onSuccess,
    });
    await waitFor(() => expect(state().memberDrafts).toHaveLength(3));
    act(() => state().stageRemoveMember("m-bob"));
    act(() => state().setSelectedUserId("dave"));
    act(() => state().handleAddMember());
    submit();
    await waitFor(() => expect(state().error).toBe(SERVER_FAILURE.error));
    expect(e.writes()).toEqual([
      { method: "DELETE", path: "/teams/team-a/members/bob", body: undefined },
    ]);
    expect(onClose).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(state().isSubmitting).toBe(false);
  });

  it("does not manage members when the current user is a plain member", async () => {
    const base = baseRoutes();
    const routes = [
      base.route("GET", "/teams/team-a/members", () => [
        makeMember(ME, TeamRole.Member),
      ]),
      base.me,
      base.users,
    ];
    const { state } = mount(routes, { team: makeTeam() });
    await waitFor(() => expect(state().memberDrafts).toHaveLength(1));
    await waitFor(() => expect(state().currentUser?.id).toBe(ME));
    expect(state().isCurrentUserTeamAdmin).toBe(false);
    expect(state().canManageMembers).toBe(false);
  });

  it("treats a failed members read as unavailable, not as an empty team", async () => {
    const base = baseRoutes();
    const routes = [
      base.route(
        "GET",
        "/teams/team-a/members",
        () => [],
        () => SERVER_FAILURE
      ),
      base.me,
      base.users,
    ];
    const { state } = mount(routes, { team: makeTeam() });
    await waitFor(() => expect(state().isEditMembersUnavailable).toBe(true));
    expect(state().memberDrafts).toBeNull();
    expect(state().isEditMode).toBe(true);
  });

  it("flags the users roster as unavailable when it fails to load", async () => {
    const base = baseRoutes();
    const routes = [
      base.me,
      base.route(
        "GET",
        "/users",
        () => [],
        () => SERVER_FAILURE
      ),
    ];
    const { state } = mount(routes);
    await waitFor(() => expect(state().usersUnavailable).toBe(true));
  });
});

describe("useTeamModal edit mode name and delete", () => {
  it("renames first, then applies pending changes and closes", async () => {
    const e = editRoutes();
    const routes = [e.route("PUT", "/teams/team-a", () => ({})), ...e.routes];
    const onSuccess = vi.fn();
    const { state, submit, onClose } = mount(routes, {
      team: makeTeam(),
      onSuccess,
    });
    await waitFor(() => expect(state().memberDrafts).toHaveLength(3));
    act(() => state().setName("  Platform "));
    expect(state().hasUnsavedChanges).toBe(true);
    submit();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(e.writes()).toEqual([
      { method: "PUT", path: "/teams/team-a", body: { name: "Platform" } },
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows the rename error and skips the member fan-out", async () => {
    const e = editRoutes();
    const routes = [
      e.route(
        "PUT",
        "/teams/team-a",
        () => ({}),
        () => SERVER_FAILURE
      ),
      e.route("DELETE", "/teams/team-a/members/*", () => ({})),
      ...e.routes,
    ];
    const { state, submit, onClose } = mount(routes, { team: makeTeam() });
    await waitFor(() => expect(state().memberDrafts).toHaveLength(3));
    act(() => state().setName("Platform"));
    act(() => state().stageRemoveMember("m-bob"));
    submit();
    await waitFor(() => expect(state().error).toBe(SERVER_FAILURE.error));
    expect(e.writes()).toEqual([
      { method: "PUT", path: "/teams/team-a", body: { name: "Platform" } },
    ]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not count a whitespace-only difference as a name change", async () => {
    const e = editRoutes();
    const { state, submit } = mount(e.routes, { team: makeTeam() });
    await waitFor(() => expect(state().memberDrafts).toHaveLength(3));
    act(() => state().setName("Engineering  "));
    expect(state().hasUnsavedChanges).toBe(false);
    act(() => state().setName("   "));
    expect(state().hasUnsavedChanges).toBe(false);
    submit();
    expect(e.writes()).toEqual([]);
  });

  it("stops applying changes once the dialog has unmounted mid-save", async () => {
    const e = editRoutes();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const routes = [
      e.route("DELETE", "/teams/team-a/members/*", () => gate),
      e.route("POST", "/teams/team-a/members", () => ({})),
      ...e.routes,
    ];
    const onSuccess = vi.fn();
    const { state, submit, onClose, unmount } = mount(routes, {
      team: makeTeam(),
      onSuccess,
    });
    await waitFor(() => expect(state().memberDrafts).toHaveLength(3));
    act(() => state().stageRemoveMember("m-bob"));
    act(() => state().setSelectedUserId("dave"));
    act(() => state().handleAddMember());
    submit();
    await waitFor(() => expect(e.writes()).toHaveLength(1));
    unmount();
    release();
    await vi.waitFor(() => expect(e.calls.length).toBeGreaterThan(0));
    await act(async () => {
      await Promise.resolve();
    });
    expect(e.writes().map((c) => c.method)).toEqual(["DELETE"]);
    expect(onClose).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("deletes the team, closes the confirmation, and reports success", async () => {
    const e = editRoutes();
    const routes = [
      e.route("DELETE", "/teams/team-a", () => ({ deleted: true })),
      ...e.routes,
    ];
    const onSuccess = vi.fn();
    const { state, onClose } = mount(routes, { team: makeTeam(), onSuccess });
    act(() => state().setShowDeleteDialog(true));
    let resolved: boolean | undefined;
    await act(async () => {
      resolved = await state().handleDeleteTeam();
    });
    expect(resolved).toBe(false);
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(state().showDeleteDialog).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(e.writes()).toEqual([
      { method: "DELETE", path: "/teams/team-a", body: undefined },
    ]);
  });

  it("keeps the confirmation open when the delete fails", async () => {
    const e = editRoutes();
    const routes = [
      e.route(
        "DELETE",
        "/teams/team-a",
        () => ({}),
        () => SERVER_FAILURE
      ),
      ...e.routes,
    ];
    const onSuccess = vi.fn();
    const { state, onClose } = mount(routes, { team: makeTeam(), onSuccess });
    act(() => state().setShowDeleteDialog(true));
    await act(async () => {
      await state().handleDeleteTeam();
    });
    await waitFor(() => expect(state().isDeleting).toBe(false));
    expect(state().showDeleteDialog).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

describe("useTeamModal repositories", () => {
  function repoRoutes(extra: FixtureRoute[] = []) {
    const e = editRoutes();
    const configured = [
      makeTeamRepo("r1", { isDefaultSelected: true, isPrimary: true }),
      makeTeamRepo("r2", { isDefaultSelected: true, isPrimary: false }),
    ];
    const routes = [
      ...extra,
      e.route("GET", "/teams/team-a/repositories", () => configured),
      ...e.routes,
    ];
    return { ...e, routes };
  }

  async function openRepositories(routes: FixtureRoute[]) {
    const view = mount(routes, { team: makeTeam() });
    await waitFor(() => expect(view.state().memberDrafts).toHaveLength(3));
    act(() => view.state().setActiveTab(TeamModalTab.Repositories));
    await waitFor(() => expect(view.state().repoDrafts).not.toBeNull());
    return view;
  }

  it("does not load repositories until the Repositories tab is opened", async () => {
    const r = repoRoutes();
    const { state } = mount(r.routes, { team: makeTeam() });
    await waitFor(() => expect(state().memberDrafts).toHaveLength(3));
    expect(state().showRepositoriesTab).toBe(true);
    expect(state().repoDrafts).toBeNull();
    expect(r.calls.some((c) => c.path === "/teams/team-a/repositories")).toBe(
      false
    );
    act(() => state().setActiveTab(TeamModalTab.Repositories));
    await waitFor(() => expect(state().repoDrafts).toHaveLength(2));
    expect(state().repoDrafts?.map((d) => d.draftId)).toEqual([
      "tr-r1",
      "tr-r2",
    ]);
  });

  it("applies repo removals, additions, then updates when saving", async () => {
    const r = repoRoutes();
    const routes = [
      r.route("DELETE", "/teams/team-a/repositories/*", () => ({})),
      r.route("POST", "/teams/team-a/repositories", () => ({})),
      r.route("PUT", "/teams/team-a/repositories/*", () => ({})),
      ...r.routes,
    ];
    const onSuccess = vi.fn();
    const view = mount(routes, { team: makeTeam(), onSuccess });
    await waitFor(() => expect(view.state().memberDrafts).toHaveLength(3));
    act(() => view.state().setActiveTab(TeamModalTab.Repositories));
    await waitFor(() => expect(view.state().repoDrafts).not.toBeNull());
    act(() => view.state().stageAddRepo(makeGithubRepo("r3")));
    expect(view.state().repoDrafts?.at(-1)).toEqual({
      draftId: "new:r3",
      teamRepositoryId: null,
      installationRepositoryId: "r3",
      isDefaultSelected: false,
      isPrimary: false,
      repository: {
        id: "r3",
        githubRepoId: "gh-r3",
        fullName: "acme/r3",
        name: "r3",
        owner: "acme",
        private: false,
      },
    });
    act(() => view.state().stageSetPrimary("new:r3"));
    act(() => view.state().stageRemoveRepo("tr-r2"));
    expect(view.state().repoDrafts).toEqual([
      expect.objectContaining({ draftId: "tr-r1", isPrimary: false }),
      expect.objectContaining({
        draftId: "new:r3",
        isPrimary: true,
        isDefaultSelected: true,
      }),
    ]);
    expect(view.state().hasUnsavedChanges).toBe(true);
    view.submit();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(r.writes()).toEqual([
      {
        method: "DELETE",
        path: "/teams/team-a/repositories/tr-r2",
        body: undefined,
      },
      {
        method: "POST",
        path: "/teams/team-a/repositories",
        body: {
          installationRepositoryId: "r3",
          isDefaultSelected: true,
          isPrimary: true,
        },
      },
      {
        method: "PUT",
        path: "/teams/team-a/repositories/tr-r1",
        body: { isDefaultSelected: true, isPrimary: false },
      },
    ]);
  });

  it("un-defaulting the primary clears primary and leaves other rows untouched", async () => {
    const r = repoRoutes();
    const view = await openRepositories(r.routes);
    const before = view.state().repoDrafts;
    act(() => view.state().stageToggleDefault("tr-r1", false));
    expect(view.state().repoDrafts).toEqual([
      expect.objectContaining({
        draftId: "tr-r1",
        isDefaultSelected: false,
        isPrimary: false,
      }),
      before?.[1],
    ]);
    act(() => view.state().stageToggleDefault("tr-r2", true));
    expect(view.state().repoDrafts?.[1]).toEqual(before?.[1]);
  });

  it("promoting a row to primary demotes the previous primary and defaults the new one", async () => {
    const r = repoRoutes();
    const view = await openRepositories(r.routes);
    act(() => view.state().stageToggleDefault("tr-r2", false));
    act(() => view.state().stageSetPrimary("tr-r2"));
    expect(view.state().repoDrafts).toEqual([
      expect.objectContaining({
        draftId: "tr-r1",
        isPrimary: false,
        isDefaultSelected: true,
      }),
      expect.objectContaining({
        draftId: "tr-r2",
        isPrimary: true,
        isDefaultSelected: true,
      }),
    ]);
  });

  it("refuses to stage a repository before the drafts hydrate", async () => {
    const r = repoRoutes();
    const { state } = mount(r.routes, { team: makeTeam() });
    await waitFor(() => expect(state().memberDrafts).toHaveLength(3));
    act(() => state().stageAddRepo(makeGithubRepo("r3")));
    expect(state().repoDrafts).toBeNull();
  });

  it("leaves drafts unhydrated when the configured read fails", async () => {
    const r = repoRoutes();
    const failing = [
      r.route(
        "GET",
        "/teams/team-a/repositories",
        () => [],
        () => SERVER_FAILURE
      ),
      ...r.routes,
    ];
    const { state } = mount(failing, { team: makeTeam() });
    await waitFor(() => expect(state().memberDrafts).toHaveLength(3));
    act(() => state().setActiveTab(TeamModalTab.Repositories));
    await waitFor(() => expect(state().configuredReposUnavailable).toBe(true));
    expect(state().repoDrafts).toBeNull();
    expect(state().hasUnsavedChanges).toBe(false);
  });
});
