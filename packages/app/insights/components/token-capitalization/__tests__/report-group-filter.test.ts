import { describe, expect, it } from "vitest";
import { groupReportTurns } from "../report-grouping";
import {
  filterActivities,
  type ReportData,
  type ReportFilters,
  ReportGrouping,
  type ReportProject,
  UNASSIGNED_GROUP_ID,
} from "../report-model";
import { reportFixture } from "./fixtures/report-fixtures";

const allFilters: ReportFilters = {
  range: "30",
  team: "all",
  projectId: "all",
  phase: "all",
  treatment: "all",
};

const teamedProject: ReportProject = {
  id: "project-teamed",
  name: "Teamed project",
  team: "Platform",
  costCenter: "CC-1",
  assetCode: "AC-1",
  authorizedAt: null,
  requirementsAt: null,
  uncertaintyResolvedAt: null,
  readyAt: null,
  authorizationArtifactId: "artifact-1",
  artifactIds: [],
};

const mixedTeams: ReportData = {
  ...reportFixture,
  projects: [...reportFixture.projects, teamedProject],
  activities: reportFixture.activities.map((activity, index) =>
    index % 2 === 0 ? { ...activity, projectId: teamedProject.id } : activity
  ),
};

describe("team drill-down", () => {
  it("keeps the rows with no team when the Unassigned team is selected", () => {
    const included = filterActivities(reportFixture, allFilters);
    expect(included.length).toBeGreaterThan(0);
    expect(
      reportFixture.projects.some((project) =>
        included.some((activity) => activity.projectId === project.id)
      )
    ).toBe(false);

    const unassigned = filterActivities(reportFixture, {
      ...allFilters,
      team: UNASSIGNED_GROUP_ID,
    });

    expect(unassigned).toEqual(included);
  });

  it("selects exactly each team group's own rows", () => {
    const included = filterActivities(mixedTeams, allFilters);
    const groups = groupReportTurns(mixedTeams, included, ReportGrouping.Team);

    expect(groups.map((group) => group.id).sort()).toEqual(
      [teamedProject.team, UNASSIGNED_GROUP_ID].sort()
    );
    for (const group of groups) {
      expect(
        filterActivities(mixedTeams, { ...allFilters, team: group.id })
      ).toEqual(group.activities);
    }
  });
});
