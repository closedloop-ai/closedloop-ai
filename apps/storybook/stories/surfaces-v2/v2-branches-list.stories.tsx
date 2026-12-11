import {
  BATCH_ITEM_FAILURE_MESSAGE,
  BatchItemFailureCode,
} from "@repo/api/src/types/batch-mutation-result";
import { BranchStatus } from "@repo/api/src/types/branch";
import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag";
import {
  ArtifactTagAvailability,
  TagEntityType,
} from "@repo/api/src/types/tag";
import { APPROVED_BRANCH_COLUMN_SPECS } from "@repo/app/branches/components/approved-branches-grid-adapter";
import { BranchesListSurfaceV2PreviewSummaryState as PreviewSummaryState } from "@repo/app/branches/components/branches-list-surface-v2-demo";
import {
  BRANCH_NAME_COLUMN_ID,
  branchColumnLabel,
} from "@repo/app/branches/lib/branch-column-view-model";
import { BRANCHES_LIST_LOADING_LABEL } from "@repo/app/branches/lib/branches-list-loading-labels";
import { BRANCHES_NOUN } from "@repo/app/branches/lib/branches-noun";
import { BRANCHES_HEADLINE_CARD_LABEL } from "@repo/app/branches/lib/branches-summary-card-ids";
import { MOVE_TO_PROJECT_BULK_ACTION_LABEL } from "@repo/app/shared/bulk-actions/move-to-project-presentation";
import { selectionSentence } from "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { artifactColumnDefinitions } from "@repo/app/shared/components/generic-artifact-surface/fixtures";
import {
  LIST_TOOLBAR_FILTER_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "@repo/app/shared/components/list-toolbar-copy";
import { PRODUCT_GRID_FAVORITE_COLUMN_LABEL } from "@repo/app/shared/lib/product-grid-favorites";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { NARROW_STORY_VIEWPORT } from "@repo/app/shared/storybook/narrow-story-viewport";
import { getByRoleInOwnParent } from "@repo/app/shared/storybook/scoped-role-query";
import {
  BULK_REMOVE_TAG_ACTION_LABEL,
  BULK_TAG_ACTION_LABEL,
} from "@repo/app/tags/lib/bulk-tag-labels";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { ROW_ACTIONS_COLUMN_ID } from "@repo/design-system/components/ui/grid-table";
import {
  GRID_TABLE_PAGINATION_BAND_TEST_ID,
  GRID_TABLE_SCROLL_BAND_TEST_ID,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { MINIMAL_VIEWPORTS } from "storybook/viewport";
import BranchesPage from "@/app/(authenticated)/[orgSlug]/branches/page";
import { scrollStoryResultsToEnd } from "../support/grid-table-list-surface-story-fixtures";
import { rightClickRow } from "../support/row-context-menu-pointer";
import {
  branchContinuationRoutes,
  branchesEmptyAnalytics,
  branchesListApiRoutes,
  branchesListRoutes,
  branchesListRowsFixture,
  branchListResponse,
  expectBoundedBranchesFooter,
  expectOnScreen,
} from "./fixtures/branches-list-fixtures";
import {
  PREVIEW_STORY_ROWS,
  PreviewAdapterStory,
} from "./fixtures/branches-preview-adapter-fixtures";
import {
  addFixtureTag,
  bulkTagFixtureTag,
  bulkTaggedIds,
  bulkTagRoutes,
  bulkTagWrites,
  deselectListRow,
  expectListRowTagMembership,
  failNextBulkTagWrite,
  removeFixtureTag,
  resetBulkTagFixture,
  retryFixtureTag,
  selectListRows,
  withBulkTagState,
} from "./fixtures/bulk-tag-fixtures";
import { LivePage } from "./live-page";
import {
  expectActiveNavItem,
  LIVE_ORG_SLUG,
  narrowStoryViewport,
  withLiveRoute,
} from "./live-route";
import { headerTemplateTracks } from "./narrow-pinned-name";

const BRANCHES_PATH = `/${LIVE_ORG_SLUG}/branches`;
const LOADING_VALUE_RE = /^Loading/;
const MERGED_STATUS_RE = /Merged/;
const STATUS_FILTER_RE = /^Status/;
const PARTIAL_METRIC_VALUE_RE = /\*$/;

function withRoutes(overrides: FixtureRoute[]): FixtureRoute[] {
  return [...overrides, ...branchesListApiRoutes];
}

function failing(path: string): FixtureRoute {
  return { method: "GET", path, respond: () => null, status: 500 };
}

function pending(path: string): FixtureRoute {
  return { method: "GET", path, respond: () => new Promise(() => undefined) };
}

function branchArtifactId(branchId: string): string {
  return `artifact-${branchId}`;
}

const SELECTED_BRANCH_IDS = branchesListRowsFixture
  .slice(0, 2)
  .map((row) => row.id);

const ADD_TAG_PARAMETERS = {
  appCore: {
    apiRoutes: withRoutes([
      ...bulkTagRoutes,
      {
        method: "GET",
        path: "/branches",
        respond: () =>
          branchListResponse(
            branchesListRowsFixture.map((row) => {
              const artifactId = branchArtifactId(row.id);
              return withBulkTagState({ ...row, artifactId }, artifactId);
            })
          ),
      },
    ]),
  },
};

const meta = {
  title: "Surfaces/Artifacts/Branches/Branches List",
  tags: ["stable"],
  decorators: [withLiveRoute],
  render: () => (
    <LivePage activePath="/branches">
      <BranchesPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: { path: BRANCHES_PATH },
    appCore: { apiRoutes: branchesListApiRoutes },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * ISS-12117 §2 (from ISS-11364): the Branches list carries branch-specific
 * columns, not the generic artifact set. The rendered headers must be exactly
 * the production column set (`APPROVED_BRANCH_COLUMN_SPECS`, after the lead
 * Name column) under its production labels, so a new or unlabelled column
 * shows up here; and none of them may be a generic artifact column a branch has
 * no value for (`artifactColumnDefinitions`): a branch is not versioned, not
 * produced by one model, and "Last active" replaces the generic "Updated".
 */
const GENERIC_ONLY_COLUMN_IDS: readonly string[] = [
  "updated",
  "currentVersion",
  "model",
  "creationCost",
];

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
    const [firstRow] = branchesListRowsFixture;
    if (!firstRow) {
      throw new Error("The narrow Branches story needs one fixture row");
    }
    await expect(
      (await canvas.findAllByText(firstRow.branchName, {}, { timeout: 10_000 }))
        .length
    ).toBeGreaterThan(0);
    const leadHeader = getByRoleInOwnParent(
      canvasElement,
      "columnheader",
      branchColumnLabel(BRANCH_NAME_COLUMN_ID)
    );
    const headers = within(
      leadHeader.parentElement ?? canvasElement
    ).getAllByRole("columnheader");
    await expect(
      headers.map((header) => header.textContent?.trim() ?? "")
    ).toEqual([
      PRODUCT_GRID_FAVORITE_COLUMN_LABEL,
      branchColumnLabel(BRANCH_NAME_COLUMN_ID),
      ...APPROVED_BRANCH_COLUMN_SPECS.map((spec) => spec.label),
    ]);
    const genericIds = artifactColumnDefinitions.map((column) => column.id);
    for (const id of GENERIC_ONLY_COLUMN_IDS) {
      await expect(genericIds).toContain(id);
    }
    const renderedIds = [
      ...APPROVED_BRANCH_COLUMN_SPECS.map((spec) => spec.id),
      ...headers.map((header) => header.dataset.columnId ?? ""),
    ];
    // ISS-14491: the row actions column is gone; the row menu is a right-click.
    await expect(renderedIds).not.toContain(ROW_ACTIONS_COLUMN_ID);
    for (const id of GENERIC_ONLY_COLUMN_IDS) {
      await expect(renderedIds).not.toContain(id);
    }
    const branchNavLink = getByRoleInOwnParent(
      canvasElement,
      "link",
      "Branches"
    );
    await expectActiveNavItem(
      branchNavLink.parentElement ?? canvasElement,
      "Branches"
    );
    await expectBoundedBranchesFooter(canvasElement);
  },
};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        pending("/branches/analytics"),
        pending("/branches"),
      ]),
    },
  },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText(BRANCHES_LIST_LOADING_LABEL)
    ).toBeVisible();
  },
};

export const Empty: Story = {
  parameters: {
    appCore: { apiRoutes: branchesListRoutes([], branchesEmptyAnalytics) },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("No matching branches")).toBeVisible();
    await userEvent.click(canvas.getByRole("radio", { name: "All time" }));
    await expect(await canvas.findByText("No branches yet")).toBeVisible();
    await expect(canvas.queryByText("No matching branches")).toBeNull();
  },
};

export const NoMatches: Story = {
  tags: ["!test"],
  parameters: {
    liveRoute: { path: `${BRANCHES_PATH}?status=${BranchStatus.Closed}` },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("No matching branches")).toBeVisible();
    await expect(canvas.queryByText("No branches yet")).toBeNull();
    await expect(
      canvas.getByRole("button", { name: LIST_TOOLBAR_FILTER_LABEL })
    ).toHaveTextContent(`${LIST_TOOLBAR_FILTER_LABEL}1`);
    await expect(
      canvas.getByRole("button", { name: "Clear filters" })
    ).toBeVisible();

    const headline = canvas
      .getByText(BRANCHES_HEADLINE_CARD_LABEL, {
        selector: HEADLINE_LABEL_SELECTOR,
      })
      .closest('[data-slot="card"]');
    await waitFor(() => expect(headline).toHaveTextContent("0"));
  },
};

export const Unavailable: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        failing("/branches/analytics"),
        failing("/branches"),
      ]),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = await canvas.findByText("Couldn't load branches");
    await expect(title).toBeVisible();
    const listAlert = title.closest<HTMLElement>('[role="alert"]');
    if (!listAlert) {
      throw new Error("The Branches read error renders outside an alert");
    }
    await expect(
      within(listAlert).getByRole("button", { name: "Retry" })
    ).toBeEnabled();
  },
};

// Preview: continuous-scroll-lists is off in production
/** ISS-13709: the next bounded page appends without the numbered footer. */
export const ContinuousScroll: Story = {
  tags: ["!stable", "preview"],
  parameters: {
    appCore: {
      apiRoutes: withRoutes(branchContinuationRoutes),
      enabledFlags: [CONTINUOUS_SCROLL_LISTS_FLAG_KEY],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const first = branchesListRowsFixture[0]?.branchName ?? "";
    const last = branchesListRowsFixture[3]?.branchName ?? "";
    await canvas.findAllByText(first);
    canvas.getByRole("link", { name: first });
    scrollStoryResultsToEnd(canvas.getByTestId("branches-scroll-container"));
    await canvas.findAllByText(last);
    await expect(canvas.getByRole("link", { name: last })).toBeVisible();
    await expect(canvas.getByRole("link", { name: first })).toBeVisible();
    await expect(
      canvas.queryByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toBeNull();
  },
};

export const HoverAndKeyboardFocus: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const branch = await canvas.findByRole("link", {
      name: branchesListRowsFixture[0]?.branchName,
    });
    await userEvent.hover(branch);
    const row = branch.closest('[role="row"]');
    if (!row) {
      throw new Error("The branch link must render inside its data row");
    }
    branch.focus();
    await userEvent.tab({ shift: true });
    await userEvent.tab();
    await expect(branch).toHaveFocus();
  },
};

export const Dark: Story = {
  globals: { theme: "dark" },
  play: async ({ canvasElement }) => {
    await expect(document.documentElement).toHaveClass("dark");
    await expect(
      within(canvasElement).getByRole("heading", { name: "Branches" })
    ).toBeVisible();
  },
};

export const Narrow: Story = {
  beforeEach: narrowStoryViewport,
  globals: { viewport: { value: "320-568" } },
  parameters: {
    appCore: { apiRoutes: branchesListApiRoutes },
    // The built-in Small mobile size under a width-height id, so the jsdom
    // sweep measures the list at 320px and flushes this story's cleanup.
    viewport: {
      options: { ...MINIMAL_VIEWPORTS, "320-568": MINIMAL_VIEWPORTS.mobile1 },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [firstRow] = branchesListRowsFixture;
    if (!firstRow) {
      throw new Error("The narrow Branches story needs one fixture row");
    }
    const [firstName] = await canvas.findAllByText(
      firstRow.branchName,
      {},
      { timeout: 10_000 }
    );
    const firstGridRow = firstName?.closest<HTMLElement>('[role="row"]');
    if (!firstGridRow) {
      throw new Error("The narrow Branches row must own its branch name");
    }
    await expect(canvas.getAllByRole("columnheader").length).toBeGreaterThan(1);
    await expect(canvas.getByRole("grid")).toHaveClass("min-w-fit");
    // ISS-14200: every checked-visible column stays reachable below 768px;
    // IL-20 (ISS-14493) caps the pinned Name to keep a data strip in view.
    await waitFor(() => {
      expect(headerTemplateTracks(canvasElement)[1]).toMatch(CAPPED_NAME_TRACK);
    });
    await rightClickRow(firstGridRow);
    const copyItem = await screen.findByRole("menuitem", {
      name: "Copy branch name",
    });
    await waitFor(() => expect(copyItem).toBeVisible());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(
        screen.queryByRole("menuitem", { name: "Copy branch name" })
      ).toBeNull();
    });
    await expect(canvas.getByRole("grid")).toBeVisible();
  },
};

const CAPPED_NAME_TRACK = /^\d+px$/;

export const SummaryUnavailable: Story = {
  parameters: {
    appCore: { apiRoutes: withRoutes([failing("/branches/analytics")]) },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      (await canvas.findAllByText(branchesListRowsFixture[0]?.branchName ?? ""))
        .length
    ).toBeGreaterThan(0);
    await expect(
      (await canvas.findAllByText("Unavailable")).length
    ).toBeGreaterThan(0);
  },
};

export const AddTagPartialFailure: Story = {
  beforeEach: () =>
    resetBulkTagFixture(SELECTED_BRANCH_IDS.slice(1).map(branchArtifactId)),

  parameters: { ...ADD_TAG_PARAMETERS, storySweep: { coverageMs: 6000 } },
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_BRANCH_IDS);
    await addFixtureTag();
    await expect(
      await screen.findByText(
        BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.ArtifactsNotFound]
      )
    ).toBeInTheDocument();
    await expect(
      within(canvasElement).getByRole("toolbar", {
        name: selectionSentence(SELECTED_BRANCH_IDS.length, BRANCHES_NOUN),
      })
    ).toBeInTheDocument();
  },
};

export const WithActiveFilters: Story = {
  tags: ["!test"],
  parameters: {
    liveRoute: { path: `${BRANCHES_PATH}?status=${BranchStatus.Merged}` },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const merged = branchesListRowsFixture.find(
      (row) => row.status === BranchStatus.Merged
    );
    const notMerged = branchesListRowsFixture.find(
      (row) => row.status !== BranchStatus.Merged
    );
    await expect(
      (await canvas.findAllByText(merged?.branchName ?? "")).length
    ).toBeGreaterThan(0);
    await expect(
      canvas.queryByText(notMerged?.branchName ?? "")
    ).not.toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: LIST_TOOLBAR_FILTER_LABEL })
    ).toHaveTextContent(`${LIST_TOOLBAR_FILTER_LABEL}1`);
    await expect(
      canvas.getByRole("button", { name: "Clear filters" })
    ).toBeVisible();

    const headline = canvas
      .getByText(BRANCHES_HEADLINE_CARD_LABEL, {
        selector: HEADLINE_LABEL_SELECTOR,
      })
      .closest('[data-slot="card"]');
    const mergedCount = branchesListRowsFixture.filter(
      (row) => row.status === BranchStatus.Merged
    ).length;
    await waitFor(() =>
      expect(headline).toHaveTextContent(String(mergedCount))
    );
    await userEvent.click(
      canvas.getByRole("button", { name: LIST_TOOLBAR_FILTER_LABEL })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: STATUS_FILTER_RE })
    );
    const mergedFilter = await screen.findByRole("menuitem", {
      name: MERGED_STATUS_RE,
    });
    await expect(within(mergedFilter).getByRole("checkbox")).toBeChecked();
  },
};

export const RowsSelected: Story = {
  beforeEach: () => resetBulkTagFixture(),
  parameters: ADD_TAG_PARAMETERS,
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_BRANCH_IDS);
    const rail = within(canvasElement).getByRole("toolbar", {
      name: selectionSentence(SELECTED_BRANCH_IDS.length, BRANCHES_NOUN),
    });
    await expect(
      within(rail).getByRole("button", { name: BULK_TAG_ACTION_LABEL })
    ).toBeInTheDocument();
    await expect(
      within(rail).getByRole("button", { name: BULK_REMOVE_TAG_ACTION_LABEL })
    ).toBeInTheDocument();
    await userEvent.click(
      within(rail).getByRole("button", {
        name: MOVE_TO_PROJECT_BULK_ACTION_LABEL,
      })
    );
    const dialog = { name: MOVE_TO_PROJECT_BULK_ACTION_LABEL };
    await expect(await screen.findByRole("dialog", dialog)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", dialog)).toBeNull()
    );
    const branch = branchesListRowsFixture[0]?.branchName ?? "";
    const row = within(canvasElement)
      .getByRole("link", { name: branch })
      .closest<HTMLElement>("[data-grid-row]");
    if (!row) {
      throw new Error("Expected a selected Branches row");
    }
    await rightClickRow(row);
    await userEvent.click(await screen.findByRole("menuitem", dialog));
    await expect(await screen.findByRole("dialog", dialog)).toBeVisible();
  },
};

export const AddTag: Story = {
  beforeEach: () => resetBulkTagFixture(),

  parameters: { ...ADD_TAG_PARAMETERS, storySweep: { coverageMs: 6000 } },
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_BRANCH_IDS);
    await addFixtureTag();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(1));

    await expect(
      within(canvasElement).getByRole("toolbar", {
        name: selectionSentence(SELECTED_BRANCH_IDS.length, BRANCHES_NOUN),
      })
    ).toBeInTheDocument();
    await expect(bulkTagWrites()).toEqual([
      {
        entityIds: SELECTED_BRANCH_IDS.map(branchArtifactId),
        entityType: TagEntityType.Artifact,
        tagId: bulkTagFixtureTag.id,
      },
    ]);
  },
};

export const ReadOnlyTags: Story = {
  render: () => (
    <PreviewAdapterStory
      rows={[
        {
          ...PREVIEW_STORY_ROWS[0]!,
          tagAvailability: ArtifactTagAvailability.Available,
          tagPermissions: { canApply: true, canRemove: true },
          tags: [bulkTagFixtureTag],
        },
      ]}
      summaryState={PreviewSummaryState.Complete}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const tag = await canvas.findByText(bulkTagFixtureTag.name);
    tag.scrollIntoView({ block: "nearest", inline: "center" });
    await expect(tag).toBeVisible();
    expectOnScreen(tag);
    await expect(
      canvas.queryByRole("button", { name: bulkTagFixtureTag.name })
    ).not.toBeInTheDocument();
  },
};

export const TagPermissionDenied: Story = {
  parameters: {
    appCore: {
      apiRoutes: branchesListRoutes(
        branchesListRowsFixture.map((row) => ({
          ...row,
          artifactId: branchArtifactId(row.id),
          tagAvailability: ArtifactTagAvailability.Available,
          tagPermissions: { canApply: false, canRemove: false },
          tags: [],
        }))
      ),
    },
  },
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_BRANCH_IDS);
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("toolbar", {
        name: selectionSentence(SELECTED_BRANCH_IDS.length, BRANCHES_NOUN),
      })
    ).toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: BULK_TAG_ACTION_LABEL })
    ).not.toBeInTheDocument();
  },
};

export const PreviewAdapter: Story = {
  render: () => (
    <PreviewAdapterStory summaryState={PreviewSummaryState.Complete} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("heading", { name: "Branches" })
    ).toBeVisible();
    await expect(canvas.getByRole("status")).toHaveTextContent("1–25 of 36");
    await userEvent.click(canvas.getByLabelText("Go to next page"));
    await expect(await canvas.findByText("26–36 of 36")).toBeVisible();
  },
};

export const PreviewAdapterPartial: Story = {
  render: () => (
    <PreviewAdapterStory summaryState={PreviewSummaryState.Partial} />
  ),
  play: async ({ canvasElement }) => {
    const values = await within(canvasElement).findAllByText(
      PARTIAL_METRIC_VALUE_RE
    );
    await expect(values.length).toBeGreaterThan(0);
  },
};

export const PreviewAdapterError: Story = {
  render: () => (
    <PreviewAdapterStory summaryState={PreviewSummaryState.Error} />
  ),
  play: async ({ canvasElement }) => {
    await expect(
      (await within(canvasElement).findAllByText("Unavailable")).length
    ).toBeGreaterThan(0);
  },
};

export const PreviewAdapterLoading: Story = {
  render: () => (
    <PreviewAdapterStory summaryState={PreviewSummaryState.Loading} />
  ),
  play: async ({ canvasElement }) => {
    await expect(
      (await within(canvasElement).findAllByText(LOADING_VALUE_RE)).length
    ).toBeGreaterThan(0);
  },
};

/** The preview adapter keeps the grid at the canonical narrow width. */
export const PreviewAdapterNarrow: Story = {
  globals: { viewport: { value: "390-844" } },
  beforeEach: () => {
    const restoreViewport = narrowStoryViewport();
    const restoreContainer =
      import.meta.env.MODE === "test" ? stubContainerWidthPx(390) : undefined;
    return () => {
      restoreContainer?.();
      restoreViewport();
    };
  },
  parameters: {
    viewport: {
      options: {
        ...MINIMAL_VIEWPORTS,
        "390-844": NARROW_STORY_VIEWPORT,
      },
    },
  },
  render: () => (
    <PreviewAdapterStory summaryState={PreviewSummaryState.Complete} />
  ),
  play: async ({ canvasElement }) => {
    // ISS-14491 AC-8 keeps the grid at 390px after retiring the flag.
    await waitFor(() => {
      expect(within(canvasElement).getByRole("grid")).toBeInTheDocument();
    });
    await expect(
      canvasElement.querySelectorAll("[data-grid-card-id]")
    ).toHaveLength(0);
    // ISS-14200: every checked-visible column stays reachable below 768px;
    // IL-20 (ISS-14493) caps the pinned Name to keep a data strip in view.
    await waitFor(() => {
      expect(headerTemplateTracks(canvasElement)[1]).toBe("242px");
    });
    await expectBoundedBranchesFooter(
      canvasElement,
      GRID_TABLE_SCROLL_BAND_TEST_ID
    );
  },
};

export const Overflow: Story = {
  render: () => (
    <PreviewAdapterStory
      rows={PREVIEW_STORY_ROWS.map((row, index) =>
        index === 0
          ? {
              ...row,
              branchName:
                "agent/preview-adapter-0-with-a-very-long-branch-name-for-overflow",
              repo: "closedloop-ai/a-very-long-repository-name-for-overflow",
            }
          : row
      )}
      summaryState={PreviewSummaryState.Complete}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const value = await canvas.findByText(
      "agent/preview-adapter-0-with-a-very-long-branch-name-for-overflow",
      {},
      { timeout: 10_000 }
    );
    value.scrollIntoView({ block: "nearest", inline: "start" });
    await expect(value).toHaveClass("truncate");
    await expect(canvas.getByRole("status")).toHaveTextContent("1–25 of 36");
    expectOnScreen(value);
  },
};

export const DisabledPullRequestAction: Story = {
  render: () => (
    <PreviewAdapterStory
      rows={[
        {
          ...PREVIEW_STORY_ROWS[0]!,
          hasPullRequest: false,
          prNumber: null,
          prRepo: null,
          prState: null,
          prTitle: null,
          prUrl: null,
        },
      ]}
      summaryState={PreviewSummaryState.Complete}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [name] = await canvas.findAllByText(
      PREVIEW_STORY_ROWS[0]!.branchName,
      {},
      { timeout: 10_000 }
    );
    const row = name?.closest<HTMLElement>("[data-grid-row]");
    if (!row) {
      throw new Error("The branch name must sit in its grid row");
    }
    // ISS-14491: the row menu opens on a right-click, not a row button.
    await rightClickRow(row);
    const openPr = await screen.findByRole("menuitem", { name: "Open PR" });
    await expect(openPr).toHaveAttribute("data-disabled");
    await waitFor(() => {
      expect(openPr).toBeVisible();
      expectOnScreen(openPr);
    });
  },
};

export const RemoveTag: Story = {
  beforeEach: () =>
    resetBulkTagFixture([], SELECTED_BRANCH_IDS.map(branchArtifactId)),

  parameters: { ...ADD_TAG_PARAMETERS, storySweep: { coverageMs: 6000 } },
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_BRANCH_IDS);
    await removeFixtureTag();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(1));
    for (const id of SELECTED_BRANCH_IDS) {
      await expectListRowTagMembership(canvasElement, id, false);
    }
  },
};

export const RemoveTagNotPresent: Story = {
  beforeEach: () =>
    resetBulkTagFixture([], [branchArtifactId(SELECTED_BRANCH_IDS[0] ?? "")]),

  parameters: { ...ADD_TAG_PARAMETERS, storySweep: { coverageMs: 6000 } },
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_BRANCH_IDS);
    await removeFixtureTag();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(1));
    for (const id of SELECTED_BRANCH_IDS) {
      await expectListRowTagMembership(canvasElement, id, false);
    }
  },
};

export const RemoveTagPartialFailure: Story = {
  beforeEach: () => {
    const artifactIds = SELECTED_BRANCH_IDS.map(branchArtifactId);
    resetBulkTagFixture(artifactIds.slice(1), artifactIds);
  },

  parameters: { ...ADD_TAG_PARAMETERS, storySweep: { coverageMs: 17_000 } },
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_BRANCH_IDS);
    await removeFixtureTag();
    await expect(
      await screen.findByText(
        BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.ArtifactsNotFound]
      )
    ).toBeVisible();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(1));
    await expect(bulkTaggedIds()).toEqual([
      branchArtifactId(SELECTED_BRANCH_IDS[1] ?? ""),
    ]);
    await expectListRowTagMembership(
      canvasElement,
      SELECTED_BRANCH_IDS[0] ?? "",
      false
    );
    await expectListRowTagMembership(
      canvasElement,
      SELECTED_BRANCH_IDS[1] ?? "",
      true
    );
    await expect(
      within(canvasElement).getByRole("toolbar", {
        name: selectionSentence(SELECTED_BRANCH_IDS.length, BRANCHES_NOUN),
      })
    ).toBeInTheDocument();
    await deselectListRow(canvasElement, SELECTED_BRANCH_IDS[0] ?? "");
    await expect(
      within(canvasElement).getByRole("toolbar", {
        name: selectionSentence(1, BRANCHES_NOUN),
      })
    ).toBeInTheDocument();
    await retryFixtureTag();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(2));
    await expect(bulkTagWrites()[1]?.entityIds).toEqual([
      branchArtifactId(SELECTED_BRANCH_IDS[1] ?? ""),
    ]);
    await expectListRowTagMembership(
      canvasElement,
      SELECTED_BRANCH_IDS[1] ?? "",
      false
    );
    await expect(
      within(canvasElement).queryByRole("toolbar", {
        name: selectionSentence(1, BRANCHES_NOUN),
      })
    ).toBeNull();
    await expect(
      screen.queryByText(
        BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.ArtifactsNotFound]
      )
    ).toBeNull();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await selectListRows(canvasElement, SELECTED_BRANCH_IDS);
    await addFixtureTag();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(3));
    for (const id of SELECTED_BRANCH_IDS) {
      await expectListRowTagMembership(canvasElement, id, true);
    }
    failNextBulkTagWrite([branchArtifactId(SELECTED_BRANCH_IDS[1] ?? "")]);
    await removeFixtureTag();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(4));
    await expect(bulkTagWrites()[3]?.entityIds).toEqual(
      SELECTED_BRANCH_IDS.map(branchArtifactId)
    );
    await expectListRowTagMembership(
      canvasElement,
      SELECTED_BRANCH_IDS[0] ?? "",
      false
    );
    await expectListRowTagMembership(
      canvasElement,
      SELECTED_BRANCH_IDS[1] ?? "",
      true
    );
    const failure = await screen.findByText(
      BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.ArtifactsNotFound]
    );
    await expect(failure).toBeVisible();
    failure.scrollIntoView({ block: "nearest" });
    expectOnScreen(failure);
  },
};

const HEADLINE_LABEL_SELECTOR = '[data-slot="card-description"]';
