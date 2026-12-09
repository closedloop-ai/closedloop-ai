import { expect, type Locator } from "@playwright/test";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import { DETAILS_TAB_FIELD_GROUPS_SELECTOR } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { PRIORITY_COLUMN_LABEL } from "@repo/app/shared/lib/priority-constants";

const LOC_PER_DOLLAR_ROW =
  LOC_METRIC_DEFINITION[LocMetricDefinitionId.BranchDetailPublicationLoc]
    .canonicalLabel;

const BRANCH_DETAILS_SECTIONS = [
  {
    title: "Artifact details",
    order: [
      "Name",
      "Slug",
      "Owner",
      "Collaborators",
      "Status",
      "Priority",
      "Due date",
      "Created at",
      "Created by",
      "Updated at",
      "Project",
      "Parent",
      "Tags",
    ],
  },
  {
    title: "Branch details",
    order: [
      "Repository",
      "Changes",
      "Commit count",
      "Pull Request",
      "Checks status",
      "Estimated cost",
      LOC_PER_DOLLAR_ROW,
    ],
  },
] as const;

const DRAWN_ROWS = [
  "Name",
  "Status",
  PRIORITY_COLUMN_LABEL,
  "Repository",
  "Pull Request",
  "Checks status",
  "Changes",
  "Commit count",
  "Estimated cost",
  LOC_PER_DOLLAR_ROW,
];

const ABSENT_ROWS = [
  "Slug",
  "Owner",
  "Due date",
  "Created at",
  "Created by",
  "Updated at",
  "Parent",
  "Sessions",
  "Linked sessions",
  "Last active",
  "Checks",
];

export const BranchDetailsProjectRow = {
  Drawn: "drawn",
  AbsentFromProducer: "absent-from-producer",
} as const;
export type BranchDetailsProjectRow =
  (typeof BranchDetailsProjectRow)[keyof typeof BranchDetailsProjectRow];

export async function expectBranchDetailsOrder(
  details: Locator,
  projectRow: BranchDetailsProjectRow
): Promise<void> {
  const sections = details.locator(DETAILS_TAB_FIELD_GROUPS_SELECTOR);
  await expect(sections.locator("h2")).toHaveText(
    BRANCH_DETAILS_SECTIONS.map((section) => section.title)
  );
  const drawn: string[] = [];
  for (const [index, section] of BRANCH_DETAILS_SECTIONS.entries()) {
    const labels = await sections
      .nth(index)
      .locator('[role="group"] > :first-child')
      .allTextContents();
    const order: readonly string[] = section.order;
    const positions = labels.map((label) => order.indexOf(label));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(new Set(positions).size).toBe(positions.length);
    drawn.push(...labels);
  }
  expect(drawn[0]).toBe("Name");
  const projectDrawn = projectRow === BranchDetailsProjectRow.Drawn;
  expect(drawn).toEqual(
    expect.arrayContaining(
      projectDrawn ? [...DRAWN_ROWS, "Project"] : DRAWN_ROWS
    )
  );
  const absentRows = projectDrawn ? ABSENT_ROWS : [...ABSENT_ROWS, "Project"];
  for (const absent of absentRows) {
    expect(drawn).not.toContain(absent);
  }
}
