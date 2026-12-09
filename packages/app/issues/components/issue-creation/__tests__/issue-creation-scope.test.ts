import { describe, expect, it } from "vitest";
import {
  issueScopeProjectChoices,
  launchIssueScope,
  selectIssueProject,
  selectIssueTeam,
} from "../issue-creation-scope";

const PROJECTS = [
  { id: "docs", teams: [{ id: "product" }] },
  { id: "foundations", teams: [{ id: "product" }] },
  { id: "infra", teams: [{ id: "platform" }] },
];

describe("Issue scope: Team → Project (ISS-6146)", () => {
  it("restricts the Project choices to the Team, and offers all without one", () => {
    expect(
      issueScopeProjectChoices(PROJECTS, "product").map((p) => p.id)
    ).toEqual(["docs", "foundations"]);
    expect(issueScopeProjectChoices(PROJECTS, null)).toHaveLength(3);
  });

  it("selecting a Project selects its parent Team, replacing an absent or incompatible one", () => {
    expect(
      selectIssueProject({ projectId: null, teamId: null }, "infra", PROJECTS)
    ).toEqual({ projectId: "infra", teamId: "platform" });
    expect(
      selectIssueProject(
        { projectId: null, teamId: "product" },
        "infra",
        PROJECTS
      )
    ).toEqual({ projectId: "infra", teamId: "platform" });
  });

  it("selecting a Team clears an incompatible Project and keeps a compatible one", () => {
    expect(
      selectIssueTeam(
        { projectId: "infra", teamId: "platform" },
        "product",
        PROJECTS
      )
    ).toEqual({ projectId: null, teamId: "product" });
    expect(
      selectIssueTeam({ projectId: "docs", teamId: null }, "product", PROJECTS)
    ).toEqual({ projectId: "docs", teamId: "product" });
  });

  it("clearing Team clears Project; clearing Project keeps Team", () => {
    expect(
      selectIssueTeam({ projectId: "docs", teamId: "product" }, null, PROJECTS)
    ).toEqual({ projectId: null, teamId: null });
    expect(
      selectIssueProject(
        { projectId: "docs", teamId: "product" },
        null,
        PROJECTS
      )
    ).toEqual({ projectId: null, teamId: "product" });
  });

  it("ignores a Project id it does not know", () => {
    const scope = { projectId: "docs", teamId: "product" };
    expect(selectIssueProject(scope, "gone", PROJECTS)).toBe(scope);
  });
});

describe("Issue launch scope (ISS-14372)", () => {
  const listed = [
    { id: "project-top", teams: [{ id: "team-a" }] },
    { id: "project-second", teams: [{ id: "team-b" }] },
  ];

  it("AC-21 starts on the remembered project and its team when the viewer can still see it", () => {
    expect(
      launchIssueScope({
        draft: undefined,
        lastUsedProjectId: "project-second",
        projects: listed,
      })
    ).toEqual({ projectId: "project-second", teamId: "team-b" });
  });

  it("AC-21 starts on the first listed project when nothing is remembered", () => {
    expect(
      launchIssueScope({
        draft: { teamId: null },
        lastUsedProjectId: null,
        projects: listed,
      })
    ).toEqual({ projectId: "project-top", teamId: "team-a" });
  });

  it("AC-23 falls back to the first listed project for a remembered one that is not listed", () => {
    expect(
      launchIssueScope({
        draft: undefined,
        lastUsedProjectId: "project-gone",
        projects: listed,
      })
    ).toEqual({ projectId: "project-top", teamId: "team-a" });
  });

  it("AC-23 selects nothing while no project is listed, remembered or not", () => {
    expect(
      launchIssueScope({
        draft: undefined,
        lastUsedProjectId: "project-second",
        projects: [],
      })
    ).toEqual({ projectId: null, teamId: null });
  });

  it("AC-22 keeps a launch's own project over the remembered one", () => {
    expect(
      launchIssueScope({
        draft: { projectId: "project-top", teamId: "team-a" },
        lastUsedProjectId: "project-second",
        projects: listed,
      })
    ).toEqual({ projectId: "project-top", teamId: "team-a" });
  });
});
