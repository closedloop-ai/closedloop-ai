import { describe, expect, it } from "vitest";
import {
  appendLocationHash,
  projectTeamIdsOf,
  resolveProjectPermalinkRedirect,
} from "../use-project-permalink-canonicalization";

const PROJECT_ID = "project-1";
const OLD_TEAM_ID = "team-old";
const NEW_TEAM_ID = "team-new";

const liveLocation = {
  orgSlug: null,
  projectId: PROJECT_ID,
  search: "",
  projectHref: (teamId: string, id: string) =>
    `/acme/teams/${teamId}/projects/${id}`,
};

describe("portable project permalink", () => {
  it("uses the host route builder and retains query state after a project's team changes", () => {
    expect(
      resolveProjectPermalinkRedirect({
        orgSlug: null,
        requestedTeamId: "old",
        projectId: "project",
        projectTeamIds: ["new"],
        search: "layout=board&columns=owner",
        projectHref: (teamId, id) => `/teams/${teamId}/projects/${id}`,
      })
    ).toBe("/teams/new/projects/project?layout=board&columns=owner");
  });
  it("keeps unresolved and already canonical memberships in place", () => {
    const location = {
      orgSlug: null,
      requestedTeamId: "team",
      projectId: "project",
      search: "",
      projectHref: (teamId: string, id: string) =>
        `/teams/${teamId}/projects/${id}`,
    };
    expect(
      resolveProjectPermalinkRedirect({ ...location, projectTeamIds: null })
    ).toBeNull();
    expect(
      resolveProjectPermalinkRedirect({ ...location, projectTeamIds: ["team"] })
    ).toBeNull();
  });

  it("canonicalizes a permalink whose team segment the project has left, with no stray query", () => {
    expect(
      resolveProjectPermalinkRedirect({
        ...liveLocation,
        requestedTeamId: OLD_TEAM_ID,
        projectTeamIds: [NEW_TEAM_ID],
      })
    ).toBe("/acme/teams/team-new/projects/project-1");
  });

  it("stays silent when the URL already names one of a multi-team project's teams", () => {
    expect(
      resolveProjectPermalinkRedirect({
        ...liveLocation,
        requestedTeamId: OLD_TEAM_ID,
        projectTeamIds: [NEW_TEAM_ID, OLD_TEAM_ID],
      })
    ).toBeNull();
  });

  it("emits a terminal destination: one hop, never a loop", () => {
    const projectTeamIds = [NEW_TEAM_ID];
    expect(
      resolveProjectPermalinkRedirect({
        ...liveLocation,
        requestedTeamId: OLD_TEAM_ID,
        projectTeamIds,
      })
    ).toBe("/acme/teams/team-new/projects/project-1");
    expect(
      resolveProjectPermalinkRedirect({
        ...liveLocation,
        requestedTeamId: NEW_TEAM_ID,
        projectTeamIds,
      })
    ).toBeNull();
  });

  it("does not invent a redirect for an unknown project", () => {
    expect(
      resolveProjectPermalinkRedirect({
        ...liveLocation,
        projectId: "project-that-does-not-exist",
        requestedTeamId: OLD_TEAM_ID,
        projectTeamIds: null,
      })
    ).toBeNull();
  });

  it("emits nothing it cannot build on-origin: no org slug and no host builder", () => {
    expect(
      resolveProjectPermalinkRedirect({
        orgSlug: null,
        requestedTeamId: OLD_TEAM_ID,
        projectId: PROJECT_ID,
        projectTeamIds: [NEW_TEAM_ID],
        search: "",
      })
    ).toBeNull();
  });

  it("leaves a settled project with no teams alone", () => {
    expect(
      resolveProjectPermalinkRedirect({
        ...liveLocation,
        requestedTeamId: OLD_TEAM_ID,
        projectTeamIds: [],
      })
    ).toBeNull();
  });
});

describe("projectTeamIdsOf", () => {
  it("reads the project's current team ids", () => {
    expect(
      projectTeamIdsOf({ teams: [{ id: "team-new" }, { id: "team-other" }] })
    ).toEqual(["team-new", "team-other"]);
  });

  it("reports 'not known' for an unsettled read rather than an empty set", () => {
    expect(projectTeamIdsOf(undefined)).toBeNull();
    expect(projectTeamIdsOf(null)).toBeNull();
  });

  it("degrades to 'not known' when the API omits the field entirely", () => {
    expect(projectTeamIdsOf({})).toBeNull();
  });
});

describe("appendLocationHash", () => {
  it("re-attaches the caller's deep-link fragment", () => {
    expect(
      appendLocationHash("/acme/teams/team-new/projects/project-1", "#risks")
    ).toBe("/acme/teams/team-new/projects/project-1#risks");
  });

  it("keeps a destination that already carries a fragment intact", () => {
    expect(appendLocationHash("/acme/projects/p#a", "#b")).toBe(
      "/acme/projects/p#a"
    );
  });

  it("leaves the href untouched when there is no fragment", () => {
    expect(appendLocationHash("/acme/teams/team-new/projects/p", "")).toBe(
      "/acme/teams/team-new/projects/p"
    );
  });
});
