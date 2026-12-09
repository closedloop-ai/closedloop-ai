import { GitHubRepositorySource } from "@repo/api/src/types/github";
import { TeamRole } from "@repo/api/src/types/teams";
import { TEAM_REPOSITORIES_LOAD_FAILURE } from "@repo/app/teams/hooks/use-team-repositories-union";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { FixtureRoute } from "../../../shared/storybook/fixture-fetch";
import {
  NO_CONFIGURED_REPOSITORIES_COPY,
  persistableTeamRepositories,
  TeamRepositoriesSection,
} from "../team-repositories-section";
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
const SERVER_FAILURE = { status: 500, error: "Server exploded" };
const PRIMARY_CONFIRM_TITLE = "Remove primary repository?";

function SectionHost({
  onState,
}: {
  onState: (state: TeamModalState) => void;
}) {
  const state = useTeamModal({ team: makeTeam(), onClose: () => undefined });
  const { setActiveTab } = state;
  onState(state);
  useEffect(() => {
    setActiveTab(TeamModalTab.Repositories);
  }, [setActiveTab]);
  return <TeamRepositoriesSection enabled state={state} />;
}

type Setup = {
  role?: TeamRole;
  configured?: ReturnType<typeof makeTeamRepo>[];
  configuredFailure?: boolean;
  orgRepos?: ReturnType<typeof makeGithubRepo>[];
};

function renderSection({
  role = TeamRole.Owner,
  configured = [],
  configuredFailure = false,
  orgRepos = [],
}: Setup = {}) {
  const { route } = createRouteRecorder();
  const routes: FixtureRoute[] = [
    route("GET", "/me", () => makeUser(ME)),
    route("GET", "/users", () => [makeUser(ME)]),
    route("GET", "/teams/team-a/members", () => [makeMember(ME, role)]),
    route(
      "GET",
      "/teams/team-a/repositories",
      () => configured,
      () => (configuredFailure ? SERVER_FAILURE : undefined)
    ),
    route("GET", "/integrations/github/repositories", () => orgRepos),
  ];
  let latest: TeamModalState | null = null;
  render(
    <AppCoreStoryProviders apiRoutes={routes}>
      <SectionHost
        onState={(state) => {
          latest = state;
        }}
      />
    </AppCoreStoryProviders>
  );
  const state = (): TeamModalState => {
    if (!latest) {
      throw new Error("state not captured");
    }
    return latest;
  };
  return { state };
}

const r1 = makeTeamRepo("r1", { isDefaultSelected: true, isPrimary: true });
const r2 = makeTeamRepo("r2", { isDefaultSelected: false, isPrimary: false });

async function waitForRows() {
  await screen.findByText(r1.repository.fullName);
}

describe("persistableTeamRepositories", () => {
  it("keeps only installation-sourced repositories, dropping public, observed, and sourceless rows", () => {
    const installation = makeGithubRepo("a");
    const sourceless = { ...makeGithubRepo("d"), source: undefined };
    const result = persistableTeamRepositories([
      installation,
      makeGithubRepo("b", GitHubRepositorySource.Public),
      makeGithubRepo("c", GitHubRepositorySource.Observed),
      sourceless,
    ]);
    expect(result).toEqual([installation]);
  });
});

describe("TeamRepositoriesSection", () => {
  it("lists configured repositories with their default and primary state", async () => {
    renderSection({ configured: [r1, r2] });
    await waitForRows();
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes.map((c) => c.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
    ]);
    const radios = screen.getAllByRole("radio");
    expect(radios.map((c) => c.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
    ]);
    expect(screen.getByText(r2.repository.fullName)).toBeTruthy();
    expect(screen.queryByText(NO_CONFIGURED_REPOSITORIES_COPY)).toBeNull();
  });

  it("tells an admin to add a repository when none are configured", async () => {
    renderSection();
    expect(
      await screen.findByText(
        `${NO_CONFIGURED_REPOSITORIES_COPY} Add one above.`
      )
    ).toBeTruthy();
  });

  it("shows a non-admin the read-only list with no picker, remove button, or editable controls", async () => {
    const { state } = renderSection({
      role: TeamRole.Member,
      configured: [r1],
    });
    await waitForRows();
    await waitFor(() => expect(state().currentUser?.id).toBe(ME));
    expect(state().isCurrentUserTeamAdmin).toBe(false);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Remove repository" })
    ).toBeNull();
    expect(screen.getByRole("checkbox").hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("radio").hasAttribute("disabled")).toBe(true);
  });

  it("does not add the trailing hint for a non-admin with nothing configured", async () => {
    renderSection({ role: TeamRole.Member });
    const copy = await screen.findByText(NO_CONFIGURED_REPOSITORIES_COPY);
    expect(copy.textContent).toBe(`${NO_CONFIGURED_REPOSITORIES_COPY} `);
  });

  it("shows the load-failure alert instead of the list when the configured read fails", async () => {
    renderSection({ configuredFailure: true });
    expect(
      await screen.findByText(TEAM_REPOSITORIES_LOAD_FAILURE)
    ).toBeTruthy();
    expect(screen.queryByText(NO_CONFIGURED_REPOSITORIES_COPY)).toBeNull();
  });

  it("stages a repository picked from the installation-only pool and drops it from the picker", async () => {
    const user = userEvent.setup();
    const { state } = renderSection({
      configured: [r1],
      orgRepos: [
        makeGithubRepo("r1"),
        makeGithubRepo("r3"),
        makeGithubRepo("r4", GitHubRepositorySource.Public),
      ],
    });
    await waitForRows();
    await waitFor(() => expect(state().isCurrentUserTeamAdmin).toBe(true));
    const addButton = screen.getByRole("button", { name: "Add repository" });
    expect(addButton.hasAttribute("disabled")).toBe(true);

    await user.click(screen.getByRole("combobox", { name: "Repositories" }));
    const listbox = await screen.findByRole("listbox");
    expect(
      within(listbox)
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual(["acme/r3"]);
    await user.click(within(listbox).getByRole("option", { name: "acme/r3" }));
    expect(addButton.hasAttribute("disabled")).toBe(false);
    await user.click(addButton);

    await waitFor(() => expect(state().repoDrafts).toHaveLength(2));
    expect(state().repoDrafts?.at(-1)).toEqual(
      expect.objectContaining({
        draftId: "new:r3",
        isDefaultSelected: false,
        isPrimary: false,
      })
    );
    expect(screen.getByText("acme/r3")).toBeTruthy();
    expect(addButton.hasAttribute("disabled")).toBe(true);

    await user.click(screen.getByRole("combobox", { name: "Repositories" }));
    expect(
      await screen.findByText("No additional repositories available")
    ).toBeTruthy();
  });

  it("removes a staged repository from the list", async () => {
    const user = userEvent.setup();
    const { state } = renderSection({ configured: [r1, r2] });
    await waitForRows();
    await waitFor(() => expect(state().isCurrentUserTeamAdmin).toBe(true));
    const removeButtons = screen.getAllByRole("button", {
      name: "Remove repository",
    });
    await user.click(removeButtons[1]);
    await waitFor(() =>
      expect(state().repoDrafts?.map((d) => d.draftId)).toEqual([r1.id])
    );
    expect(screen.queryByText(r2.repository.fullName)).toBeNull();
  });

  it("checks a non-primary repository as default without asking for confirmation", async () => {
    const user = userEvent.setup();
    const { state } = renderSection({ configured: [r1, r2] });
    await waitForRows();
    await waitFor(() => expect(state().isCurrentUserTeamAdmin).toBe(true));
    await user.click(screen.getAllByRole("checkbox")[1]);
    await waitFor(() =>
      expect(state().repoDrafts?.find((d) => d.draftId === r2.id)).toEqual(
        expect.objectContaining({ isDefaultSelected: true, isPrimary: false })
      )
    );
    expect(screen.queryByText(PRIMARY_CONFIRM_TITLE)).toBeNull();
  });

  it("un-checks a non-primary default repository without asking for confirmation", async () => {
    const user = userEvent.setup();
    const defaulted = makeTeamRepo("r3", {
      isDefaultSelected: true,
      isPrimary: false,
    });
    const { state } = renderSection({ configured: [r1, defaulted] });
    await waitForRows();
    await waitFor(() => expect(state().isCurrentUserTeamAdmin).toBe(true));
    await user.click(screen.getAllByRole("checkbox")[1]);
    await waitFor(() =>
      expect(
        state().repoDrafts?.find((d) => d.draftId === defaulted.id)
      ).toEqual(
        expect.objectContaining({ isDefaultSelected: false, isPrimary: false })
      )
    );
    expect(screen.queryByText(PRIMARY_CONFIRM_TITLE)).toBeNull();
  });

  it("makes the chosen radio the primary and defaults it", async () => {
    const user = userEvent.setup();
    const { state } = renderSection({ configured: [r1, r2] });
    await waitForRows();
    await waitFor(() => expect(state().isCurrentUserTeamAdmin).toBe(true));
    await user.click(screen.getAllByRole("radio")[1]);
    await waitFor(() =>
      expect(state().repoDrafts).toEqual([
        expect.objectContaining({ draftId: r1.id, isPrimary: false }),
        expect.objectContaining({
          draftId: r2.id,
          isPrimary: true,
          isDefaultSelected: true,
        }),
      ])
    );
  });

  describe("un-defaulting the primary repository", () => {
    async function openConfirm() {
      const user = userEvent.setup();
      const { state } = renderSection({ configured: [r1, r2] });
      await waitForRows();
      await waitFor(() => expect(state().isCurrentUserTeamAdmin).toBe(true));
      await user.click(screen.getAllByRole("checkbox")[0]);
      const dialog = await screen.findByRole("alertdialog");
      return { user, state, dialog };
    }

    it("asks first, naming the repository, and changes nothing until confirmed", async () => {
      const { state, dialog } = await openConfirm();
      expect(within(dialog).getByText(PRIMARY_CONFIRM_TITLE)).toBeTruthy();
      expect(
        within(dialog).getByText(
          `${r1.repository.fullName} is the team's primary repository. Un-checking "selected by default" will also clear its primary designation. The team will have no primary until you pick a new one.`
        )
      ).toBeTruthy();
      expect(state().repoDrafts?.[0]).toEqual(
        expect.objectContaining({ isDefaultSelected: true, isPrimary: true })
      );
    });

    it("keeps the primary when cancelled", async () => {
      const { user, state, dialog } = await openConfirm();
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(state().repoDrafts?.[0]).toEqual(
        expect.objectContaining({ isDefaultSelected: true, isPrimary: true })
      );
    });

    it("clears default and primary when confirmed", async () => {
      const { user, state, dialog } = await openConfirm();
      await user.click(
        within(dialog).getByRole("button", { name: "Remove from defaults" })
      );
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(state().repoDrafts?.[0]).toEqual(
        expect.objectContaining({ isDefaultSelected: false, isPrimary: false })
      );
    });
  });
});
