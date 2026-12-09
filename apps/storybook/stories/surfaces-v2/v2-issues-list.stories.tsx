import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag";
import { IssueStatus } from "@repo/api/src/types/document";
import { issueCreationRoutes } from "@repo/app/issues/components/issue-creation/issue-creation-story-fixtures";
import { ISSUES_V2_LIST_CONFIG } from "@repo/app/issues/lib/issues-v2-list-config";
import { ARTIFACT_LIST_RESULTS_ATTRIBUTE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-results-attribute";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { SELECTION_ROW_MENU_LABELS } from "@repo/app/shared/components/selection-row-context-menu";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  NARROW_STORY_VIEWPORT,
  NARROW_STORY_VIEWPORT_ID,
} from "@repo/app/shared/storybook/narrow-story-viewport";
import {
  getByRoleInOwnParent,
  queryByRoleInOwnParent,
} from "@repo/app/shared/storybook/scoped-role-query";
import { AFTER_ROWS_ROW_ID } from "@repo/design-system/lib/grid-table-v2-after-row";
import { isGridChromeRowId } from "@repo/design-system/lib/grid-table-v2-chrome-rows";
import { INLINE_CREATE_ROW_ATTRIBUTE } from "@repo/design-system/lib/table-inline-create-row-attribute";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { MINIMAL_VIEWPORTS } from "storybook/viewport";
import IssuesPage from "@/app/(authenticated)/[orgSlug]/issues/page";
import { hasBrowserLayout } from "../support/grid-table-list-surface-story-fixtures";
import { rightClickRow } from "../support/row-context-menu-pointer";
import {
  issuesListFixture,
  issuesListLongFixture,
  issuesListRoutes,
  issuesPagedListRoutes,
} from "./fixtures/issues-list-fixtures";
import {
  expectMenuItems,
  openSelectedRowsMenu,
} from "./fixtures/row-menu-plays";
import { LivePage } from "./live-page";
import {
  expectActiveNavItem,
  forgetListView,
  narrowStoryViewport,
} from "./live-route";
import { headerTemplateTracks } from "./narrow-pinned-name";

const STATUS_BACKLOG_TRIGGER = /^Todo, Backlog$/;

const NAME_FIRST = "Design the full four-tab Document detail page (12)";

const SORTED_PAGE_READOUT = /^1–25 of 30 issues$/;
const COMPACT_SORT_TRIGGER = /^(Add sort|Sort by)$/;

const ISSUES_LIST_FLAGS = [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY];

// No controls: these stories render fixture-driven Issues page states.
const meta = {
  title: "Surfaces/Artifacts/Issues/Issues List",
  tags: ["preview"],
  beforeEach: () => forgetListView(ISSUES_V2_LIST_CONFIG.viewStateKey),
  render: () => (
    <LivePage activePath="/issues">
      <IssuesPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: {
      apiRoutes: issuesListRoutes(),
      enabledFlags: ISSUES_LIST_FLAGS,
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const COLUMN_HEADERS = [
  "Name",
  "Owner",
  "Collaborators",
  "Status",
  "Branch",
  "Related Sessions",
  "Comments",
  "Updated",
  "Tags",
  "Priority",
  "Dependencies",
];

const GROUPS_BUTTON_NAME = /^Group/;

async function findFirstIssue(canvasElement: HTMLElement) {
  const [first] = issuesListFixture;
  return await within(canvasElement).findByText(
    first?.title ?? "",
    {},
    { timeout: 10_000 }
  );
}

function issuesRead(
  respond: FixtureRoute["respond"],
  status?: number
): Story["parameters"] {
  return {
    appCore: {
      apiRoutes: [
        { method: "GET", path: "/documents", respond, status },
        ...issuesListRoutes(),
      ] satisfies FixtureRoute[],
    },
  };
}

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await findFirstIssue(canvasElement)).toBeVisible();
    for (const name of COLUMN_HEADERS) {
      await expect(
        canvas.getByRole("columnheader", { name })
      ).toBeInTheDocument();
    }
    await expect(
      canvas.queryByRole("columnheader", { name: "Type" })
    ).toBeNull();

    await expect(
      canvas.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
    await expect(headerAddIssue(canvasElement)).toBeVisible();

    await expectActiveNavItem(canvasElement, "Issues");
    await openIssueRowMenu(canvasElement, IssueStatus.InProgress);
    await expect(
      await screen.findByRole("menuitem", { name: "Mark complete" })
    ).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await openIssueRowMenu(canvasElement, IssueStatus.Done);
    await expect(
      await screen.findByRole("menuitem", { name: "Add sub-issue" })
    ).toBeVisible();
    await expect(
      screen.queryByRole("menuitem", { name: "Mark complete" })
    ).toBeNull();
  },
};

export const Loading: Story = {
  parameters: issuesRead(() => new Promise(() => undefined)),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("Loading issues…")
    ).toBeInTheDocument();

    // the column header; the inline add row joins below the issues once they
    // land. It reads "Add issue" like the header (ISS-14493 IL-5), so it is
    // found by its row attribute rather than its name.
    await expect(
      canvasElement.querySelector(`[${INLINE_CREATE_ROW_ATTRIBUTE}]`)
    ).toBeNull();
    await expect(canvas.getAllByRole("columnheader").length).toBeGreaterThan(0);
  },
};

export const LoadingCells: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: "/artifacts/collaborators",
          respond: () => new Promise(() => undefined),
        },
        ...issuesListRoutes(),
      ] satisfies FixtureRoute[],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cells = await canvas.findAllByText(
      "Loading comments",
      {},
      { timeout: 10_000 }
    );
    await expect(cells.length).toBeGreaterThan(0);
    await expect(cells[0].closest("[role='status']")).toBeNull();

    cells[0].parentElement?.scrollIntoView?.({
      block: "nearest",
      inline: "center",
    });
  },
};

export const Empty: Story = {
  parameters: { appCore: { apiRoutes: issuesListRoutes([]) } },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText(
        "No issues yet",
        {},
        { timeout: 10_000 }
      )
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: "Error",
  parameters: issuesRead(() => null, 500),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("Couldn't load issues", {}, { timeout: 10_000 })
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Try again" })
    ).toBeEnabled();
  },
};

/**
 * Two open issues are selected, and a right-click on one opens the menu for
 * the selection (ISS-14491): Mark complete, Copy links and Delete.
 */
export const RowsSelected: Story = {
  play: async ({ canvasElement }) => {
    const menu = await openSelectedRowsMenu(
      canvasElement,
      [IssueStatus.InProgress, IssueStatus.Todo].map(
        (status) =>
          issuesListFixture.find((item) => item.status === status)?.title ?? ""
      )
    );
    await expectMenuItems(menu, [
      SELECTION_ROW_MENU_LABELS.markComplete,
      SELECTION_ROW_MENU_LABELS.copyLinks,
      SELECTION_ROW_MENU_LABELS.delete,
    ]);
  },
};

export const LiveContinuousScroll: Story = {
  parameters: {
    appCore: {
      apiRoutes: issuesPagedListRoutes(issuesListLongFixture),
      enabledFlags: [CONTINUOUS_SCROLL_LISTS_FLAG_KEY],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText(
      issuesListLongFixture[0]?.title ?? "",
      {},
      { timeout: 10_000 }
    );
    await expect(
      canvas.queryByRole("link", { name: "Go to next page" })
    ).toBeNull();
  },
};

export const LiveSortedPages: Story = {
  parameters: {
    appCore: {
      apiRoutes: issuesPagedListRoutes(issuesListLongFixture),
      enabledFlags: [],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText(
      issuesListLongFixture[0]?.title ?? "",
      {},
      { timeout: 10_000 }
    );
    const compactView = queryByRoleInOwnParent(canvasElement, "button", "View");
    if (compactView) {
      await userEvent.click(compactView);
      const sort = await screen.findByRole("menuitem", {
        name: COMPACT_SORT_TRIGGER,
      });
      sort.focus();
      await userEvent.keyboard("{ArrowRight}");
      await userEvent.click(
        await screen.findByRole("menuitem", { name: "Name" })
      );
    } else {
      await userEvent.click(
        getByRoleInOwnParent(canvasElement, "button", "Sort")
      );
      await userEvent.click(
        await screen.findByRole("menuitem", { name: "Name" })
      );
    }

    await waitFor(
      () => expect(firstDrawnRow(canvasElement)).toHaveTextContent(NAME_FIRST),
      { timeout: 10_000 }
    );
    await expect(
      await canvas.findByText(SORTED_PAGE_READOUT, {}, { timeout: 10_000 })
    ).toBeVisible();
    await expect(
      getByRoleInOwnParent(canvasElement, "link", "Go to next page")
    ).toBeVisible();
  },
};

export const Board: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await findFirstIssue(canvasElement);

    const [boardView] = canvas.getAllByRole("radio", { name: "Board view" });
    if (boardView) {
      await userEvent.click(boardView);
    }
    await expect(await findFirstIssue(canvasElement)).toBeVisible();
    await expect(canvas.queryByRole("columnheader")).toBeNull();
  },
};

export const GroupedByProject: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await findFirstIssue(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: GROUPS_BUTTON_NAME })
    );
    await userEvent.click(
      await screen.findByRole("combobox", {
        name: "Primary grouping field",
        hidden: true,
      })
    );
    await userEvent.click(
      await screen.findByRole("option", { name: "Project", hidden: true })
    );
    await userEvent.keyboard("{Escape}");
    const group = await canvas.findByText(
      "Documents & Issues",
      {},
      { timeout: 10_000 }
    );
    await expect(group).toBeVisible();
    await expect(canvas.getByText("Platform")).toBeVisible();
    await expectGroupedLabelsStayPinned(canvasElement, group);
  },
};

export const CreateIssue: Story = {
  parameters: {
    appCore: {
      apiRoutes: [...issuesListRoutes(), ...issueCreationRoutes()],
      enabledFlags: ISSUES_LIST_FLAGS,
    },

    storySweep: { coverageMs: 6000 },
  },
  play: async ({ canvasElement }) => {
    await findFirstIssue(canvasElement);
    await userEvent.click(headerAddIssue(canvasElement));
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      await body.findByRole("dialog", { name: "Create issue" })
    ).toBeVisible();
    await expect(
      body.getByRole("button", { name: "Set project… Required" })
    ).toBeVisible();
    await expect(
      body.getByRole("button", { name: STATUS_BACKLOG_TRIGGER })
    ).toHaveTextContent("Backlog");
  },
};

function headerAddIssue(canvasElement: HTMLElement) {
  const button = within(canvasElement)
    .getAllByRole("button", { name: "Add issue" })
    .find(
      (candidate) => !candidate.closest(`[${INLINE_CREATE_ROW_ATTRIBUTE}]`)
    );
  if (!button) {
    throw new Error("Expected the Issues header's Add issue button");
  }
  return button;
}

async function openIssueRowMenu(
  canvasElement: HTMLElement,
  status: IssueStatus
) {
  const issue = issuesListFixture.find((item) => item.status === status);
  const text = await within(canvasElement).findByText(issue?.title ?? "");
  const row = text.closest<HTMLElement>("[data-grid-row]");
  if (!row) {
    throw new Error("Expected an Issue grid row");
  }
  await rightClickRow(row);
}

export const Dark: Story = { globals: { theme: "dark" } };

export const Narrow: Story = {
  beforeEach: narrowStoryViewport,
  globals: { viewport: { value: NARROW_STORY_VIEWPORT_ID } },
  parameters: {
    viewport: {
      options: {
        ...MINIMAL_VIEWPORTS,
        "390-844": NARROW_STORY_VIEWPORT,
      },
    },
  },
  play: async ({ canvasElement, globals, parameters }) => {
    expect(globals.viewport?.value).toBe(NARROW_STORY_VIEWPORT_ID);
    expect(parameters.viewport?.options?.[NARROW_STORY_VIEWPORT_ID]).toEqual(
      NARROW_STORY_VIEWPORT
    );
    const firstIssue = await findFirstIssue(canvasElement);
    await expect(firstIssue).toBeVisible();
    const grid = within(canvasElement).getByRole("treegrid");
    expect(grid.contains(firstIssue)).toBe(true);
    expect(within(grid).getAllByRole("columnheader").length).toBeGreaterThan(1);
    // ISS-14200: every checked-visible column stays reachable below 768px;
    // IL-20 (ISS-14493) caps the pinned Name to keep a data strip in view.
    await waitFor(() => {
      expect(headerTemplateTracks(canvasElement)[1]).toBe(
        "minmax(min(calc(280px + (var(--icon-lg) + var(--density-cozy)) * 3), 242px), 242px)"
      );
    });
  },
};

/** ISS-14493 IL-20 revisits the adopted mobile list at both ends of its swipe. */
export const SwipeToSlug: Story = {
  ...Narrow,
  play: async ({ canvasElement }) => {
    const grid = await within(canvasElement).findByRole("treegrid");
    await waitFor(() =>
      expect(grid).toHaveAttribute("data-grid-lead-collapse")
    );
    const firstIssue = await findFirstIssue(canvasElement);
    expect(grid).toContainElement(firstIssue);
    const titleLink = firstIssue.closest("[data-grid-lead-link]");
    const normal = titleLink?.querySelector<HTMLElement>(
      "[data-grid-lead-normal]"
    );
    const compactSlug = titleLink?.querySelector(
      "[data-grid-lead-compact-text]"
    );
    if (!(normal && compactSlug)) {
      throw new Error("The pinned title link needs both labels");
    }
    const slug = issuesListFixture[0]?.slug ?? "";
    const restingSlug = within(normal).getByText(slug);
    expect(normal).toContainElement(firstIssue);
    expect(compactSlug).toHaveTextContent(slug);
    const name = within(grid).getByRole("columnheader", {
      name: "Name",
    });
    const scrollport = grid.closest<HTMLElement>(
      `[${ARTIFACT_LIST_RESULTS_ATTRIBUTE}]`
    );
    const restingWidth = name.getBoundingClientRect().width;
    // The portable play runner has no layout. Chromium also checks the swipe.
    if (restingWidth === 0) {
      return;
    }
    if (!scrollport) {
      throw new Error("The grid needs its list scrollport");
    }
    try {
      scrollport.scrollLeft = scrollport.scrollWidth;
      await waitFor(() => {
        expect(name.getBoundingClientRect().width).toBeCloseTo(100, 0);
        expect(compactSlug).toBeVisible();
        expect(normal).not.toBeVisible();
      });
      scrollport.scrollLeft = 0;
      await waitFor(() => {
        expect(name.getBoundingClientRect().width).toBeCloseTo(restingWidth, 0);
        expect(normal).toBeVisible();
        expect(firstIssue).toBeVisible();
        expect(restingSlug).toBeVisible();
        expect(compactSlug).not.toBeVisible();
      });
    } finally {
      scrollport.scrollLeft = 0;
    }
  },
};

function firstDrawnRow(canvasElement: HTMLElement): HTMLElement | undefined {
  return Array.from(
    canvasElement.querySelectorAll<HTMLElement>("[data-grid-row-id]")
  ).find((row) => {
    const id = row.dataset.gridRowId ?? "";
    return !(isGridChromeRowId(id) || id === AFTER_ROWS_ROW_ID);
  });
}
async function expectGroupedLabelsStayPinned(
  canvasElement: HTMLElement,
  group: HTMLElement
) {
  const scroller = canvasElement.querySelector<HTMLElement>(
    `[${ARTIFACT_LIST_RESULTS_ATTRIBUTE}]`
  );
  if (!(scroller && hasBrowserLayout(scroller))) {
    return;
  }
  const inlineRow = scroller.querySelector(`[${INLINE_CREATE_ROW_ATTRIBUTE}]`);
  if (!(inlineRow instanceof HTMLElement)) {
    throw new Error("Expected the grouped Issues grid's inline create row");
  }
  const create = within(inlineRow).getByRole("button", { name: "Add issue" });
  const start = scroller.scrollLeft;
  const leftEdges = [group, create].map(
    (item) => item.getBoundingClientRect().left
  );
  try {
    scroller.scrollLeft = scroller.scrollWidth;
    await expect(scroller.scrollLeft).toBeGreaterThan(start);
    for (const [index, item] of [group, create].entries()) {
      await expect(item.getBoundingClientRect().left).toBeCloseTo(
        leftEdges[index] ?? 0,
        0
      );
    }
  } finally {
    scroller.scrollLeft = start;
  }
}
