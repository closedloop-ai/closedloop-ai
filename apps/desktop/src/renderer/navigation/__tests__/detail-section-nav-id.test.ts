import {
  NAV_ORIGIN_PROJECT_PARAM,
  NAV_ORIGIN_TEAM_PARAM,
} from "@repo/app/shared/lib/nav-project-origin";
import { describe, expect, it } from "vitest";
import { documentNavId, sidebarNav } from "../detail-section-nav-id";
import { matchRoute, NavId } from "../route-table";

const NO_ORIGIN = new URLSearchParams();
const FROM_PROJECT = new URLSearchParams({
  [NAV_ORIGIN_TEAM_PARAM]: "team-1",
  [NAV_ORIGIN_PROJECT_PARAM]: "project-1",
});

describe("documentNavId (ISS-13436)", () => {
  it("puts an issue's page under Issues, and any other document under Documents, with no flag assignment", () => {
    expect(documentNavId("ISS-81")).toBe(NavId.Issues);
    expect(documentNavId("PRD-799")).toBe(NavId.Documents);
    expect(documentNavId(null)).toBe(NavId.Documents);
  });
});

describe("sidebarNav (ISS-14520)", () => {
  it("selects no nav row on an artifact opened from a project", () => {
    expect(
      sidebarNav(matchRoute("/documents/ISS-81"), FROM_PROJECT, NavId.Issues)
    ).toBeNull();
    expect(
      sidebarNav(matchRoute("/sessions/s-1"), FROM_PROJECT, NavId.Sessions)
    ).toBeNull();
  });

  it("selects no nav row on a project page, where the project row is selected", () => {
    expect(
      sidebarNav(
        matchRoute("/teams/team-1/projects/project-1"),
        NO_ORIGIN,
        NavId.Issues
      )
    ).toBeNull();
  });

  it("keeps the sticky nav row on every other route", () => {
    expect(
      sidebarNav(matchRoute("/sessions/s-1"), NO_ORIGIN, NavId.Sessions)
    ).toBe(NavId.Sessions);
  });
});
