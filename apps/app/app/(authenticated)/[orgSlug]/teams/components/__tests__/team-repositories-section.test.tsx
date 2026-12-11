import {
  type GetRepositoriesResponse,
  GitHubRepositorySource,
} from "@repo/api/src/types/github";
import { persistableTeamRepositories } from "@repo/app/teams/components/team-repositories-section";
import { describe, expect, it } from "vitest";

function repository(
  overrides: Partial<GetRepositoriesResponse[number]> = {}
): GetRepositoriesResponse[number] {
  return {
    id: "installation-repo-1",
    fullName: "closedloop-ai/closedloop-ai",
    name: "closedloop-ai",
    owner: "closedloop-ai",
    private: true,
    githubRepoId: "1",
    lastPushedAt: null,
    source: GitHubRepositorySource.Installation,
    ...overrides,
  };
}

const OBSERVED = repository({
  id: "observed-repo-1",
  fullName: "closedloop-ai/observed",
  source: GitHubRepositorySource.Observed,
});

const PUBLIC = repository({
  id: "public-repo-1",
  fullName: "closedloop-ai/public",
  source: GitHubRepositorySource.Public,
});

describe("persistableTeamRepositories", () => {
  it("keeps installation repositories", () => {
    expect(persistableTeamRepositories([repository()])).toEqual([repository()]);
  });

  it("drops every source whose id the team write cannot persist", () => {
    const kept = persistableTeamRepositories([repository(), OBSERVED, PUBLIC]);

    expect(kept.map((repo) => repo.id)).toEqual(["installation-repo-1"]);
  });

  it("returns nothing for an installation-free org, rather than an unsavable row", () => {
    expect(persistableTeamRepositories([OBSERVED])).toEqual([]);
  });

  it("drops a row carrying a source this build does not know", () => {
    const future = repository({
      id: "future-1",
      source: "some_future_lane" as GitHubRepositorySource,
    });

    expect(persistableTeamRepositories([future])).toEqual([]);
  });
});
