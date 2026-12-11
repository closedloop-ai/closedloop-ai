import { ARTIFACT_LINKED_BRANCHES_MAX_IDS } from "@repo/api/src/types/artifact-linked-branches";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { ApiError } from "@repo/app/shared/api/api-error";
import { describe, expect, it, vi } from "vitest";
import { readArtifactLinkedBranches } from "../artifact-linked-branches";

const ISSUE_1 = "11111111-1111-4111-8111-111111111111";
const ISSUE_2 = "22222222-2222-4222-8222-222222222222";
const FOREIGN = "33333333-3333-4333-8333-333333333333";
const BRANCH_1 = "44444444-4444-4444-8444-444444444444";
const ID_PARAM = /artifactIds=/g;

function idAt(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

describe("readArtifactLinkedBranches", () => {
  it("keys each requested artifact's branches by its id, an empty list included", async () => {
    const branch = {
      branchArtifactId: BRANCH_1,
      pullRequest: { number: 4, state: GitHubPRState.Merged },
    };
    const get = vi.fn().mockResolvedValue({
      results: [
        { artifactId: ISSUE_1, branches: [branch] },
        { artifactId: ISSUE_2, branches: [] },
      ],
    });

    const branches = await readArtifactLinkedBranches({ get }, [
      ISSUE_1,
      ISSUE_2,
    ]);

    expect(Object.fromEntries(branches)).toEqual({
      [ISSUE_1]: [branch],
      [ISSUE_2]: [],
    });
    expect(get).toHaveBeenCalledWith(
      `/artifact-links/linked-branches?artifactIds=${ISSUE_1}&artifactIds=${ISSUE_2}`
    );
  });

  it("leaves every row unavailable when the API predates the route", async () => {
    const get = vi.fn().mockRejectedValue(new ApiError("Not found", 404));

    const branches = await readArtifactLinkedBranches({ get }, [ISSUE_1]);

    expect(branches.size).toBe(0);
  });

  it("rethrows any other failure", async () => {
    const get = vi.fn().mockRejectedValue(new ApiError("Boom", 500));

    await expect(
      readArtifactLinkedBranches({ get }, [ISSUE_1])
    ).rejects.toThrow("Boom");
  });

  it("reads a pull request state it does not know as unconfirmed, and drops only a malformed entry or an id it did not ask for", async () => {
    const get = vi.fn().mockResolvedValue({
      results: [
        {
          artifactId: ISSUE_1,
          branches: [
            {
              branchArtifactId: BRANCH_1,
              pullRequest: { number: 4, state: "DRAFT" },
            },
          ],
        },
        { artifactId: ISSUE_2, branches: null },
        { artifactId: "not-a-uuid", branches: [] },
        "not-an-entry",
        { artifactId: FOREIGN, branches: [] },
      ],
    });

    const branches = await readArtifactLinkedBranches({ get }, [
      ISSUE_1,
      ISSUE_2,
    ]);

    expect(Object.fromEntries(branches)).toEqual({
      [ISSUE_1]: [
        { branchArtifactId: BRANCH_1, pullRequest: { number: 4, state: null } },
      ],
    });
  });

  it("reads more ids than one request admits in bounded pages", async () => {
    const ids = Array.from(
      { length: ARTIFACT_LINKED_BRANCHES_MAX_IDS + 1 },
      (_, index) => idAt(index)
    );
    const get = vi.fn((_path: string) => Promise.resolve({ results: [] }));

    await readArtifactLinkedBranches({ get }, ids);

    expect(get).toHaveBeenCalledTimes(2);
    expect(
      get.mock.calls.map(([path]) => path.match(ID_PARAM)?.length)
    ).toEqual([ARTIFACT_LINKED_BRANCHES_MAX_IDS, 1]);
  });

  it("keeps the pages already read when a later page finds the route absent", async () => {
    const ids = Array.from(
      { length: ARTIFACT_LINKED_BRANCHES_MAX_IDS + 1 },
      (_, index) => idAt(index)
    );
    const get = vi
      .fn()
      .mockResolvedValueOnce({
        results: [{ artifactId: ids[0], branches: [] }],
      })
      .mockRejectedValueOnce(new ApiError("Not found", 404));

    const branches = await readArtifactLinkedBranches({ get }, ids);

    expect(Object.fromEntries(branches)).toEqual({ [idAt(0)]: [] });
  });
});
