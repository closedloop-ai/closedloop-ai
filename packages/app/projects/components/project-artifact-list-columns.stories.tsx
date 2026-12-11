import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
} from "@repo/api/src/types/artifact-status";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
  ARTIFACT_STATUS_UNKNOWN_LABEL,
} from "@repo/api/src/types/artifact-status-display";
import { BranchStatus } from "@repo/api/src/types/branch";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import type {
  DetailedArtifact,
  ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import { genericArtifactColumns } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { GRID_TABLE_TOOLBAR_EXPANDED_SLOT } from "@repo/design-system/components/ui/grid-table-toolbar";
import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/table-filters";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { AuthAdapterProvider } from "../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../shared/auth/static-auth-adapter";
import { PRIORITY_LABELS } from "../../shared/lib/priority-constants";
import { ProjectArtifactList } from "./project-artifact-list";
import {
  projectStoryArtifact as baseArtifact,
  clearProjectStoryView,
  PROJECT_STORY_TEAM_ID,
  projectStoryProject as project,
  projectStoryReadRoutes,
  useProjectStoryRoute,
} from "./project-artifact-story-fixtures";

type Category = "all" | "documents" | "issues" | "plans" | "branches";

const ORGANIZATION_ID = "org_test";
const COLUMNS_QUERY =
  "group=none&columns=owner,status,priority,comments,updated,tags";
const OWNER_RESIZE_HANDLE = /^Resize Owner column, \d+ pixels wide/;
const PIXELS_WIDE = /(\d+) pixels wide/;
const COLUMN_OPTIONS_BUTTON = /column options$/;
const SORTED_BY_BUTTON = /^Sorted by/;
const ASCENDING_ITEM = /Ascending/;
const SLUG_OR_BRANCH = /(?:PRD|PLN|ISS)-\d+|(?:feat|fix)\/[a-z-]+/;

function storyArtifact(overrides: Partial<DetailedArtifact>): DetailedArtifact {
  return { ...baseArtifact, ...overrides };
}

const prdUrgent = storyArtifact({
  id: "22222222-2222-4222-8222-000000000001",
  name: "Alpha product brief",
  slug: "PRD-1",
  status: DocumentStatus.Draft,
  priority: Priority.Urgent,
});
const planMedium = storyArtifact({
  id: "22222222-2222-4222-8222-000000000002",
  name: "Bravo delivery plan",
  slug: "PLN-2",
  subtype: ArtifactSubtype.ImplementationPlan,
  status: DocumentStatus.Draft,
  priority: Priority.Medium,
});
const prdLow = storyArtifact({
  id: "22222222-2222-4222-8222-000000000006",
  name: "Foxtrot product brief",
  slug: "PRD-6",
  status: DocumentStatus.InReview,
  priority: Priority.Low,
});
const planHigh = storyArtifact({
  id: "22222222-2222-4222-8222-000000000007",
  name: "Golf delivery plan",
  slug: "PLN-7",
  subtype: ArtifactSubtype.ImplementationPlan,
  status: DocumentStatus.InReview,
  priority: Priority.High,
});
const issueHigh = storyArtifact({
  id: "22222222-2222-4222-8222-000000000003",
  name: "Charlie issue",
  slug: "ISS-3",
  subtype: ArtifactSubtype.Feature,
  status: IssueStatus.InProgress,
  priority: Priority.High,
});
const issueLow = storyArtifact({
  id: "22222222-2222-4222-8222-000000000004",
  name: "Delta issue",
  slug: "ISS-4",
  subtype: ArtifactSubtype.Feature,
  status: IssueStatus.Todo,
  priority: Priority.Low,
});
const issueMedium = storyArtifact({
  id: "22222222-2222-4222-8222-000000000005",
  name: "Echo issue",
  slug: "ISS-5",
  subtype: ArtifactSubtype.Feature,
  status: IssueStatus.Todo,
  priority: Priority.Medium,
});
const branchOf = (
  suffix: string,
  name: string,
  status: string,
  branchStatus?: BranchStatus
): DetailedArtifact =>
  storyArtifact({
    id: `22222222-2222-4222-8222-0000000001${suffix}`,
    name,
    slug: "",
    type: ArtifactType.Branch,
    subtype: null,
    status,
    ...(branchStatus ? { branchStatus } : {}),
  });

const branchOpen = branchOf("01", "feat/open-pr", "OPEN", BranchStatus.Open);
const branchMerged = branchOf(
  "02",
  "feat/merged-pr",
  "MERGED",
  BranchStatus.Merged
);
const branchClosed = branchOf(
  "03",
  "fix/closed-pr",
  "CLOSED",
  BranchStatus.Closed
);
const branchNoState = branchOf("04", "fix/no-pr-state", "");

const branchDraft = storyArtifact({
  ...branchOf("06", "feat/draft-pr", "OPEN"),
  branchStatus: BranchStatus.Draft,
});
const branchMergedSecond = branchOf(
  "05",
  "feat/second-merged-pr",
  "MERGED",
  BranchStatus.Merged
);

function treeOf(artifacts: DetailedArtifact[]): ProjectTreeDetailsResponse {
  return {
    nodes: artifacts.map((root) => ({ root, children: [] })),
    externalParents: [],
    projectVersion: "revision-1",
  };
}

const MIXED_TREE = treeOf([
  prdUrgent,
  prdLow,
  planMedium,
  planHigh,
  issueHigh,
  issueLow,
  issueMedium,
  branchOpen,
  branchMergedSecond,
]);
const PRIORITY_TREE = treeOf([
  prdUrgent,
  issueHigh,
  planMedium,
  issueLow,
  branchOpen,
]);
const BRANCH_STATUS_TREE = treeOf([
  branchOpen,
  branchMerged,
  branchClosed,
  branchNoState,
  branchDraft,
]);

const storyRoutes = projectStoryReadRoutes({
  projectId: () => project.id,
  projectVersion: () => "revision-1",
});

function ColumnsFixture({
  category,
  tree,
}: {
  category: Category;
  tree: ProjectTreeDetailsResponse;
}) {
  useState(() => {
    clearProjectStoryView(project.id, ORGANIZATION_ID);
    return null;
  });
  const [requests, setRequests] = useState({ create: 0, retry: 0 });
  const navigated = useProjectStoryRoute({
    projectId: project.id,
    query: COLUMNS_QUERY,
    tree,
  });
  if (!navigated) {
    return null;
  }
  return (
    <AuthAdapterProvider
      adapter={createStaticAuthAdapter({ orgId: ORGANIZATION_ID })}
    >
      <span
        data-create-requests={requests.create}
        data-retry-requests={requests.retry}
        hidden
      />
      <ProjectArtifactList
        category={category}
        failed={false}
        loading={false}
        onRefresh={async () => tree}
        onRequestCreate={() =>
          setRequests((current) => ({ ...current, create: current.create + 1 }))
        }
        onRetry={() =>
          setRequests((current) => ({ ...current, retry: current.retry + 1 }))
        }
        project={project}
        teamId={PROJECT_STORY_TEAM_ID}
        tree={tree}
      />
    </AuthAdapterProvider>
  );
}

function ColumnsStory({
  category,
  tree,
}: {
  category: Category;
  tree?: ProjectTreeDetailsResponse;
}) {
  return (
    <ColumnsFixture
      category={category}
      key={category}
      tree={tree ?? MIXED_TREE}
    />
  );
}

const meta = {
  title: "Composites/Your Teams/Project Detail/Project Artifact List Columns",
  component: ColumnsStory,
  tags: ["stable", "autodocs"],
  parameters: {
    layout: "fullscreen",
    appCore: { apiRoutes: storyRoutes },
  },
  args: { category: "all" },
  argTypes: {
    category: {
      control: "select",
      options: ["all", "documents", "issues", "plans", "branches"],
    },
    // No controls: the tree is a fixed fixture each play test asserts against.
    tree: { control: false },
  },
} satisfies Meta<typeof ColumnsStory>;
export default meta;
type Story = StoryObj<typeof meta>;

function renderedOrder(canvasElement: HTMLElement): string[] {
  return [...canvasElement.querySelectorAll("[data-grid-row]")].flatMap(
    (row) => {
      const match = SLUG_OR_BRANCH.exec(row.textContent ?? "");
      return match ? [match[0]] : [];
    }
  );
}

function headerOrder(canvasElement: HTMLElement): string[] {
  return [...canvasElement.querySelectorAll('[role="columnheader"]')].flatMap(
    (header) => {
      const id = header.getAttribute("data-column-id");
      return id && id !== "__leading__" ? [id] : [];
    }
  );
}

function ownerWidth(canvasElement: HTMLElement): number {
  const handle = within(canvasElement).getByRole("button", {
    name: OWNER_RESIZE_HANDLE,
  });
  const width = PIXELS_WIDE.exec(handle.getAttribute("aria-label") ?? "");
  return Number(width?.[1]);
}

async function openColumnOptions(canvasElement: HTMLElement, column: string) {
  const header = canvasElement.querySelector<HTMLElement>(
    `[role="columnheader"][data-column-id="${column}"]`
  );
  if (!header) {
    throw new Error(`Expected the ${column} column header`);
  }
  await userEvent.hover(header);
  await userEvent.click(
    within(header).getByRole("button", { name: COLUMN_OPTIONS_BUTTON })
  );
}

async function showCompletedItems(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await canvas.findAllByRole("row");
  const chip = canvas.queryByRole("button", {
    name: `Remove ${TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems} filter`,
  });
  if (chip) {
    await userEvent.click(chip);
  }
}

async function exerciseColumnControls(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await canvas.findAllByRole("row");

  const before = ownerWidth(canvasElement);
  const handle = canvas.getByRole("button", {
    name: OWNER_RESIZE_HANDLE,
  });
  handle.focus();
  await userEvent.keyboard("{ArrowRight}");
  await waitFor(() =>
    expect(ownerWidth(canvasElement)).toBeGreaterThan(before)
  );

  const columns = headerOrder(canvasElement);
  expect(columns.indexOf("owner")).toBeLessThan(columns.indexOf("status"));
  await openColumnOptions(canvasElement, "owner");

  await userEvent.click(
    await screen.findByRole("menuitem", { name: "Move column" })
  );
  await userEvent.click(
    await screen.findByRole("menuitem", { name: "Move right" })
  );
  await waitFor(() => {
    const moved = headerOrder(canvasElement);
    expect(moved.indexOf("owner")).toBeGreaterThan(moved.indexOf("status"));
  });

  await openColumnOptions(canvasElement, "status");
  await userEvent.click(
    await screen.findByRole("menuitem", {
      name: "Sort ascending",
    })
  );
  await waitFor(() =>
    expect(
      canvasElement
        .querySelector('[role="columnheader"][data-column-id="status"]')
        ?.getAttribute("aria-sort")
    ).toBe("ascending")
  );
  const ascending = renderedOrder(canvasElement);
  await openColumnOptions(canvasElement, "status");
  await userEvent.click(
    await screen.findByRole("menuitem", {
      name: "Sort descending",
    })
  );
  await waitFor(() =>
    expect(
      canvasElement
        .querySelector('[role="columnheader"][data-column-id="status"]')
        ?.getAttribute("aria-sort")
    ).toBe("descending")
  );
  expect(renderedOrder(canvasElement)).not.toEqual(ascending);
}

async function exerciseToolbarSortDirection(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await canvas.findAllByRole("row");
  const clearSort = canvas.queryByRole("button", { name: "Clear sort" });
  if (clearSort) {
    await userEvent.click(clearSort);
  }
  await userEvent.click(await canvas.findByRole("button", { name: "Sort" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Name" }));
  await waitFor(() =>
    expect(canvas.getByRole("button", { name: SORTED_BY_BUTTON })).toBeVisible()
  );
  const ascending = renderedOrder(canvasElement);

  const direction = await screen.findByRole("combobox", {
    name: "Sort 1 direction",
  });
  await expect(direction).toHaveTextContent(ASCENDING_ITEM);
  await userEvent.click(direction);
  await userEvent.click(
    await screen.findByRole("option", {
      name: "Descending",
    })
  );
  await waitFor(() =>
    expect(renderedOrder(canvasElement)).toEqual([...ascending].reverse())
  );
}

export const Default: Story = {
  play: async ({ canvasElement }) => {
    await within(canvasElement).findAllByRole("row");
    for (const key of ["PRD-1", "PLN-2", "ISS-3", "feat/open-pr"]) {
      await expect(rowOf(canvasElement, key).getByText(key)).toBeVisible();
    }
  },
};
export const AllArtifactsColumnControls: Story = {
  parameters: { storySweep: { coverageMs: 10_000 } },
  play: async ({ canvasElement }) => exerciseColumnControls(canvasElement),
};
export const PrdsColumnControls: Story = {
  parameters: { storySweep: { coverageMs: 6000 } },
  args: { category: "documents" },
  play: async ({ canvasElement }) => exerciseColumnControls(canvasElement),
};
export const IssuesColumnControls: Story = {
  parameters: { storySweep: { coverageMs: 6000 } },
  args: { category: "issues" },
  play: async ({ canvasElement }) => exerciseColumnControls(canvasElement),
};
export const PlansColumnControls: Story = {
  parameters: { storySweep: { coverageMs: 6000 } },
  args: { category: "plans" },
  play: async ({ canvasElement }) => exerciseColumnControls(canvasElement),
};
export const BranchesColumnControls: Story = {
  parameters: { storySweep: { coverageMs: 6000 } },
  args: { category: "branches" },
  play: async ({ canvasElement }) => {
    await showCompletedItems(canvasElement);
    await exerciseColumnControls(canvasElement);
  },
};

const EXPANDED_TOOLBAR_SELECTOR = `[data-slot="${GRID_TABLE_TOOLBAR_EXPANDED_SLOT}"]`;

function expectSharedToolbar(canvasElement: HTMLElement) {
  expect(canvasElement.querySelector(EXPANDED_TOOLBAR_SELECTOR)).not.toBeNull();
}

export const AllArtifactsToolbarSortDirection: Story = {
  parameters: { storySweep: { coverageMs: 7000 } },
  play: async ({ canvasElement }) => {
    await exerciseToolbarSortDirection(canvasElement);
    expectSharedToolbar(canvasElement);
  },
};
export const IssuesToolbarSortDirection: Story = {
  args: { category: "issues" },
  play: async ({ canvasElement }) => {
    await exerciseToolbarSortDirection(canvasElement);
    expectSharedToolbar(canvasElement);
  },
};

async function expectPaintedLabel(
  row: ReturnType<typeof within>,
  label: string
) {
  const word = row.getByText(label);
  await expect(word).toBeVisible();
  await expect(word).not.toHaveClass("sr-only");
}

function rowOf(canvasElement: HTMLElement, key: string) {
  const row = [...canvasElement.querySelectorAll("[data-grid-row]")].find(
    (candidate) => candidate.textContent?.includes(key)
  );
  if (!(row instanceof HTMLElement)) {
    throw new Error(`Expected the ${key} row`);
  }
  return within(row);
}

export const PriorityLabelOnEveryLevel: Story = {
  args: { tree: PRIORITY_TREE },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findAllByRole("row");
    await expectPaintedLabel(
      rowOf(canvasElement, "PRD-1"),
      PRIORITY_LABELS[Priority.Urgent]
    );
    await expectPaintedLabel(
      rowOf(canvasElement, "ISS-3"),
      PRIORITY_LABELS[Priority.High]
    );
    await expectPaintedLabel(
      rowOf(canvasElement, "PLN-2"),
      PRIORITY_LABELS[Priority.Medium]
    );
    await expectPaintedLabel(
      rowOf(canvasElement, "ISS-4"),
      PRIORITY_LABELS[Priority.Low]
    );
    const branch = rowOf(canvasElement, "feat/open-pr");
    for (const label of Object.values(PRIORITY_LABELS)) {
      expect(branch.queryByText(label)).toBeNull();
    }
  },
};

export const BranchStatusFromPullRequestState: Story = {
  args: { category: "branches", tree: BRANCH_STATUS_TREE },
  play: async ({ canvasElement }) => {
    await showCompletedItems(canvasElement);
    await within(canvasElement).findAllByRole("row");
    for (const [branch, root, detail] of [
      [
        "feat/open-pr",
        ARTIFACT_STATUS_ROOT.InReview,
        ARTIFACT_STATUS_DETAIL.BranchPrOpen,
      ],
      [
        "feat/merged-pr",
        ARTIFACT_STATUS_ROOT.Done,
        ARTIFACT_STATUS_DETAIL.BranchMerged,
      ],
      [
        "fix/closed-pr",
        ARTIFACT_STATUS_ROOT.Canceled,
        ARTIFACT_STATUS_DETAIL.BranchClosedWithoutMerge,
      ],
    ] as const) {
      const row = rowOf(canvasElement, branch);
      await expect(
        row.getByText(ARTIFACT_STATUS_DISPLAY_LABELS[root])
      ).toBeVisible();
      await expect(
        row.getByText(ARTIFACT_STATUS_DETAIL_LABELS[detail])
      ).toBeVisible();
      expect(row.queryByText(ARTIFACT_STATUS_UNKNOWN_LABEL)).toBeNull();
    }
    await expect(
      rowOf(canvasElement, "fix/no-pr-state").getByText(
        ARTIFACT_STATUS_UNKNOWN_LABEL
      )
    ).toBeVisible();
  },
};

const BUILT_IN_OPTION_IDS = ["owner", "status", "comments", "updated", "tags"];

export const OptionsMenuListsBuiltInColumns: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findAllByRole("row");
    await userEvent.click(canvas.getByRole("button", { name: "Options" }));
    const menu = within(await screen.findByRole("menu"));

    for (const column of genericArtifactColumns.filter((candidate) =>
      BUILT_IN_OPTION_IDS.includes(candidate.id)
    )) {
      expect(await menu.findAllByText(column.label)).not.toHaveLength(0);
    }
  },
};
