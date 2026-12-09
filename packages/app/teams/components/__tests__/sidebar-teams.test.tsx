import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import type { TeamWithCounts } from "@repo/api/src/types/teams";
import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { withProjectNavOrigin } from "../../../shared/lib/nav-project-origin";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { FixtureRoute } from "../../../shared/storybook/fixture-fetch";
import { SidebarTeams } from "../sidebar-teams";
import {
  createRouteRecorder,
  makeMember,
  makeTeam,
  makeUser,
} from "./team-fixtures";

const ORG = "org_test";
const SERVER_FAILURE = { status: 500, error: "Server exploded" };
const TEAMS_UNAVAILABLE = "Teams unavailable";

const alpha = makeTeam({ id: "alpha", name: "Alpha" });
const beta = makeTeam({ id: "beta", name: "Beta" });
const foreign = makeTeam({
  id: "foreign",
  name: "Foreign",
  organizationId: "org_other",
});

function makeFavorite(id: string, teamIds: string[]): ProjectWithDetails {
  const at = new Date("2026-10-19");
  return {
    id,
    organizationId: ORG,
    name: `Project ${id}`,
    description: null,
    priority: null,
    status: ProjectStatus.InProgress,
    assigneeId: null,
    createdById: "me",
    slug: null,
    targetDate: null,
    codebaseSummary: null,
    lastIndexedAt: null,
    settings: {},
    sortOrder: null,
    createdAt: at,
    updatedAt: at,
    completionPercentage: 0,
    teams: teamIds.map((teamId) => ({
      id: teamId,
      name: teamId,
      slug: teamId,
    })),
  };
}

const hrefFor = (teamId: string): string => `/teams/${teamId}/projects`;

type RenderOptions = {
  teams?: TeamWithCounts[];
  teamsFailure?: boolean;
  favorites?: ProjectWithDetails[];
  organizationId?: string;
  buildProjectsHref?: (teamId: string) => string | null;
  initialPath?: string;
  extraRoutes?: (
    route: ReturnType<typeof createRouteRecorder>["route"]
  ) => FixtureRoute[];
};

function renderSidebar({
  teams = [alpha, beta],
  teamsFailure = false,
  favorites = [],
  organizationId,
  buildProjectsHref = hrefFor,
  initialPath = "/",
  extraRoutes = () => [],
}: RenderOptions = {}) {
  const recorder = createRouteRecorder();
  const { route } = recorder;
  const navigation = createMemoryNavigation({ initialPath, orgSlug: "org" });
  const routes: FixtureRoute[] = [
    ...extraRoutes(route),
    route(
      "GET",
      "/teams",
      () => teams,
      () => (teamsFailure ? SERVER_FAILURE : undefined)
    ),
    route("GET", "/projects/favorites", () => favorites),
    route("GET", "/me", () => makeUser("me")),
    route("GET", "/users", () => [makeUser("me")]),
    route("GET", "/teams/alpha/members", () => [makeMember("me")]),
  ];
  render(
    <AppCoreStoryProviders
      apiRoutes={routes}
      navigationAdapter={navigation.adapter}
    >
      <SidebarProvider>
        <SidebarTeams
          buildProjectsHref={buildProjectsHref}
          organizationId={organizationId}
        />
      </SidebarProvider>
    </AppCoreStoryProviders>
  );
  return { ...recorder, navigation };
}

function linkFor(name: string): HTMLElement {
  return screen.getByRole("link", { name });
}

describe("SidebarTeams listing", () => {
  it("links each team to its projects route", async () => {
    renderSidebar();
    await screen.findByText("Alpha");
    expect(linkFor("Alpha").getAttribute("href")).toBe(hrefFor("alpha"));
    expect(linkFor("Beta").getAttribute("href")).toBe(hrefFor("beta"));
    expect(screen.queryByText(TEAMS_UNAVAILABLE)).toBeNull();
  });

  it("shows only teams of the given organization", async () => {
    renderSidebar({ teams: [alpha, foreign], organizationId: ORG });
    await screen.findByText("Alpha");
    expect(screen.queryByText("Foreign")).toBeNull();
  });

  it("shows every team when no organization is given", async () => {
    renderSidebar({ teams: [alpha, foreign] });
    await screen.findByText("Foreign");
    expect(screen.getByText("Alpha")).toBeTruthy();
  });

  it("omits a team whose link the host has not resolved", async () => {
    renderSidebar({
      buildProjectsHref: (teamId) =>
        teamId === "beta" ? null : hrefFor(teamId),
    });
    await screen.findByText("Alpha");
    expect(screen.queryByText("Beta")).toBeNull();
  });

  it("says teams are unavailable when the read fails", async () => {
    renderSidebar({ teamsFailure: true });
    expect(await screen.findByText(TEAMS_UNAVAILABLE)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Alpha" })).toBeNull();
  });
});

describe("SidebarTeams favorites", () => {
  it("nests a favorite under its first team and skips favorites with no team", async () => {
    renderSidebar({
      favorites: [
        makeFavorite("p1", ["alpha", "beta"]),
        makeFavorite("p2", ["beta"]),
        makeFavorite("orphan", []),
      ],
    });
    const projectLink = await screen.findByRole("link", { name: "Project p1" });
    expect(projectLink.getAttribute("href")).toBe(`${hrefFor("alpha")}/p1`);
    expect(
      screen.getByRole("link", { name: "Project p2" }).getAttribute("href")
    ).toBe(`${hrefFor("beta")}/p2`);
    expect(screen.queryByText("Project orphan")).toBeNull();
    const alphaItem = linkFor("Alpha").closest("li");
    if (!alphaItem) {
      throw new Error("alpha row missing");
    }
    expect(within(alphaItem).getByText("Project p1")).toBeTruthy();
    expect(within(alphaItem).queryByText("Project p2")).toBeNull();
  });
});

describe("SidebarTeams active state", () => {
  const isActive = (el: HTMLElement) => el.getAttribute("data-active");

  it("marks the team active on its projects route and on routes beneath it", async () => {
    renderSidebar({ initialPath: `${hrefFor("alpha")}/p1` });
    await screen.findByText("Alpha");
    expect(isActive(linkFor("Alpha"))).toBe("true");
    expect(isActive(linkFor("Beta"))).toBe("false");
  });

  it("marks the team active on a sibling route of its team root", async () => {
    renderSidebar({ initialPath: "/teams/alpha/archived" });
    await screen.findByText("Alpha");
    expect(isActive(linkFor("Alpha"))).toBe("true");
    expect(isActive(linkFor("Beta"))).toBe("false");
  });

  it("does not match a team whose id merely shares a prefix", async () => {
    const ab = makeTeam({ id: "ab", name: "Ab" });
    renderSidebar({ teams: [alpha, ab], initialPath: hrefFor("ab") });
    await screen.findByText("Ab");
    expect(isActive(linkFor("Ab"))).toBe("true");
    expect(isActive(linkFor("Alpha"))).toBe("false");
  });

  it("marks only the exact favorite project active", async () => {
    renderSidebar({
      favorites: [makeFavorite("p1", ["alpha"]), makeFavorite("p2", ["alpha"])],
      initialPath: `${hrefFor("alpha")}/p1`,
    });
    await screen.findByText("Project p1");
    expect(isActive(linkFor("Project p1"))).toBe("true");
    expect(isActive(linkFor("Project p2"))).toBe("false");
  });

  it("ISS-14520: keeps the origin project selected on an artifact opened from it, and only there", async () => {
    const favorites = [
      makeFavorite("p1", ["alpha"]),
      makeFavorite("p2", ["alpha"]),
    ];
    const issuePath = "/documents/ISS-1";
    const { navigation } = renderSidebar({
      favorites,
      initialPath: withProjectNavOrigin(issuePath, {
        teamId: "alpha",
        projectId: "p1",
      }),
    });
    await screen.findByText("Project p1");
    expect(isActive(linkFor("Project p1"))).toBe("true");
    expect(linkFor("Project p1")).toHaveAttribute("aria-current", "page");
    expect(isActive(linkFor("Project p2"))).toBe("false");
    expect(linkFor("Project p2")).not.toHaveAttribute("aria-current");
    expect(isActive(linkFor("Alpha"))).toBe("true");
    expect(isActive(linkFor("Beta"))).toBe("false");

    act(() => navigation.replace(issuePath));
    expect(isActive(linkFor("Project p1"))).toBe("false");
    expect(isActive(linkFor("Alpha"))).toBe("false");
  });
});

describe("SidebarTeams add team", () => {
  async function createTeam(name: string) {
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Add Team" }));
    await user.type(await screen.findByLabelText("Team Name"), name);
    const create = await screen.findByRole("button", { name: "Create Team" });
    await waitFor(() => expect(create.hasAttribute("disabled")).toBe(false));
    await user.click(create);
  }

  it("navigates to the new team's projects route after creation", async () => {
    const created = makeTeam({ id: "gamma", name: "Gamma" });
    const { navigation } = renderSidebar({
      extraRoutes: (route) => [route("POST", "/teams", () => created)],
    });
    await createTeam("Gamma");
    await waitFor(() =>
      expect(navigation.getCurrentHref()).toBe(hrefFor("gamma"))
    );
  });

  it("stays put when the host cannot yet build a link for the new team", async () => {
    const created = makeTeam({ id: "gamma", name: "Gamma" });
    const { navigation, writes } = renderSidebar({
      buildProjectsHref: (teamId) =>
        teamId === "gamma" ? null : hrefFor(teamId),
      extraRoutes: (route) => [route("POST", "/teams", () => created)],
    });
    await createTeam("Gamma");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Create Team" })).toBeNull()
    );
    expect(navigation.getCurrentHref()).toBe("/");
    expect(writes()).toEqual([
      { method: "POST", path: "/teams", body: { name: "Gamma" } },
    ]);
  });
});

describe("SidebarTeams team options", () => {
  async function openOptions(teamName: string) {
    const user = userEvent.setup();
    const row = (await screen.findByText(teamName)).closest("li");
    if (!row) {
      throw new Error(`row for ${teamName} missing`);
    }
    await user.click(
      await within(row).findByRole("button", { name: "Team options" })
    );
    return user;
  }

  it("offers an Archived Projects link under the team route", async () => {
    renderSidebar();
    await openOptions("Alpha");
    const archived = await screen.findByRole("menuitem", {
      name: "Archived Projects",
    });
    expect(archived.getAttribute("href")).toBe(`${hrefFor("alpha")}/archived`);
  });

  it("opens the team settings dialog in edit mode", async () => {
    renderSidebar();
    const user = await openOptions("Alpha");
    await user.click(await screen.findByRole("menuitem", { name: "Settings" }));
    expect(await screen.findByText("Edit Team")).toBeTruthy();
  });

  describe("deleting", () => {
    async function openDelete() {
      const user = await openOptions("Alpha");
      await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
      const dialog = await screen.findByRole("dialog");
      return { user, dialog };
    }

    it("closes the confirmation after the server confirms the delete", async () => {
      const { writes } = renderSidebar({
        extraRoutes: (route) => [
          route("DELETE", "/teams/alpha", () => ({ deleted: true })),
        ],
      });
      const { user, dialog } = await openDelete();
      expect(within(dialog).getByText("Delete Team")).toBeTruthy();
      await user.click(within(dialog).getByRole("button", { name: "Delete" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(writes()).toEqual([
        { method: "DELETE", path: "/teams/alpha", body: undefined },
      ]);
    });

    it("keeps the confirmation open when the delete is not confirmed", async () => {
      const { writes } = renderSidebar({
        extraRoutes: (route) => [
          route("DELETE", "/teams/alpha", () => ({ deleted: false })),
        ],
      });
      const { user, dialog } = await openDelete();
      await user.click(within(dialog).getByRole("button", { name: "Delete" }));
      await waitFor(() => expect(writes()).toHaveLength(1));
      await waitFor(() =>
        expect(
          within(dialog)
            .getByRole("button", { name: "Delete" })
            .hasAttribute("disabled")
        ).toBe(false)
      );
      expect(screen.getByRole("dialog")).toBeTruthy();
    });

    it("keeps the confirmation open when the delete request fails", async () => {
      const { writes } = renderSidebar({
        extraRoutes: (route) => [
          route(
            "DELETE",
            "/teams/alpha",
            () => ({}),
            () => SERVER_FAILURE
          ),
        ],
      });
      const { user, dialog } = await openDelete();
      await user.click(within(dialog).getByRole("button", { name: "Delete" }));
      await waitFor(() => expect(writes()).toHaveLength(1));
      await waitFor(() =>
        expect(
          within(dialog)
            .getByRole("button", { name: "Delete" })
            .hasAttribute("disabled")
        ).toBe(false)
      );
      expect(screen.getByRole("dialog")).toBeTruthy();
    });
  });
});
