import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag";
import { IssueStatus } from "@repo/api/src/types/document";
import {
  HierarchyAvailability,
  PROJECT_TREE_CATEGORY_PARAM,
  PROJECT_TREE_CONTRACT_VERSION,
  PROJECT_TREE_MAX_VISIBLE_LEVELS,
  PROJECT_TREE_ROOT_CURSOR_PARAM,
  ProjectTreeCategory,
  type ProjectTreeDetailsResponse,
  type TreeNode,
} from "@repo/api/src/types/project-tree";
import { PROJECT_LOADING_LABEL } from "@repo/app/projects/lib/project-artifact-list-copy";
import { ARTIFACT_BOARD_LABEL } from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-model";
import { ARTIFACT_LIST_RESULTS_ATTRIBUTE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-results-attribute";
import { SELECTION_ROW_MENU_LABELS } from "@repo/app/shared/components/selection-row-context-menu";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { MANUAL_REORDER_HANDLE_NAME_PATTERN } from "@repo/app/shared/lib/manual-reorder-handle-label";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { NARROW_STORY_VIEWPORT } from "@repo/app/shared/storybook/narrow-story-viewport";
import {
  getByRoleInOwnParent,
  queryByRoleInOwnParent,
} from "@repo/app/shared/storybook/scoped-role-query";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { MINIMAL_VIEWPORTS } from "storybook/viewport";
import ProjectDetailPage from "@/app/(authenticated)/[orgSlug]/teams/[teamId]/projects/[projectId]/page";
import { scrollStoryResultsToEnd } from "../support/grid-table-list-surface-story-fixtures";
import { rightClickRow } from "../support/row-context-menu-pointer";
import {
  completedProjectTreeFixture,
  emptyProjectTreeFixture,
  PROJECTS_PATH,
  PROJECTS_TEAM_ID,
  projectDetailBoardPageFixture,
  projectDetailFixture,
  projectsApiRoutes,
  projectsRoutes,
  projectsTeamFixture,
  projectTreeFixture,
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

const PROJECT_PATH = `/${LIVE_ORG_SLUG}${PROJECTS_PATH}/${projectDetailFixture.id}`;
const PROJECT_PARAMS = {
  projectId: projectDetailFixture.id,
  teamId: PROJECTS_TEAM_ID,
};
const projectHierarchyTreeFixture = buildProjectHierarchyTreeFixture();

const meta = {
  title: "Surfaces/Your Teams/Project Detail",
  tags: ["stable"],
  decorators: [withLiveRoute],
  render: () => (
    <LivePage activePath={PROJECTS_PATH}>
      <ProjectDetailPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: { path: PROJECT_PATH, params: PROJECT_PARAMS },

    appCore: {
      apiRoutes: projectsApiRoutes,
      enabledFlags: [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY],
    },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

function onTab(tab: string) {
  return {
    liveRoute: { path: `${PROJECT_PATH}?tab=${tab}`, params: PROJECT_PARAMS },
  };
}

function withRead(
  path: string,
  respond: FixtureRoute["respond"],
  status = 200
) {
  return {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path,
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
    await expect(
      (
        await canvas.findAllByText(
          projectDetailFixture.name,
          {},
          { timeout: 10_000 }
        )
      ).length
    ).toBeGreaterThan(0);
    await expectActiveNavItem(canvasElement, projectsTeamFixture.name);
  },
};

export const Loading: Story = {
  parameters: withRead(
    `/projects/${projectDetailFixture.id}`,
    () => new Promise(() => undefined)
  ),

  play: async ({ canvasElement }) => {
    await waitFor(() => {
      const statuses = within(canvasElement)
        .queryAllByRole("status")
        .filter((status) => status.textContent === PROJECT_LOADING_LABEL);
      expect(statuses).toHaveLength(1);
    });

    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("radiogroup", { name: "Filter by artifact type" })
    ).toBeVisible();
    const loading = canvas.getByTestId("project-page-loading");
    await expect(
      loading.querySelector("[style*='grid-template-columns']")
    ).not.toBeNull();
  },
};

export const Empty: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: `/projects/${projectDetailFixture.id}`,
          respond: () => ({ ...projectDetailFixture, completionPercentage: 0 }),
        },
        ...projectsRoutes(undefined, undefined, emptyProjectTreeFixture),
      ],
    },
  },
};

export const NoMatches: Story = {
  parameters: {
    appCore: {
      apiRoutes: projectsRoutes(
        undefined,
        undefined,
        completedProjectTreeFixture
      ),
    },
  },
};

export const ErrorState: Story = {
  name: "Error",
  parameters: withRead(`/projects/${projectDetailFixture.id}`, () => null, 500),
};

/**
 * A right-click on an Issue in the project opens its row menu (ISS-14491):
 * Mark complete, Add sub-issue, the row's links, Move to Project and Delete.
 */
export const RowMenu: Story = {
  parameters: onTab("issues"),
  play: async ({ canvasElement }) => {
    const titles = await within(canvasElement).findAllByText(
      "Wire session lanes into the branch trace",
      {},
      { timeout: 10_000 }
    );
    const row = titles
      .map((title) => title.closest<HTMLElement>("[data-grid-row]"))
      .find((candidate) => candidate !== null);
    if (!row) {
      throw new Error("Expected the Issue's grid row");
    }
    await rightClickRow(row);
    const body = within(canvasElement.ownerDocument.body);
    for (const name of [
      "Mark complete",
      "Add sub-issue",
      "Open detail",
      "Copy link",
      "Move to Project",
      "Delete",
    ]) {
      await expect(await body.findByRole("menuitem", { name })).toBeVisible();
    }
  },
};

/**
 * Two open Issues in the project are selected, and a right-click on one opens
 * the menu for the selection (ISS-14491): Mark complete, Copy links and Delete.
 */
export const RowsSelected: Story = {
  parameters: onTab("issues"),
  play: async ({ canvasElement }) => {
    const menu = await openSelectedRowsMenu(canvasElement, [
      "Wire session lanes into the branch trace",
      "Timeline zoom presets",
    ]);
    await expectMenuItems(menu, [
      SELECTION_ROW_MENU_LABELS.markComplete,
      SELECTION_ROW_MENU_LABELS.copyLinks,
      SELECTION_ROW_MENU_LABELS.delete,
    ]);
  },
};

export const Narrow: Story = {
  beforeEach: narrowStoryViewport,
  globals: { viewport: { value: "390-844" } },
  parameters: {
    liveRoute: {
      path: `${PROJECT_PATH}?columns=name`,
      params: PROJECT_PARAMS,
    },
    appCore: {
      enabledFlags: [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY],
    },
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
    await expect(canvas.getAllByRole("columnheader")).toHaveLength(1);
    await expect(
      canvasElement.querySelector('[data-grid-card-id] [data-slot="card"]')
    ).toBeNull();
    await expect(
      await canvas.findByText("Trace timeline rollout notes")
    ).toBeVisible();
    const rows = canvasElement.querySelectorAll<HTMLElement>(
      "[data-grid-row][data-grid-card-id]"
    );
    await expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      const nameCell = row.querySelector('[role="gridcell"]');
      const status = nameCell?.querySelector('[data-slot="status-icon"]');
      const title = nameCell?.querySelector(".truncate");
      if (!(status && title)) {
        throw new Error(
          `Missing narrow status or title in ${row.dataset.gridRowId}: status=${Boolean(status)} title=${Boolean(title)}`
        );
      }
      await expect(
        nameCell?.querySelector('[data-slot="status-icon"], .truncate')
      ).toBe(status);
    }
  },
};

export const ManualOrdering: Story = {
  parameters: {
    liveRoute: {
      path: `${PROJECT_PATH}?group=none`,
      params: PROJECT_PARAMS,
    },
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: `/projects/${projectDetailFixture.id}/tree`,
          respond: () => projectHierarchyTreeFixture,
        },
        {
          method: "GET",
          path: `/projects/${projectDetailFixture.id}/artifacts/placement`,
          respond: () => ({
            canPlaceArtifacts: true,
            projectId: projectDetailFixture.id,
            projectVersion: "story-version",
          }),
        },
        ...projectsApiRoutes,
      ] satisfies FixtureRoute[],
    },

    storySweep: { coverageMs: 6000 },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.findByRole("treegrid", {}, { timeout: 10_000 })
    ).resolves.toBeVisible();
    await openHierarchyRow(
      canvasElement,
      projectHierarchyTreeFixture.nodes[0]?.root.name ?? ""
    );
    await openHierarchyRow(
      canvasElement,
      projectHierarchyTreeFixture.nodes[0]?.children[0]?.name ?? ""
    );
    await openHierarchyRow(
      canvasElement,
      projectHierarchyTreeFixture.nodes[0]?.children[1]?.name ?? ""
    );
    const branch = projectHierarchyTreeFixture.nodes[0]?.children[2];
    const branchRow = branch
      ? canvas.getByText(branch.name).closest<HTMLElement>("[role=row]")
      : null;
    await expect(branchRow).not.toBeNull();
    await expect(branchRow).toHaveAttribute("aria-level", "4");
    const hierarchyRows = Array.from(
      canvas
        .getByRole("treegrid")
        .querySelectorAll<HTMLElement>(
          "[data-grid-row]:not([data-inline-create-row])"
        )
    );
    const inlineIssueRow = canvas
      .getByRole("treegrid")
      .querySelector<HTMLElement>("[data-inline-create-row]");
    await expect(inlineIssueRow).not.toBeNull();
    if (!inlineIssueRow) {
      throw new Error("Expected the inline Add issue row");
    }
    await expect(
      within(inlineIssueRow).getByRole("button", { name: "Add issue" })
    ).toBeVisible();
    const handles = within(canvasElement).getAllByRole("button", {
      name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
    });
    const checkboxes = canvasElement.querySelectorAll(
      '[data-grid-row] [role="checkbox"]'
    );
    await expect(handles.length).toBe(hierarchyRows.length);

    const rootSlug = projectHierarchyTreeFixture.nodes[0]?.root.slug ?? "";
    await expect(
      within(canvas.getByRole("treegrid")).getAllByText(rootSlug).length
    ).toBeGreaterThan(0);

    await expect(checkboxes.length).toBe(0);
  },
};

export const OverviewTab: Story = { parameters: onTab("overview") };

export const PRDsTab: Story = {
  name: "PRDs Tab",
  parameters: onTab("documents"),
};

export const IssuesTab: Story = { parameters: onTab("issues") };

export const PlansTab: Story = { parameters: onTab("plans") };

export const BranchesTab: Story = { parameters: onTab("branches") };

// Preview: continuous-scroll-lists is off in production
/** ISS-14439: both tabs walk their own root pages. */
export const ContinuousScroll: Story = {
  tags: ["!stable", "preview"],
  parameters: {
    ...onTab("all"),
    storySweep: { timeoutMs: 14_000 },
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: `/projects/${projectDetailFixture.id}/tree`,
          respond: ({ searchParams }) =>
            continuousProjectPage(
              searchParams.get(PROJECT_TREE_CATEGORY_PARAM) ===
                ProjectTreeCategory.Features,
              searchParams.get(PROJECT_TREE_ROOT_CURSOR_PARAM)
            ),
        },
        ...projectsApiRoutes,
      ] satisfies FixtureRoute[],
      enabledFlags: [
        ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY,
        CONTINUOUS_SCROLL_LISTS_FLAG_KEY,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [firstRoot, secondRoot] = projectHierarchyTreeFixture.nodes;
    const [firstChild, firstIssue, , secondIssue] = firstRoot?.children ?? [];
    if (!(firstRoot && secondRoot && firstChild && firstIssue && secondIssue)) {
      throw new Error("Expected two Project Detail pages per tab");
    }
    const append = async (
      first: string,
      second: string,
      expandedChild?: string
    ) => {
      const scroller = await waitFor(() => {
        const results = canvasElement.querySelector<HTMLElement>(
          `[${ARTIFACT_LIST_RESULTS_ATTRIBUTE}]`
        );
        if (!results) {
          throw new Error("Expected Project Detail results");
        }
        expect(within(results).getByText(first)).toBeVisible();
        // After a tab switch the previous tab's rows, which hold `second`, are
        // still mounted until the new tab's first page replaces them.
        expect(within(results).queryByText(second)).toBeNull();
        return results;
      });
      const rows = within(scroller);
      if (expandedChild) {
        await openHierarchyRow(canvasElement, first);
        await expect(await rows.findByText(expandedChild)).toBeVisible();
      }
      scrollStoryResultsToEnd(scroller);
      await expect(await rows.findByText(second)).toBeVisible();
      await expect(rows.getByText(first)).toBeVisible();
      if (expandedChild) {
        await expect(rows.getByText(expandedChild)).toBeVisible();
      }
      await expect(
        queryByRoleInOwnParent(canvasElement, "link", "Go to next page")
      ).toBeNull();
    };
    await append(firstRoot.root.name, secondRoot.root.name, firstChild.name);
    await userEvent.click(
      getByRoleInOwnParent(canvasElement, "radio", "Issues")
    );
    await append(firstIssue.name, secondIssue.name);
    await expect(canvas.queryByText(secondRoot.root.name)).toBeNull();
  },
};

export const BoardView: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: `/projects/${projectDetailFixture.id}/artifacts/board`,
          respond: () => projectDetailBoardPageFixture,
        },
        ...projectsApiRoutes,
      ],
    },
    liveRoute: {
      params: PROJECT_PARAMS,
      path: `${PROJECT_PATH}?layout=board&group=status`,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "group",
        { name: ARTIFACT_BOARD_LABEL },
        { timeout: 10_000 }
      )
    ).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Filters" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Sort" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Options" })).toBeVisible();
  },
};

function buildProjectHierarchyTreeFixture(): ProjectTreeDetailsResponse {
  const rootNode = projectTreeFixture.nodes[0];
  const runbookNode = projectTreeFixture.nodes[1];
  const branchNode = projectTreeFixture.nodes[2];
  const [plan, firstIssue, secondIssue, thirdIssue] = rootNode?.children ?? [];
  if (
    !(
      rootNode &&
      runbookNode &&
      branchNode &&
      plan &&
      firstIssue &&
      secondIssue &&
      thirdIssue
    )
  ) {
    throw new Error(
      "Project Detail hierarchy story requires its tree fixtures"
    );
  }
  const rootId = rootNode.root.id;
  return {
    externalParents: [],
    projectVersion: "story-version",
    hierarchy: {
      capabilities: {
        childPaging: true,
        exactPlacement: true,
        maxVisibleLevels: PROJECT_TREE_MAX_VISIBLE_LEVELS,
        mutationVersion: "story-hierarchy-version",
        rootPaging: true,
      },
      contractVersion: PROJECT_TREE_CONTRACT_VERSION,
      diagnostics: [],
      diagnosticsComplete: true,
    },
    nodes: [
      {
        root: rootNode.root,
        hierarchy: projectHierarchyState(3, [rootId]),
        children: [
          {
            ...plan,
            depth: 1,
            hierarchy: projectHierarchyState(1, [rootId, plan.id]),
            parentId: rootId,
          },
          {
            ...firstIssue,
            depth: 2,
            hierarchy: projectHierarchyState(1, [
              rootId,
              plan.id,
              firstIssue.id,
            ]),
            parentId: plan.id,
          },
          {
            ...branchNode.root,
            depth: 3,
            hierarchy: projectHierarchyState(0, [
              rootId,
              plan.id,
              firstIssue.id,
              branchNode.root.id,
            ]),
            linkType: LinkType.Produces,
            parentId: firstIssue.id,
          },
          {
            ...secondIssue,
            depth: 1,
            hierarchy: projectHierarchyState(0, [rootId, secondIssue.id]),
            parentId: rootId,
          },
          {
            ...thirdIssue,
            depth: 1,
            hierarchy: projectHierarchyState(0, [rootId, thirdIssue.id]),
            parentId: rootId,
          },
        ],
      },
      {
        ...runbookNode,
        hierarchy: projectHierarchyState(0, [runbookNode.root.id]),
      },
    ],
  };
}

function projectHierarchyState(childCount: number, hierarchyPath: string[]) {
  return {
    availability: HierarchyAvailability.Complete,
    canMove: true,
    childCount,
    hierarchyPath,
  };
}

function continuousProjectPage(
  issues: boolean,
  cursor: string | null
): ProjectTreeDetailsResponse {
  const [first, second] = projectHierarchyTreeFixture.nodes;
  const [, firstIssue, , secondIssue] = first?.children ?? [];
  const scope = issues ? ProjectTreeCategory.Features : "all";
  const nextCursor = `story-${scope}-next`;
  if (cursor !== null && cursor !== nextCursor) {
    throw new Error("Project Detail reused a cursor from another tab");
  }
  const initial = cursor === null;
  const issue = initial ? firstIssue : secondIssue;
  const hierarchyNode = initial ? first : second;
  const issueNode = issue
    ? {
        root: issue,
        children: [],
        hierarchy: projectHierarchyState(0, [issue.id]),
      }
    : undefined;
  const node = issues ? issueNode : hierarchyNode;
  const hierarchy = projectHierarchyTreeFixture.hierarchy;
  if (!(node && hierarchy)) {
    throw new Error("Expected a project cursor page fixture");
  }
  return {
    ...projectHierarchyTreeFixture,
    hierarchy: {
      ...hierarchy,
      ...(cursor === null && { rootNextCursor: nextCursor }),
    },
    nodes: initial
      ? [node, ...continuousProjectFirstPageFill(node, scope)]
      : [node],
  };
}

function continuousProjectFirstPageFill(
  node: TreeNode,
  scope: string
): TreeNode[] {
  return Array.from({ length: CONTINUOUS_FIRST_PAGE_ROOTS - 1 }, (_, index) => {
    const id = `story-project-${scope}-${index}`;
    return {
      root: { ...node.root, id, name: `Project artifact ${index + 1}` },
      children: [],
      hierarchy: projectHierarchyState(0, [id]),
    };
  });
}

async function openHierarchyRow(
  canvasElement: HTMLElement,
  title: string
): Promise<void> {
  const canvas = within(canvasElement);
  const row = (await canvas.findAllByText(title))
    .map((element) => element.closest<HTMLElement>("[role=row]"))
    .find((candidate): candidate is HTMLElement => candidate !== null);
  if (!row) {
    throw new Error(`Project Detail hierarchy story requires the ${title} row`);
  }
  const disclosure = within(row).queryByRole("button", {
    name: "Expand row",
  });
  if (disclosure) {
    await userEvent.click(disclosure);
  }
}

/**
 * At rest a continuous list keeps reading until
 * `CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS` (ISS-14526, list-near-end.ts)
 * viewports of rows lie past the visible ones, so in a real browser a 25-row
 * first page pulls in the next page before any scroll. 50 rows outlast that
 * at the browser lane's 1280x720 viewport, so the next page waits for the
 * play's scroll.
 */
const CONTINUOUS_FIRST_PAGE_ROOTS = 2 * DEFAULT_TABLE_PAGE_SIZE;
