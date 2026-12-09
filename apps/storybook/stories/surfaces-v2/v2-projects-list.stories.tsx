import { PROJECTS_HEADING } from "@repo/app/projects/lib/project-archived-copy";
import { ARTIFACT_BOARD_CARD_TITLE_CLASS } from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-card";
import { ARTIFACT_DATE_FILTER_LABEL } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-date-dimension";
import { DATE_RANGES } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { SELECTION_ROW_MENU_LABELS } from "@repo/app/shared/components/selection-row-context-menu";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { NARROW_STORY_VIEWPORT } from "@repo/app/shared/storybook/narrow-story-viewport";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { MINIMAL_VIEWPORTS } from "storybook/viewport";
import TeamProjectsPage from "@/app/(authenticated)/[orgSlug]/teams/[teamId]/projects/page";
import {
  PROJECTS_PATH,
  PROJECTS_TEAM_ID,
  projectsApiRoutes,
  projectsFixture,
  projectsRoutes,
  projectsTeamFixture,
} from "./fixtures/projects-fixtures";
import {
  expectMenuItems,
  openSelectedRowsMenu,
} from "./fixtures/row-menu-plays";
import { LivePage } from "./live-page";
import {
  expectActiveNavItem,
  LIVE_ORG_SLUG,
  narrowStoryViewport,
  withLiveRoute,
} from "./live-route";
import { headerTemplateTracks } from "./narrow-pinned-name";

// is one state the live page reaches from its team and projects reads.
// `Narrow` exercises the portable surface's shared responsive owner.

const ADD_PROJECT_BUTTON = /Add Project/;

const meta = {
  title: "Surfaces/Your Teams/Projects List",
  tags: ["stable"],
  decorators: [withLiveRoute],
  render: () => (
    <LivePage activePath={PROJECTS_PATH}>
      <TeamProjectsPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: {
      path: `/${LIVE_ORG_SLUG}${PROJECTS_PATH}`,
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
    const [first] = projectsFixture;
    await expect(
      await canvas.findByText(first?.name ?? "", {}, { timeout: 10_000 })
    ).toBeVisible();
    await expectActiveNavItem(canvasElement, projectsTeamFixture.name);
    await expectOnePageHeader(canvasElement);
    const header = canvasElement.querySelector("header");
    if (!header) {
      throw new Error("The Projects page must render the shell header");
    }
    await expect(
      within(header).getByRole("button", { name: ADD_PROJECT_BUTTON })
    ).toBeVisible();

    const range = canvas.getByRole("radiogroup", {
      name: ARTIFACT_DATE_FILTER_LABEL,
    });
    await expect(
      within(range).getByRole("radio", { name: DATE_RANGES[0].label })
    ).toHaveAttribute("aria-checked", "true");
    await expect(
      canvas.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
  },
};

export const Loading: Story = {
  parameters: projectsRead(() => new Promise(() => undefined)),
  play: async ({ canvasElement }) => {
    await expectOnePageHeader(canvasElement);
  },
};

export const Empty: Story = {
  parameters: { appCore: { apiRoutes: projectsRoutes([]) } },
};

export const ErrorState: Story = {
  name: "Error",
  parameters: projectsRead(() => null, 500),
};

// Preview: artifact-bulk-action-bar is off in production
/**
 * Two projects are selected, and a right-click on one opens the menu for the
 * selection (ISS-14491): Mark complete, Copy links and Delete.
 */
export const RowsSelected: Story = {
  tags: ["!stable", "preview"],
  parameters: {
    appCore: {
      apiRoutes: projectsApiRoutes,
      enabledFlags: [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY],
    },
  },
  play: async ({ canvasElement }) => {
    const menu = await openSelectedRowsMenu(
      canvasElement,
      projectsFixture.slice(0, 2).map((project) => project.name)
    );
    await expectMenuItems(menu, [
      SELECTION_ROW_MENU_LABELS.markComplete,
      SELECTION_ROW_MENU_LABELS.copyLinks,
      SELECTION_ROW_MENU_LABELS.delete,
    ]);
  },
};

export const Board: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [first] = projectsFixture;
    await canvas.findByText(first?.name ?? "", {}, { timeout: 10_000 });

    const [boardView] = canvas.getAllByRole("radio", { name: "Board view" });
    if (boardView) {
      await userEvent.click(boardView);
    }
    await waitFor(() => expect(canvas.queryByRole("columnheader")).toBeNull());
    const title = await canvas.findByText(
      first?.name ?? "",
      {},
      { timeout: 10_000 }
    );

    await expect(title).toHaveClass("line-clamp-3", "wrap-anywhere");
    await expect(title.parentElement).toHaveClass(
      ...ARTIFACT_BOARD_CARD_TITLE_CLASS.split(" ")
    );
  },
};

export const Narrow: Story = {
  beforeEach: narrowStoryViewport,
  globals: { viewport: { value: "390-844" } },
  parameters: {
    viewport: {
      options: {
        ...MINIMAL_VIEWPORTS,
        "390-844": NARROW_STORY_VIEWPORT,
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "columnheader",
        { name: "Name" },
        { timeout: 10_000 }
      )
    ).toBeVisible();
    await expect(canvas.getAllByRole("columnheader").length).toBeGreaterThan(1);
    const grid = canvas.getByRole("grid");
    await expect(grid).toHaveClass("min-w-fit");
    await expect(canvasElement.querySelector('[data-slot="card"]')).toBeNull();

    const firstRow = await waitFor(
      () => {
        const row = grid.querySelector(
          `[data-grid-row-id="${projectsFixture[0]?.id}"]`
        );
        if (!row) {
          throw new Error("The narrow Projects row must own its project name");
        }
        return row;
      },
      { timeout: 10_000 }
    );
    if (!firstRow) {
      throw new Error("The narrow Projects row must own its project name");
    }
    // ISS-14200: every checked-visible column stays reachable below 768px;
    // IL-20 (ISS-14493) caps the pinned Name to keep a data strip in view.
    await waitFor(() => {
      expect(headerTemplateTracks(canvasElement)[0]).toBe("278px");
    });
    fireEvent.contextMenu(firstRow);
    await expect(
      await within(canvasElement.ownerDocument.body).findByRole("menuitem", {
        name: "Delete project",
      })
    ).toBeVisible();
  },
};

async function expectOnePageHeader(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  const headings = await canvas.findAllByRole(
    "heading",
    { level: 1 },
    { timeout: 10_000 }
  );
  await expect(headings).toHaveLength(1);
  await expect(headings[0]).toHaveTextContent(PROJECTS_HEADING);
  await expect(headings[0]).toHaveClass("sr-only");
}
