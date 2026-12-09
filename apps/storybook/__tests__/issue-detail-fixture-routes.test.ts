import type { ArtifactLinkWithEndpoints } from "@repo/api/src/types/artifact";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { describe, expect, it } from "vitest";
import {
  ISSUE_BRANCHES,
  ISSUE_PARENT,
  issueFixture,
  issueScenarioRoutes,
} from "../stories/surfaces-v2/fixtures/issue-detail-fixtures";

function requireParent() {
  if (!ISSUE_PARENT) {
    throw new Error("Expected a parent fixture");
  }
  return ISSUE_PARENT;
}

const LINKS_PATH = "/artifact-links/resolved";

function readLinks(
  routes: FixtureRoute[],
  query: string
): ArtifactLinkWithEndpoints[] {
  const found = routes.find(
    (candidate) => candidate.method === "GET" && candidate.path === LINKS_PATH
  );
  if (!found) {
    throw new Error(`Expected a ${LINKS_PATH} route`);
  }
  return found.respond({
    body: undefined,
    method: "GET",
    pathname: LINKS_PATH,
    search: `?${query}`,
    searchParams: new URLSearchParams(query),
  }) as ArtifactLinkWithEndpoints[];
}

const SUB_ISSUE = { ...requireParent(), id: "sub-issue", slug: "ISS-1" };
const BARE = { links: [], subIssues: [], branches: [] } as const;

describe("issueScenarioRoutes resolved links", () => {
  it("reads the parent on the source side and the issue's own links on the target side", () => {
    if (!ISSUE_PARENT) {
      throw new Error("Expected a parent fixture");
    }
    const routes = issueScenarioRoutes({
      ...BARE,
      parent: ISSUE_PARENT,
      subIssues: [SUB_ISSUE],
    });
    const id = issueFixture.id;

    const source = readLinks(routes, `artifactId=${id}&direction=source`);
    expect(source.map((row) => row.sourceId)).toEqual([ISSUE_PARENT.id]);
    const target = readLinks(routes, `artifactId=${id}&direction=target`);
    expect(target.map((row) => row.targetId)).toEqual([SUB_ISSUE.id]);
    expect(readLinks(routes, `artifactId=${id}`)).toEqual([
      ...source,
      ...target,
    ]);
  });

  it("answers a non-issue id with only the links it is the source of", () => {
    if (!ISSUE_PARENT) {
      throw new Error("Expected a parent fixture");
    }
    const routes = issueScenarioRoutes({
      ...BARE,
      parent: ISSUE_PARENT,
      subIssues: [SUB_ISSUE],
    });

    expect(readLinks(routes, `artifactId=${SUB_ISSUE.id}`)).toEqual([]);
    const parentReads = readLinks(routes, `artifactId=${ISSUE_PARENT.id}`);
    expect(parentReads.map((row) => row.targetId)).toEqual([issueFixture.id]);
    expect(readLinks(routes, `artifactId=${issueFixture.id}x`)).toEqual([]);
    expect(readLinks(routes, "")).toEqual([]);
  });

  it("maps a branch card with no pull request to a null pull request", () => {
    const routes = issueScenarioRoutes({
      ...BARE,
      branches: [
        { ...ISSUE_BRANCHES.closed, pullRequest: null, repoShortName: null },
      ],
    });
    const [row] = readLinks(
      routes,
      `artifactId=${issueFixture.id}&direction=target`
    );
    expect(row?.targetId).toBe(`branch-${ISSUE_BRANCHES.closed.key}`);
    expect(row?.target.branch?.measurements?.pullRequest).toBeNull();
  });

  it("names the repo only when the card carries a short name", () => {
    const card = ISSUE_BRANCHES.inReview;
    if (!card.pullRequest) {
      throw new Error("Expected the in-review card to carry a pull request");
    }
    const withRepo = readLinks(
      issueScenarioRoutes({ ...BARE, branches: [card] }),
      `artifactId=${issueFixture.id}&direction=target`
    );
    expect(withRepo[0]?.target.branch?.measurements?.pullRequest).toMatchObject(
      {
        number: card.pullRequest.number,
        repositoryFullName: `closedloop-ai/${card.repoShortName}`,
      }
    );

    const withoutRepo = readLinks(
      issueScenarioRoutes({
        ...BARE,
        branches: [{ ...card, repoShortName: null }],
      }),
      `artifactId=${issueFixture.id}&direction=target`
    );
    expect(
      withoutRepo[0]?.target.branch?.measurements?.pullRequest
        ?.repositoryFullName
    ).toBeNull();
  });

  it("throws when the issue has no project artifact to link from", () => {
    expect(() =>
      issueScenarioRoutes(
        { ...BARE, branches: [ISSUE_BRANCHES.closed] },
        { ...issueFixture, id: "not-a-project-issue", slug: "ISS-0" }
      )
    ).toThrow("No project artifact for ISS-0");
  });
});
