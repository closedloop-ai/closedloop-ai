import { Priority } from "@repo/api/src/types/common";
import { ProjectStatus } from "@repo/api/src/types/project";
import type { Meta, StoryObj } from "@storybook/react";
import type { ProjectSummaryRow } from "../lib/project-summary-row";
import { ProjectList } from "./project-list";

const FIXED_NOW_MS = Date.parse("2026-09-25T12:00:00.000Z");
const DAY_MS = 86_400_000;

const ADA = { id: "u-ada", initials: "AL", name: "Ada Lovelace" };
const GRACE = { id: "u-grace", initials: "GH", name: "Grace Hopper" };

function row(
  overrides: Partial<ProjectSummaryRow> & Pick<ProjectSummaryRow, "id" | "name">
): ProjectSummaryRow {
  return {
    childTaskCount: null,
    code: null,
    completionPercentage: null,
    dueDateLabel: null,
    dueDateMs: null,
    owner: null,
    priority: null,
    status: ProjectStatus.InProgress,
    updatedAtMs: FIXED_NOW_MS - DAY_MS,
    updatedLabel: "1 day ago",
    ...overrides,
  };
}

const ROWS: ProjectSummaryRow[] = [
  row({
    childTaskCount: 12,
    code: "PRO-1",
    completionPercentage: 64,
    dueDateLabel: "Oct 3, 2026",
    dueDateMs: Date.parse("2026-10-03T00:00:00.000Z"),
    id: "1",
    name: "Apollo",
    owner: ADA,
    priority: Priority.Urgent,
  }),
  row({
    childTaskCount: 4,
    code: "PRO-2",
    completionPercentage: 25,
    id: "2",
    name: "Borealis",
    owner: GRACE,
    priority: Priority.Medium,
  }),
  row({ code: "PRO-3", id: "3", name: "Cassini" }),
];

const meta = {
  title: "Composites v1.0/Projects/Project List",
  component: ProjectList,
  tags: ["deprecated", "autodocs"],
  args: {
    nowMs: FIXED_NOW_MS,
    rows: ROWS,
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ProjectList>;

export default meta;

type Story = StoryObj<typeof meta>;

export const ReadOnly: Story = {
  args: {
    getRowHref: (candidate) => `/projects/${candidate.id}`,
  },
};

export const WithHostActions: Story = {
  args: {
    cellEditors: {
      dueDate: (candidate) => (
        <button type="button">{candidate.dueDateLabel ?? "—"}</button>
      ),
      owner: (candidate) => (
        <button type="button">{candidate.owner?.name ?? "No owner"}</button>
      ),
      priority: (candidate) => (
        <button type="button">{candidate.priority ?? "No priority"}</button>
      ),
    },
    emptyStateAction: <button type="button">Create Project</button>,
    getRowHref: (candidate) => `/projects/${candidate.id}`,
    onProjectGroupChange: () => undefined,
    rowActions: () => (
      <button aria-label="Open menu" type="button">
        …
      </button>
    ),
  },
};

export const Empty: Story = {
  args: {
    emptyStateAction: <button type="button">Create Project</button>,
    rows: [],
  },
};
