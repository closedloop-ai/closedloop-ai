import { ARCHIVED_PROJECTS_HEADING } from "@repo/app/projects/lib/project-archived-copy";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import TeamArchivedProjectsPage from "@/app/(authenticated)/[orgSlug]/teams/[teamId]/projects/archived/page";
import {
  archivedProjectsFixture,
  PROJECTS_PATH,
  PROJECTS_TEAM_ID,
  projectsApiRoutes,
  projectsFixture,
  projectsRoutes,
  projectsTeamFixture,
} from "./fixtures/projects-fixtures";
import { LivePage } from "./live-page";
import {
  expectActiveNavItem,
  LIVE_ORG_SLUG,
  withLiveRoute,
} from "./live-route";

const meta = {
  title: "Surfaces/Your Teams/Archived Projects",
  tags: ["stable"],
  decorators: [withLiveRoute],
  render: () => (
    <LivePage activePath={PROJECTS_PATH}>
      <TeamArchivedProjectsPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: {
      path: `/${LIVE_ORG_SLUG}${PROJECTS_PATH}/archived`,
      params: { teamId: PROJECTS_TEAM_ID },
    },
    appCore: { apiRoutes: projectsApiRoutes },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

function projectsRead(respond: FixtureRoute["respond"], status?: number) {
  return {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: "/projects",
          respond,
          status,
          error: "Internal server error",
        },
        ...projectsApiRoutes,
      ] satisfies FixtureRoute[],
    },
  };
}

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [first] = archivedProjectsFixture;
    await expect(
      await canvas.findByText(first?.name ?? "", {}, { timeout: 10_000 })
    ).toBeVisible();
    await expectActiveNavItem(canvasElement, projectsTeamFixture.name);
    const headings = canvas.getAllByRole("heading", { level: 1 });
    await expect(headings).toHaveLength(1);
    await expect(headings[0]).toHaveTextContent(ARCHIVED_PROJECTS_HEADING);
    await expect(headings[0]).toHaveClass("sr-only");
  },
};

export const Loading: Story = {
  parameters: projectsRead(() => new Promise(() => undefined)),
};

export const Empty: Story = {
  parameters: { appCore: { apiRoutes: projectsRoutes(projectsFixture, []) } },
};

export const ErrorState: Story = {
  name: "Error",
  parameters: projectsRead(() => null, 500),
};
