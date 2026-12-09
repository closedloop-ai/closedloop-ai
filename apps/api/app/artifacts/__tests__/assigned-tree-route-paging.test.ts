import { ArtifactGroupByMode } from "@repo/api/src/types/artifact-group-by-mode";
import { ASSIGNED_ARTIFACT_TREE_ASSIGNEE_ID_PARAM } from "@repo/api/src/types/project-tree";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getManuallyOrderedAssignedArtifactTree: vi.fn(),
  getManuallyOrderedAssignedArtifactTreePage: vi.fn(),
  getManuallyOrderedAssignedArtifactTreeSectionPage: vi.fn(),
  resolveOrdering: vi.fn(),
  user: {
    clerkId: "user_clerk_abc",
    id: "22222222-2222-7222-8222-222222222222",
    organizationId: "11111111-1111-7111-8111-111111111111",
  },
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, _context: unknown) =>
      handler({ user: mocks.user }, request),
}));

vi.mock("../assigned-artifact-tree-service", () => ({
  assignedArtifactTreeService: {
    getManuallyOrderedAssignedArtifactTree:
      mocks.getManuallyOrderedAssignedArtifactTree,
    getManuallyOrderedAssignedArtifactTreePage:
      mocks.getManuallyOrderedAssignedArtifactTreePage,
    getManuallyOrderedAssignedArtifactTreeSectionPage:
      mocks.getManuallyOrderedAssignedArtifactTreeSectionPage,
  },
}));

vi.mock("@/lib/artifact-section-ordering", () => ({
  resolveArtifactSectionOrdering: mocks.resolveOrdering,
}));

import { GET } from "../assigned-tree/route";

const ASSIGNEE_ID = "33333333-3333-7333-8333-333333333333";
const EMPTY_TREE = { externalParents: [], nodes: [] };
const RESOLVED_ORDERING = "root_first";

function context() {
  return { params: Promise.resolve({}) };
}

function request(query: string) {
  return new NextRequest(
    `http://localhost/artifacts/assigned-tree?${ASSIGNED_ARTIFACT_TREE_ASSIGNEE_ID_PARAM}=${ASSIGNEE_ID}&${query}`
  );
}

describe("GET /artifacts/assigned-tree paged dispatch (ISS-10472)", () => {
  beforeEach(() => {
    mocks.getManuallyOrderedAssignedArtifactTree.mockResolvedValue(EMPTY_TREE);
    mocks.getManuallyOrderedAssignedArtifactTreePage.mockResolvedValue(
      EMPTY_TREE
    );
    mocks.getManuallyOrderedAssignedArtifactTreeSectionPage.mockResolvedValue(
      EMPTY_TREE
    );
    mocks.resolveOrdering.mockResolvedValue(RESOLVED_ORDERING);
  });

  it("serves the UNPAGED tree when no limit is sent", async () => {
    const response = await GET(request("status=TODO"), context());

    expect(response.status).toBe(200);
    expect(mocks.getManuallyOrderedAssignedArtifactTree).toHaveBeenCalledTimes(
      1
    );
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreePage
    ).not.toHaveBeenCalled();
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreeSectionPage
    ).not.toHaveBeenCalled();
  });

  it("row-pages an UNGROUPED read, passing the row offset", async () => {
    await GET(request("limit=25&offset=50"), context());

    expect(
      mocks.getManuallyOrderedAssignedArtifactTreePage
    ).toHaveBeenCalledTimes(1);
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreePage.mock.calls[0][3]
    ).toEqual({
      limit: 25,
      offset: 50,
    });
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreePage.mock.calls[0]
    ).toHaveLength(5);
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreeSectionPage
    ).not.toHaveBeenCalled();
    expect(mocks.resolveOrdering).not.toHaveBeenCalled();
  });

  it("passes manual child ordering to the row-paged service", async () => {
    await GET(request("limit=25&offset=50"), context());

    expect(
      mocks.getManuallyOrderedAssignedArtifactTreePage
    ).toHaveBeenCalledWith(
      ASSIGNEE_ID,
      mocks.user.organizationId,
      mocks.user.id,
      { limit: 25, offset: 50 },
      expect.any(Object)
    );
  });

  it("section-pages a GROUPED read, passing the page index and resolved ordering", async () => {
    await GET(
      request(`limit=25&pageIndex=3&groupBy=${ArtifactGroupByMode.Status}`),
      context()
    );

    expect(
      mocks.getManuallyOrderedAssignedArtifactTreeSectionPage
    ).toHaveBeenCalledTimes(1);
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreeSectionPage.mock.calls[0][3]
    ).toEqual({
      groupBy: ArtifactGroupByMode.Status,
      ordering: RESOLVED_ORDERING,
      pageIndex: 3,
      pageSize: 25,
    });
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreeSectionPage.mock.calls[0]
    ).toHaveLength(5);
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreePage
    ).not.toHaveBeenCalled();
  });

  it("passes manual child ordering to the section-paged service", async () => {
    await GET(
      request(`limit=25&pageIndex=3&groupBy=${ArtifactGroupByMode.Status}`),
      context()
    );

    expect(
      mocks.getManuallyOrderedAssignedArtifactTreeSectionPage
    ).toHaveBeenCalledWith(
      ASSIGNEE_ID,
      mocks.user.organizationId,
      mocks.user.id,
      {
        groupBy: ArtifactGroupByMode.Status,
        ordering: RESOLVED_ORDERING,
        pageIndex: 3,
        pageSize: 25,
      },
      expect.any(Object)
    );
  });

  it("resolves the ordering against the CLERK id, not only the internal one", async () => {
    await GET(
      request(`limit=10&groupBy=${ArtifactGroupByMode.Priority}`),
      context()
    );

    expect(mocks.resolveOrdering).toHaveBeenCalledWith({
      clerkUserId: mocks.user.clerkId,
      userId: mocks.user.id,
    });
  });

  it("treats groupBy=none as ungrouped and row-pages it", async () => {
    await GET(
      request(`limit=25&offset=25&groupBy=${ArtifactGroupByMode.None}`),
      context()
    );

    expect(
      mocks.getManuallyOrderedAssignedArtifactTreePage
    ).toHaveBeenCalledTimes(1);
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreeSectionPage
    ).not.toHaveBeenCalled();
  });

  it("rejects a row offset on a grouped read rather than reinterpreting it", async () => {
    const response = await GET(
      request(`limit=25&offset=50&groupBy=${ArtifactGroupByMode.Status}`),
      context()
    );

    expect(response.status).toBe(400);
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreeSectionPage
    ).not.toHaveBeenCalled();
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreePage
    ).not.toHaveBeenCalled();
  });

  it("rejects a page index on an ungrouped read", async () => {
    const response = await GET(request("limit=25&pageIndex=2"), context());

    expect(response.status).toBe(400);
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreePage
    ).not.toHaveBeenCalled();
  });

  it("rejects a grouping with NO limit rather than serving the whole tree", async () => {
    const response = await GET(
      request(`pageIndex=3&groupBy=${ArtifactGroupByMode.Status}`),
      context()
    );

    expect(response.status).toBe(400);
    expect(mocks.getManuallyOrderedAssignedArtifactTree).not.toHaveBeenCalled();
    expect(
      mocks.getManuallyOrderedAssignedArtifactTreeSectionPage
    ).not.toHaveBeenCalled();
  });

  it("still serves the unpaged tree for groupBy=none with no limit", async () => {
    const response = await GET(
      request(`groupBy=${ArtifactGroupByMode.None}`),
      context()
    );

    expect(response.status).toBe(200);
    expect(mocks.getManuallyOrderedAssignedArtifactTree).toHaveBeenCalledTimes(
      1
    );
  });

  it("defaults a grouped read with no page index to the first page", async () => {
    await GET(
      request(`limit=25&groupBy=${ArtifactGroupByMode.Assignee}`),
      context()
    );

    expect(
      mocks.getManuallyOrderedAssignedArtifactTreeSectionPage.mock.calls[0][3]
        .pageIndex
    ).toBe(0);
  });
});
