import { ARTIFACT_STATUS_UNKNOWN_LABEL } from "@repo/api/src/types/artifact-status-display";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { buildGroupOptions } from "@repo/app/shared/components/table-toolbar-controls";
import { describe, expect, it } from "vitest";
import { makeProjectSummaryRow } from "../../__tests__/project-summary-row-fixtures";
import { PROJECT_STATUS_LABELS } from "../project-constants";
import { toProjectSummaryRow } from "../project-summary-adapter";
import {
  PROJECT_SUMMARY_STATUS_GROUP_FIELD,
  PROJECT_SUMMARY_TOOLBAR_FIELDS,
} from "../project-summary-columns";
import type { ProjectSummaryRow } from "../project-summary-row";
import {
  applyProjectGroupValue,
  buildProjectGroups,
  canMoveProjectBetweenGroups,
  projectGroupValue,
  projectStatusGroupsForScope,
  UNKNOWN_STATUS_GROUP_KEY,
} from "../project-summary-view";

const STATUS = PROJECT_SUMMARY_STATUS_GROUP_FIELD.id;

const ROWS: ProjectSummaryRow[] = [
  makeProjectSummaryRow({
    id: "1",
    name: "One",
    status: ProjectStatus.Completed,
  }),
  makeProjectSummaryRow({
    id: "2",
    name: "Two",
    status: ProjectStatus.InProgress,
  }),
  makeProjectSummaryRow({
    id: "3",
    name: "Three",
    status: ProjectStatus.InProgress,
  }),
];

function groups(overrides: Partial<Parameters<typeof buildProjectGroups>[0]>) {
  return buildProjectGroups({
    groupBy: STATUS,
    groupOrder: "custom",
    rows: ROWS,
    secondaryGroupBy: "none",
    secondaryGroupOrder: "custom",
    showEmptyGroups: false,
    showEmptySubgroups: false,
    ...overrides,
  });
}

describe("Projects Status grouping field", () => {
  it("offers Status in the group options beside Priority and Owner", () => {
    expect(
      buildGroupOptions(PROJECT_SUMMARY_TOOLBAR_FIELDS, []).map(
        (option) => option.id
      )
    ).toEqual([STATUS, "priority", "owner"]);
  });
});

describe("buildProjectGroups by status", () => {
  it("bands rows by canonical status with labels, membership and counts", () => {
    expect(
      groups({})?.map((group) => [
        group.key,
        group.label,
        group.items.map((item) => item.id),
      ])
    ).toEqual([
      [
        ProjectStatus.InProgress,
        PROJECT_STATUS_LABELS[ProjectStatus.InProgress],
        ["2", "3"],
      ],
      [
        ProjectStatus.Completed,
        PROJECT_STATUS_LABELS[ProjectStatus.Completed],
        ["1"],
      ],
    ]);
  });

  it("shows every status in canonical order when empty groups are shown", () => {
    expect(
      groups({ showEmptyGroups: true })?.map((group) => group.key)
    ).toEqual(Object.values(ProjectStatus));
  });

  it("puts a row with no readable status in an Unknown band, only when one exists", () => {
    const rows = [...ROWS, makeProjectSummaryRow({ id: "4", name: "Four" })];
    const result = groups({ rows, showEmptyGroups: true });
    expect(result?.at(-1)).toMatchObject({
      key: UNKNOWN_STATUS_GROUP_KEY,
      label: ARTIFACT_STATUS_UNKNOWN_LABEL,
    });
    expect(result?.at(-1)?.items.map((item) => item.id)).toEqual(["4"]);
    expect(
      groups({ showEmptyGroups: true })?.map((group) => group.key)
    ).not.toContain(UNKNOWN_STATUS_GROUP_KEY);
  });

  it("nests status under another dimension", () => {
    const result = groups({ groupBy: "owner", secondaryGroupBy: STATUS });
    expect(result?.[0]?.subgroups?.map((subgroup) => subgroup.key)).toEqual([
      ProjectStatus.InProgress,
      ProjectStatus.Completed,
    ]);
  });
});

describe("applyProjectGroupValue by status", () => {
  const row = ROWS[0] as ProjectSummaryRow;

  it("rewrites the status a card is dropped onto", () => {
    expect(
      applyProjectGroupValue(row, STATUS, ProjectStatus.NotStarted, ROWS)
    ).toMatchObject({ status: ProjectStatus.NotStarted });
  });

  it("leaves the row untouched for the Unknown band", () => {
    expect(
      applyProjectGroupValue(row, STATUS, UNKNOWN_STATUS_GROUP_KEY, ROWS)
    ).toBe(row);
  });

  it("reads the grouped value back", () => {
    expect(projectGroupValue(row, STATUS)).toBe(ProjectStatus.Completed);
  });
});

describe("toProjectSummaryRow status", () => {
  function project(status: string): ProjectWithDetails {
    return {
      completionPercentage: 0,
      id: "project-1",
      name: "Apollo",
      slug: "PRO-1",
      status,
      updatedAt: new Date("2026-09-01T12:00:00.000Z"),
    } as ProjectWithDetails;
  }

  it("carries a known status", () => {
    expect(toProjectSummaryRow(project(ProjectStatus.Archived)).status).toBe(
      ProjectStatus.Archived
    );
  });

  it("omits a status this build does not know", () => {
    expect(toProjectSummaryRow(project("PAUSED"))).not.toHaveProperty("status");
  });
});

describe("canMoveProjectBetweenGroups", () => {
  const unknown = makeProjectSummaryRow({ id: "u", name: "Unknown" });
  const known = makeProjectSummaryRow({
    id: "k",
    name: "Known",
    status: ProjectStatus.InProgress,
  });

  it("refuses to move an unknown-status row while grouped by status", () => {
    expect(canMoveProjectBetweenGroups(unknown, STATUS, "none")).toBe(false);
  });

  it("refuses to move an unknown-status row while subgrouped by status", () => {
    expect(canMoveProjectBetweenGroups(unknown, "priority", STATUS)).toBe(
      false
    );
  });

  it("moves an unknown-status row when status is not a grouping", () => {
    expect(canMoveProjectBetweenGroups(unknown, "priority", "owner")).toBe(
      true
    );
  });

  it("moves a known-status row while grouped by status", () => {
    expect(canMoveProjectBetweenGroups(known, STATUS, "none")).toBe(true);
  });
});

describe("status bands scoped to the page (ISS-13950 ruling 2026-11-11)", () => {
  const keys = (statusGroups: readonly ProjectStatus[]) =>
    groups({ showEmptyGroups: true, statusGroups })?.map((group) => group.key);

  it("offers no Archived band on the active page", () => {
    expect(keys(projectStatusGroupsForScope(false))).toEqual([
      ProjectStatus.NotStarted,
      ProjectStatus.InProgress,
      ProjectStatus.Completed,
    ]);
  });

  it("offers only the Archived band on the archived page", () => {
    expect(
      groups({
        rows: [],
        showEmptyGroups: true,
        statusGroups: projectStatusGroupsForScope(true),
      })?.map((group) => group.key)
    ).toEqual([ProjectStatus.Archived]);
  });

  it("keeps a band for a status a row still carries outside the scope", () => {
    expect(
      groups({
        rows: [
          ...ROWS,
          makeProjectSummaryRow({
            id: "4",
            name: "Four",
            status: ProjectStatus.Archived,
          }),
        ],
        showEmptyGroups: true,
        statusGroups: projectStatusGroupsForScope(false),
      })?.map((group) => group.key)
    ).toContain(ProjectStatus.Archived);
  });
});
