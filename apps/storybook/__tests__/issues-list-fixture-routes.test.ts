import { toArtifactStatusFromIssue } from "@repo/api/src/types/artifact-status-mapping";
import { IssueStatus } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { describe, expect, it } from "vitest";
import {
  issuesListFixture,
  issuesListRoutes,
} from "../stories/surfaces-v2/fixtures/issues-list-fixtures";

const [firstFixture, secondFixture] = issuesListFixture;
if (!(firstFixture && secondFixture)) {
  throw new Error("Expected two issue fixtures");
}
const backlogA = { ...firstFixture, id: "a", status: IssueStatus.Backlog };
const backlogB = { ...secondFixture, id: "b", status: IssueStatus.Backlog };
const inProgress = { ...firstFixture, id: "c", status: IssueStatus.InProgress };
const ISSUES = [backlogA, inProgress, backlogB];
const BACKLOG_ROOT = toArtifactStatusFromIssue(IssueStatus.Backlog).root;
const IN_PROGRESS_ROOT = toArtifactStatusFromIssue(IssueStatus.InProgress).root;

function route(routes: FixtureRoute[], path: string): FixtureRoute {
  const found = routes.find((candidate) => candidate.path === path);
  if (!found) {
    throw new Error(`Expected a ${path} route`);
  }
  return found;
}

function read(routes: FixtureRoute[], path: string, query: string) {
  const searchParams = new URLSearchParams(query);
  return route(routes, path).respond({
    body: undefined,
    method: "GET",
    pathname: path,
    search: `?${query}`,
    searchParams,
  });
}

describe("issuesListRoutes documents read", () => {
  it("returns the issues whole when the read is not keyset-paged", () => {
    const routes = issuesListRoutes(ISSUES);
    expect(read(routes, "/documents", "types=FEATURE")).toBe(ISSUES);
  });

  it("counts issues per status root for a keyset groups read", () => {
    const routes = issuesListRoutes(ISSUES);
    const result = read(
      routes,
      "/documents",
      `pageMode=${ListPageMode.Keyset}&view=${ListPageView.Groups}&limit=25`
    );
    expect(result).toMatchObject({
      groups: [
        { key: BACKLOG_ROOT, count: 2 },
        { key: IN_PROGRESS_ROOT, count: 1 },
      ],
      total: 3,
      pageInfo: { limit: 25 },
    });
  });

  it("returns every issue for a keyset rows read with no group key", () => {
    const routes = issuesListRoutes(ISSUES);
    const result = read(
      routes,
      "/documents",
      `pageMode=${ListPageMode.Keyset}&limit=10`
    );
    expect(result).toMatchObject({ items: ISSUES, total: 3, hasMore: false });
  });

  it("returns only the lane's issues for a keyset read with a group key", () => {
    const routes = issuesListRoutes(ISSUES);
    const result = read(
      routes,
      "/documents",
      `pageMode=${ListPageMode.Keyset}&limit=10&groupKey=${IN_PROGRESS_ROOT}`
    );
    expect(result).toMatchObject({ items: [inProgress], total: 1 });
  });
});

describe("issuesListRoutes collaborators read", () => {
  it("answers only the requested ids and lists no people for an unassigned issue", () => {
    const unassigned = { ...firstFixture, assignee: null, assigneeId: null };
    const routes = issuesListRoutes([unassigned, secondFixture]);
    const result = read(
      routes,
      "/artifacts/collaborators",
      `artifactIds=${unassigned.id}`
    );
    expect(result).toEqual({
      results: [
        expect.objectContaining({
          artifactId: unassigned.id,
          collaborators: expect.objectContaining({ people: [] }),
        }),
      ],
    });
  });
});

describe("issuesListRoutes project grouping (ISS-14310)", () => {
  const zeta = {
    ...firstFixture,
    id: "z",
    projectId: "p-z",
    project: { id: "p-z", name: "Zeta" },
  };
  const alpha = {
    ...secondFixture,
    id: "a",
    projectId: "p-a",
    project: { id: "p-a", name: "Alpha" },
  };
  const loose = { ...firstFixture, id: "n", projectId: null, project: null };
  const PROJECT_ISSUES = [zeta, loose, alpha];
  const groupsQuery = `pageMode=${ListPageMode.Keyset}&view=${ListPageView.Groups}&limit=25&groupBy=${DocumentListField.Project}`;

  it("names each project group, in name order, with a null key for no project", () => {
    const result = read(
      issuesListRoutes(PROJECT_ISSUES),
      "/documents",
      groupsQuery
    );
    expect(result).toMatchObject({
      groups: [
        { key: "p-a", count: 1, label: "Alpha" },
        { key: "p-z", count: 1, label: "Zeta" },
        { key: null, count: 1 },
      ],
    });
  });

  it("answers the no-project cell by the empty-group token", () => {
    const result = read(
      issuesListRoutes(PROJECT_ISSUES),
      "/documents",
      `pageMode=${ListPageMode.Keyset}&limit=25&groupBy=${DocumentListField.Project}&groupKey=${LIST_PAGE_EMPTY_GROUP_KEY}`
    );
    expect(result).toMatchObject({ items: [loose], total: 1 });
  });
});
