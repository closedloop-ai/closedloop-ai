import { ARTIFACT_LINKED_BRANCHES_MAX_IDS } from "@repo/api/src/types/artifact-linked-branches";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { id: "user-1", organizationId: "org-1" },
  findLinkedBranches: vi.fn(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, _context: unknown) =>
      handler({ user: mocks.user }, request),
}));

vi.mock("../linked-branch-service", () => ({
  artifactLinkedBranchService: {
    findLinkedBranches: mocks.findLinkedBranches,
  },
}));

import { GET } from "../linked-branches/route";

const ISSUE_1 = "11111111-1111-4111-8111-111111111111";
const ISSUE_2 = "22222222-2222-4222-8222-222222222222";
const BRANCH_1 = "33333333-3333-4333-8333-333333333333";

function request(query: string) {
  return new NextRequest(
    `https://api.example.test/artifact-links/linked-branches?${query}`
  );
}

function routeContext() {
  return { params: Promise.resolve({}) };
}

describe("GET /artifact-links/linked-branches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes repeated artifactIds to the service under the caller's org", async () => {
    const results = [
      {
        artifactId: ISSUE_1,
        branches: [
          {
            branchArtifactId: BRANCH_1,
            pullRequest: { number: 3, state: GitHubPRState.Merged },
          },
        ],
      },
      { artifactId: ISSUE_2, branches: [] },
    ];
    mocks.findLinkedBranches.mockResolvedValue(results);

    const response = await GET(
      request(`artifactIds=${ISSUE_1}&artifactIds=${ISSUE_2}`),
      routeContext()
    );

    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ results });
    expect(mocks.findLinkedBranches).toHaveBeenCalledWith("org-1", [
      ISSUE_1,
      ISSUE_2,
    ]);
  });

  it("accepts a single artifactId", async () => {
    mocks.findLinkedBranches.mockResolvedValue([]);

    const response = await GET(
      request(`artifactIds=${ISSUE_1}`),
      routeContext()
    );

    expect(response.status).toBe(200);
    expect(mocks.findLinkedBranches).toHaveBeenCalledWith("org-1", [ISSUE_1]);
  });

  it("rejects a missing, malformed, or oversized id list", async () => {
    const tooMany = Array.from(
      { length: ARTIFACT_LINKED_BRANCHES_MAX_IDS + 1 },
      () => `artifactIds=${ISSUE_1}`
    ).join("&");

    for (const query of ["", "artifactIds=not-a-uuid", tooMany]) {
      const response = await GET(request(query), routeContext());
      expect(response.status).toBe(400);
    }
    expect(mocks.findLinkedBranches).not.toHaveBeenCalled();
  });

  it("maps a service failure to 500", async () => {
    mocks.findLinkedBranches.mockRejectedValue(new Error("db down"));

    const response = await GET(
      request(`artifactIds=${ISSUE_1}`),
      routeContext()
    );

    expect(response.status).toBe(500);
  });
});
