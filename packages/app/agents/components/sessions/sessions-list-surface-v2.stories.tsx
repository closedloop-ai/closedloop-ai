import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TOTAL_ESTIMATED_COST_ALIAS_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import {
  getByRoleInOwnParent,
  queryByRoleInOwnParent,
} from "@repo/app/shared/storybook/scoped-role-query";
import { userKeys } from "@repo/app/users/hooks/use-users";
import { GRID_TABLE_METRIC_BAND_TEST_ID } from "@repo/design-system/components/ui/grid-table-list-surface";
import { MonoIdCell } from "@repo/design-system/components/ui/mono-id-cell";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { isGridChromeRowId } from "@repo/design-system/lib/grid-table-v2-chrome-rows";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fireEvent, userEvent, within } from "storybook/test";
import {
  SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS,
  SESSIONS_SEAM_REQUIRED_COLUMN_IDS,
} from "../../lib/sessions-column-visibility";
import { SESSIONS_DATA_COLUMN_ORDER } from "../../lib/sessions-table-columns";
import {
  createFullyPopulatedSessionsUsageFixture,
  createSessionTableRowFixture,
  DAY_MS,
  HOUR_MS,
  MINUTE_MS,
} from "./session-list-fixtures";
import { SessionsListSurfaceV2 } from "./sessions-list-surface-v2";
import { SessionsListSurfaceV2Preview } from "./sessions-list-surface-v2-demo";
import { SESSIONS_METRIC_CARD_LABEL } from "./sessions-summary-card-labels";
import {
  SESSIONS_SUMMARY_CARD_IDS,
  SessionsSummaryCardId,
} from "./sessions-summary-card-visibility";

const VIEWER_USER_ID = "u-marisol";
const OWNED_SESSION_NAME = "agent/seed-generator";
const UNOWNED_SESSION_NAME = "agent/refactor-auth-guard";

const SIGNED_IN_VIEWER = {
  appCore: {
    apiRoutes: [
      {
        method: "PATCH" as const,
        path: "/agent-sessions/*",
        respond: (context: { body: unknown }) => ({
          ok: true,
          received: context.body,
        }),
      },
    ],
    queryData: [[userKeys.currentUser(), { id: VIEWER_USER_ID }]],
  },
};

const meta = {
  title: "Surfaces v1.0/Sessions/Listing",
  tags: ["deprecated"],
  component: SessionsListSurfaceV2,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof SessionsListSurfaceV2>;

export default meta;

type Story = StoryObj<typeof meta>;

const STORY_NOW_MS = Date.now();

const ROWS = [
  createStoryRow({
    id: "ses-1",
    name: "agent/refactor-auth-guard",
    status: SESSION_STATUS.ACTIVE,
    user: { id: "u-ottilie", name: "Ottilie Eastwick" },
    harness: "claude",
    model: "claude-opus-4-8",
    repo: "closedloop-ai/closedloop-ai",
    costLabel: "$4.12",
    costValue: 4.12,
    durationLabel: "18m",
    durationMs: 18 * MINUTE_MS,
    lastActivityLabel: "2h ago",
    lastActivityAtMs: STORY_NOW_MS - 2 * HOUR_MS,
    autonomy: 92,
    branch: "marisol/auth-guard-rewrite",
  }),
  createStoryRow({
    id: "ses-2",
    name: "fix/token-rounding",
    status: SESSION_STATUS.ERROR,
    user: { id: "u-pascoe", name: "Pascoe Birchall" },
    harness: "claude",
    model: "claude-sonnet-5",
    repo: "closedloop-ai/closedloop-ai",
    costLabel: "$0.24",
    costValue: 0.24,
    durationLabel: "41m",
    durationMs: 41 * MINUTE_MS,
    lastActivityLabel: "Yesterday",
    lastActivityAtMs: STORY_NOW_MS - DAY_MS,
    autonomy: 41,
    branch: "pascoe/cost-rounding-hotfix",
  }),
  createStoryRow({
    id: "ses-3",
    name: "agent/seed-generator",
    status: SESSION_STATUS.INACTIVE,
    user: { id: "u-marisol", name: "Marisol Ashgrove" },
    harness: "codex",
    model: "gpt-5-codex",
    repo: "closedloop-ai/closedloop-electron",
    costLabel: "$1.08",
    costValue: 1.08,
    durationLabel: "3m",
    durationMs: 3 * MINUTE_MS,
    lastActivityLabel: "2 days ago",
    lastActivityAtMs: STORY_NOW_MS - 2 * DAY_MS,
    autonomy: 22,
    branch: "marisol/seed-generator-cli",
  }),
  createStoryRow({
    id: "ses-4",
    name: "feat/grid-table-toolbar",
    status: SESSION_STATUS.ACTIVE,
    user: { id: "u-ottilie", name: "Ottilie Eastwick" },
    harness: "claude",
    model: "claude-opus-5",
    repo: "closedloop-ai/closedloop-ai",
    costLabel: "$9.87",
    costValue: 9.87,
    durationLabel: "1h 12m",
    durationMs: 72 * MINUTE_MS,
    lastActivityLabel: "3 days ago",
    lastActivityAtMs: STORY_NOW_MS - 3 * DAY_MS,
    autonomy: 88,
    branch: "ottilie/toolbar-v2",
  }),
  createStoryRow({
    id: "ses-5",
    name: "chore/upgrade-prisma",
    status: SESSION_STATUS.INACTIVE,
    user: { id: "u-pascoe", name: "Pascoe Birchall" },
    harness: "codex",
    model: "claude-haiku-4-5",
    repo: "closedloop-ai/closedloop-electron",
    costLabel: "$0.61",
    costValue: 0.61,
    durationLabel: "7m",
    durationMs: 7 * MINUTE_MS,
    lastActivityLabel: "5 days ago",
    lastActivityAtMs: STORY_NOW_MS - 5 * DAY_MS,
    autonomy: null,
    branch: "pascoe/prisma-6-upgrade",
  }),
  createStoryRow({
    id: "ses-6",
    name: "agent/backfill-telemetry",
    status: SESSION_STATUS.INACTIVE,
    user: { id: "u-marisol", name: "Marisol Ashgrove" },
    harness: "claude",
    model: "gpt-5.5",
    repo: "closedloop-ai/closedloop-ai",
    costLabel: "$2.45",
    costValue: 2.45,
    durationLabel: "22m",
    durationMs: 22 * MINUTE_MS,
    lastActivityLabel: "1 week ago",
    lastActivityAtMs: STORY_NOW_MS - 7 * DAY_MS,
    autonomy: 63,
    branch: null,
  }),
];

const DEFAULT_STORY_TOTAL_ROWS = 1047;

const USAGE = createFullyPopulatedSessionsUsageFixture();

const DEFAULT_USAGE = {
  ...createFullyPopulatedSessionsUsageFixture(),
  totalSessions: DEFAULT_STORY_TOTAL_ROWS,
};

const SESSION_ACTIVE_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);

const ACTIVE_GROUP_HEADER = new RegExp(SESSION_ACTIVE_LABEL);

const ANY_DIGIT = /\d/;

const NEXT_PAGE_LABEL = "Go to next page";

const GROUPED_BY_STATUS: TableGroupingState = {
  primary: {
    fieldId: "status",
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
  secondary: {
    fieldId: null,
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
};

export const OwnerRenamesFromTheListing: Story = {
  args: { rows: ROWS, usage: DEFAULT_USAGE },
  parameters: SIGNED_IN_VIEWER,
  render: (args) => (
    <SessionsListSurfaceV2Preview
      rows={args.rows}
      surfaceProps={args}
      totalRows={DEFAULT_STORY_TOTAL_ROWS}
      usage={args.usage}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const ownedControl = {
      name: `Edit session name for ${OWNED_SESSION_NAME}`,
    };

    await expect(canvas.getByRole("button", ownedControl)).toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", {
        name: `Edit session name for ${UNOWNED_SESSION_NAME}`,
      })
    ).toBeNull();

    await userEvent.click(canvas.getByRole("button", ownedControl));
    const field = canvas.getByRole("textbox", ownedControl);
    await userEvent.clear(field);
    await userEvent.type(field, "agent/renamed-in-the-listing{Enter}");
    await expect(
      canvas.getByText("agent/renamed-in-the-listing")
    ).toBeInTheDocument();
  },
};

export const Default: Story = {
  args: { rows: ROWS, usage: DEFAULT_USAGE },
  parameters: SIGNED_IN_VIEWER,
  render: (args) => (
    <SessionsListSurfaceV2Preview
      rows={args.rows}
      seedCustomFields
      surfaceProps={args}
      totalRows={DEFAULT_STORY_TOTAL_ROWS}
      usage={args.usage}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      getByRoleInOwnParent(canvasElement, "button", "Sort")
    ).toBeVisible();
    await expect(
      getByRoleInOwnParent(canvasElement, "button", "Group")
    ).toBeVisible();
    await expect(
      getByRoleInOwnParent(canvasElement, "button", "Options")
    ).toBeVisible();
    await expect(canvas.getByText("Sessions")).toBeVisible();
    await expect(canvas.getByText("1,047")).toBeVisible();
    await expect(
      canvasElement.querySelector('[data-column-id="status"]')
    ).not.toBeNull();
    await expect(
      canvasElement.querySelector('[data-column-id="custom-field:stage"]')
    ).not.toBeNull();
    await expect(canvas.getByText("Cycle time")).toBeVisible();

    await expect(
      within(canvas.getByRole("grid")).getByRole("button", {
        name: "Add field",
      })
    ).toBeVisible();
    await expect(
      canvas.getByRole("combobox", { name: "Rows per page" })
    ).toHaveTextContent("25 / page");
    await expect(
      canvas.getByText("Showing 1-25 of 1,047 sessions")
    ).toBeVisible();
    await expect(dataGridRows(canvasElement)).toHaveLength(25);
    const nextPage = canvas.getByLabelText("Go to next page");
    await expect(nextPage).toBeVisible();
    await expect(nextPage).not.toHaveAttribute("aria-disabled", "true");

    await expect(
      canvasElement.querySelector(
        '[role="gridcell"][data-column-id="autonomy"]'
      )
    ).toHaveTextContent("High");
    await expect(
      canvasElement.querySelector(
        '[role="gridcell"][data-column-id="branches"]'
      )
    ).toHaveTextContent("marisol/auth-guard-rewrite");

    const anthropicModel = canvas.getByText("claude-opus-4-8");
    await expect(
      anthropicModel
        .closest('[data-column-id="model"]')
        ?.querySelector("span[aria-hidden]")
    ).toHaveClass("text-primary");

    const openAiModel = canvas.getByText("gpt-5-codex");
    await expect(
      openAiModel
        .closest('[data-column-id="model"]')
        ?.querySelector("span[aria-hidden]")
    ).toHaveClass("text-success");

    await expect(
      getByRoleInOwnParent(
        canvasElement,
        "button",
        `Edit session name for ${OWNED_SESSION_NAME}`
      )
    ).toBeInTheDocument();
    await expect(
      queryByRoleInOwnParent(
        canvasElement,
        "button",
        `Edit session name for ${UNOWNED_SESSION_NAME}`
      )
    ).toBeNull();
  },
};

export const GroupedByStatus: Story = {
  args: {
    rows: ROWS,
    usage: USAGE,
    pageSize: 4,
    initialGrouping: GROUPED_BY_STATUS,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByRole("button", { name: "Groups: 1" })
    ).toBeVisible();
    await expect(canvas.getAllByRole("rowgroup").length).toBeGreaterThan(1);
    await expect(canvas.queryByLabelText("Go to next page")).toBeNull();
  },
};

export const WithActiveFilters: Story = {
  args: {
    rows: ROWS,
    usage: USAGE,
    pageSize: 4,
    initialFacets: {
      ...DEFAULT_SESSION_FACET_FILTERS,
      statuses: [SESSION_STATUS.ACTIVE],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByText(`Status: ${SESSION_ACTIVE_LABEL}`)
    ).toBeVisible();
    await expect(canvas.getByLabelText("Go to next page")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  },
};

export const LoadingSummary: Story = {
  args: { rows: ROWS, usage: undefined, isLoading: true, pageSize: 4 },
};

export const CompactWidth: Story = {
  args: { rows: ROWS, usage: USAGE, pageSize: 4 },
  globals: { viewport: { value: "mobile1" } },
};

export const SummaryCardsPartlyHidden: Story = {
  args: {
    rows: ROWS,
    usage: USAGE,
    pageSize: 4,
    hiddenSummaryCards: new Set([SessionsSummaryCardId.Cost]),
    onToggleSummaryCard: () => undefined,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const band = canvas.getByTestId(GRID_TABLE_METRIC_BAND_TEST_ID);

    await expect(
      within(band).getByText(SESSIONS_METRIC_CARD_LABEL)
    ).toBeInTheDocument();
    await expect(
      within(band).queryByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toBeNull();
  },
};

export const SummaryCardsAllHidden: Story = {
  args: {
    rows: ROWS,
    usage: USAGE,
    pageSize: 4,
    hiddenSummaryCards: new Set(SESSIONS_SUMMARY_CARD_IDS),
    onToggleSummaryCard: () => undefined,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.queryByTestId(GRID_TABLE_METRIC_BAND_TEST_ID)
    ).toBeNull();
    await expect(canvas.queryByText(SESSIONS_METRIC_CARD_LABEL)).toBeNull();
    await expect(canvas.getByRole("button", { name: "Options" })).toBeVisible();
  },
};

export const BodyPending: Story = {
  args: { rows: [], usage: undefined, isLoading: true, isPending: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByTestId("sessions-list-skeleton")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Sort" })).toBeVisible();
  },
};

export const BodyError: Story = {
  args: { rows: [], usage: undefined, isError: true, onRetry: () => undefined },
};

export const BodySyncing: Story = {
  args: { rows: [], usage: undefined, isError: true, isSyncing: true },
};

export const BodyEmpty: Story = {
  args: { rows: [], usage: USAGE, hasConnectedAgent: false },
};

export const BodyFilteredEmpty: Story = {
  args: {
    rows: ROWS,
    usage: USAGE,
    initialFacets: {
      ...DEFAULT_SESSION_FACET_FILTERS,
      statuses: ["NoSuchStatus"],
    },
  },
};

export const HostSeams: Story = {
  args: {
    rows: ROWS,
    usage: USAGE,
    pageSize: 4,
    getSessionHref: (row) =>
      row.id === "ses-2" ? null : `/sessions/${row.id}`,
    renderProjects: (row) => (
      <MonoIdCell label="Owning project" value={`proj-${row.id}`} />
    ),
    renderIssues: (row) => (
      <MonoIdCell label="Linked issue" value={`ISS-${row.id}`} />
    ),
    columnOrder: [...SESSIONS_DATA_COLUMN_ORDER],
    onColumnOrderChange: () => undefined,
    controlledView: {
      value: {
        sortBy: null,
        sortDir: "asc",
        grouping: EMPTY_TABLE_GROUPING,
        facets: DEFAULT_SESSION_FACET_FILTERS,
        dateRange: DEFAULT_DATE_RANGE,
        visibleColumnIds: new Set([
          ...SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS,
          ...SESSIONS_SEAM_REQUIRED_COLUMN_IDS,
        ]),
        page: 0,
        scopeUserId: null,
      },
      onChange: () => undefined,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByRole("link", { name: "agent/refactor-auth-guard" })
    ).toBeVisible();
    await expect(
      canvasElement.querySelector('[data-column-id="issues"]')
    ).not.toBeNull();
    await expect(
      canvasElement.querySelector('[data-column-id="projects"]')
    ).not.toBeNull();
    await expect(
      canvasElement.querySelector(
        '[role="columnheader"][data-column-id="repo"]'
      )
    ).toHaveAttribute("draggable", "true");
  },
};

export const ServerDrivenGrouped: Story = {
  args: {
    rows: ROWS,
    usage: USAGE,
    pageSize: 2,
    controlledView: {
      onChange: () => undefined,
      totalRows: 25,
      value: {
        sortBy: null,
        sortDir: "asc",
        grouping: GROUPED_BY_STATUS,
        facets: DEFAULT_SESSION_FACET_FILTERS,
        dateRange: DEFAULT_DATE_RANGE,
        visibleColumnIds: new Set(SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS),
        page: 0,
        scopeUserId: null,
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const header = await canvas.findByRole("button", {
      name: ACTIVE_GROUP_HEADER,
    });
    await expect(header).toBeVisible();
    await expect(header).not.toHaveTextContent(ANY_DIGIT);

    await expect(canvas.getByLabelText(NEXT_PAGE_LABEL)).toBeVisible();
  },
};

export const OwnerScope: Story = {
  args: {
    initialScopeUserId: "u-pascoe",
    pageSize: 4,
    resolveOwnerName: (userId: string) =>
      userId === "u-pascoe" ? "Pascoe Birchall" : undefined,
    rows: ROWS,
    usage: USAGE,
  },
};

export const OwnerScopeMatchesNothing: Story = {
  args: {
    initialScopeUserId: "u-nobody",
    resolveOwnerName: (userId: string) =>
      userId === "u-nobody" ? "Dana Reyes" : undefined,
    rows: ROWS,
    usage: USAGE,
  },
};

function createStoryRow(overrides: Partial<SessionTableRow>): SessionTableRow {
  return createSessionTableRowFixture({
    startedAtMs: STORY_NOW_MS - 2 * HOUR_MS,
    ...overrides,
  });
}

export const SearchTerm: Story = {
  args: {
    initialSearch: "refactor",
    pageSize: 4,
    rows: ROWS,
    usage: USAGE,
  },
};

export const SearchMatchesNothing: Story = {
  args: {
    initialSearch: "zzz-no-such-session",
    rows: ROWS,
    usage: USAGE,
  },
};

function dataGridRows(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("[data-grid-row-id]")].filter(
    (row) => !isGridChromeRowId(row.dataset.gridRowId ?? "")
  );
}
