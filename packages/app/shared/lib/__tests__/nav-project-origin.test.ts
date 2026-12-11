import { describe, expect, it } from "vitest";
import {
  NAV_ORIGIN_PROJECT_PARAM,
  NAV_ORIGIN_TEAM_PARAM,
  projectNavOriginFromSearch,
  sidebarSelectionPath,
  withProjectNavOrigin,
} from "../nav-project-origin";

const ORIGIN = { teamId: "team-1", projectId: "project-1" };
const projectsHref = (teamId: string) => `/acme/teams/${teamId}/projects`;

function searchOf(href: string): URLSearchParams {
  return new URLSearchParams(href.split("?")[1] ?? "");
}

describe("project nav origin (ISS-14520)", () => {
  it("round-trips through an href, keeping the href's own query", () => {
    const href = withProjectNavOrigin(
      "/acme/documents/ISS-1?tab=sessions",
      ORIGIN
    );
    expect(href.startsWith("/acme/documents/ISS-1?tab=sessions&")).toBe(true);
    expect(searchOf(href).get("tab")).toBe("sessions");
    expect(projectNavOriginFromSearch(searchOf(href))).toEqual(ORIGIN);
  });

  it("reads no origin unless both ids are present and well-formed", () => {
    expect(projectNavOriginFromSearch(null)).toBeNull();
    expect(
      projectNavOriginFromSearch(
        new URLSearchParams({ [NAV_ORIGIN_PROJECT_PARAM]: "project-1" })
      )
    ).toBeNull();
    expect(
      projectNavOriginFromSearch(
        new URLSearchParams({
          [NAV_ORIGIN_TEAM_PARAM]: "../x",
          [NAV_ORIGIN_PROJECT_PARAM]: "project-1",
        })
      )
    ).toBeNull();
  });

  it("selects the origin project's path, else the path itself", () => {
    const href = withProjectNavOrigin("/acme/documents/ISS-1", ORIGIN);
    expect(
      sidebarSelectionPath("/acme/issues/ISS-1", searchOf(href), projectsHref)
    ).toBe("/acme/teams/team-1/projects/project-1");
    expect(
      sidebarSelectionPath(
        "/acme/issues/ISS-1",
        new URLSearchParams(),
        projectsHref
      )
    ).toBe("/acme/issues/ISS-1");
    expect(
      sidebarSelectionPath("/acme/issues/ISS-1", searchOf(href), () => null)
    ).toBe("/acme/issues/ISS-1");
  });
});
