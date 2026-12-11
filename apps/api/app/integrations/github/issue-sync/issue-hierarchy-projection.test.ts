import { LinkType } from "@repo/api/src/types/artifact";
import {
  GitHubIssueHierarchyLane,
  GitHubIssueRelationLane,
} from "@repo/api/src/types/github-issue-sync";
import { Result, Status } from "@repo/api/src/types/result";
import type { GitHubSyncRequest, Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubIssueMirror: { findMany: vi.fn() },
    pullRequestDetail: { findMany: vi.fn() },
    branchDetail: { findMany: vi.fn() },
    commitDetail: { findMany: vi.fn() },
    artifactLink: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    gitHubSyncRequest: { updateMany: vi.fn() },
    $executeRaw: vi.fn(),
  },
  request: { claimGeneration: 1, claimedAt: new Date(0) },
  rollback: false,
  create: vi.fn(),
  delete: vi.fn(),
  unblock: vi.fn(),
}));
vi.mock("@repo/database", () => ({
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: async (fn: (db: typeof h.db) => unknown) => {
      const claimedAt = h.request.claimedAt;
      h.rollback = false;
      const result = await fn(h.db);
      if (h.rollback) {
        h.request.claimedAt = claimedAt;
      }
      return result;
    },
  }),
}));
vi.mock("@/app/artifact-links/service", () => ({
  artifactLinksService: { createLink: h.create, deleteLink: h.delete },
}));
vi.mock("@/app/documents/blocked-dependent-unblock-service", () => ({
  blockedDependentUnblockService: { resolveBlocksForRemovedEdges: h.unblock },
}));

import { githubIssueHierarchyProjection } from "./issue-hierarchy-projection";
import { projectGitHubIssueRelations } from "./issue-relation-projection";

const org = "org";
const issue = {
  artifactId: "A1",
  nodeId: "I1",
  url: "https://github.com/closedloop-ai/closedloop-ai/issues/1",
};
type Row = {
  id: string;
  organizationId: string;
  sourceId: string;
  targetId: string;
  linkType: LinkType;
  metadata: Record<string, unknown>;
};
let links: Row[];
let mappings: { organizationId: string; nodeId: string; artifactId: string }[];

beforeEach(() => {
  links = [];
  mappings = [
    { organizationId: org, nodeId: "I1", artifactId: "A1" },
    { organizationId: org, nodeId: "I2", artifactId: "A2" },
  ];
  h.db.gitHubIssueMirror.findMany.mockImplementation(({ where }) =>
    mappings.filter(
      (row) =>
        (!where.organizationId ||
          row.organizationId === where.organizationId) &&
        where.nodeId.in.includes(row.nodeId)
    )
  );
  h.db.pullRequestDetail.findMany.mockResolvedValue([]);
  h.db.branchDetail.findMany.mockResolvedValue([]);
  h.db.commitDetail.findMany.mockResolvedValue([]);
  h.db.artifactLink.findFirst.mockImplementation(
    ({ where }) =>
      links.find(
        (row) =>
          (!where.organizationId ||
            row.organizationId === where.organizationId) &&
          (!where.id || row.id === where.id) &&
          (!where.sourceId || row.sourceId === where.sourceId) &&
          (!where.targetId || row.targetId === where.targetId) &&
          (!where.linkType || row.linkType === where.linkType)
      ) ?? null
  );
  h.db.artifactLink.findMany.mockImplementation(({ where }) =>
    links.filter(
      (row) =>
        (!where.organizationId ||
          row.organizationId === where.organizationId) &&
        where.OR.some(
          (clause: { sourceId?: string; targetId?: string }) =>
            clause.sourceId === row.sourceId || clause.targetId === row.targetId
        )
    )
  );
  h.db.artifactLink.updateMany.mockImplementation(({ where, data }) => {
    const row = links.find(
      (item) =>
        item.id === where.id &&
        (!where.organizationId || item.organizationId === where.organizationId)
    );
    if (row) {
      row.metadata = data.metadata;
    }
    return { count: row ? 1 : 0 };
  });
  h.create.mockImplementation((_org, input) => {
    const row = { id: `link-${links.length}`, organizationId: org, ...input };
    links.push(row);
    return Result.ok(row);
  });
  h.delete.mockImplementation((id) => {
    const row = links.find((item) => item.id === id);
    links = links.filter((item) => item.id !== id);
    return {
      deleted: Boolean(row),
      unblockCandidateIds:
        row?.linkType === LinkType.Blocks ? [row.targetId] : [],
    };
  });
});

describe("native issue hierarchy graph projection", () => {
  it("uses the existing parent-link admission service with the correct direction", async () => {
    expect(
      await githubIssueHierarchyProjection.project(
        org,
        issue,
        GitHubIssueHierarchyLane.Parent,
        [{ id: "I2" }]
      )
    ).toMatchObject({ projected: true });
    expect(h.create).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        sourceId: "A2",
        targetId: "A1",
        linkType: LinkType.Produces,
      })
    );
  });
  it("adopts a concurrently created link under a claim whose renewal rolled back", async () => {
    const leased = new Date(1000);
    h.request.claimedAt = leased;
    const claim = {
      id: "request",
      organizationId: org,
      claimGeneration: h.request.claimGeneration,
      claimedAt: leased,
    } as GitHubSyncRequest;
    h.db.gitHubSyncRequest.updateMany.mockImplementation(({ where, data }) => {
      const owned =
        where.claimGeneration === h.request.claimGeneration &&
        where.claimedAt?.getTime() === h.request.claimedAt.getTime();
      if (owned) {
        h.request.claimedAt = data.claimedAt;
      }
      return { count: owned ? 1 : 0 };
    });
    h.create.mockImplementationOnce((_org, input) => {
      links.push({
        id: "human-link",
        organizationId: org,
        ...input,
        metadata: {},
      });
      h.rollback = true;
      return Result.err(Status.Conflict);
    });
    expect(
      await githubIssueHierarchyProjection.project(
        org,
        issue,
        GitHubIssueHierarchyLane.Parent,
        [{ id: "I2" }],
        { offset: 0, limit: 10, claim }
      )
    ).toMatchObject({ projected: true });
    expect(claim.claimedAt).toEqual(h.request.claimedAt);
    expect(links).toHaveLength(1);
  });
  it("does not label a rejected native hierarchy as projected", async () => {
    h.create.mockResolvedValue(Result.err(Status.BadRequest));
    expect(
      await githubIssueHierarchyProjection.project(
        org,
        issue,
        GitHubIssueHierarchyLane.Parent,
        [{ id: "I2" }]
      )
    ).toMatchObject({ projected: false, reason: "native_hierarchy_conflict" });
  });
  it("projects available targets while an unresolved target remains pending", async () => {
    const result = await githubIssueHierarchyProjection.project(
      org,
      issue,
      GitHubIssueHierarchyLane.BlockedBy,
      [{ id: "I2" }, { id: "I3" }]
    );
    expect(result).toMatchObject({
      projected: false,
      unresolvedNodeIds: ["I3"],
    });
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      sourceId: "A2",
      targetId: "A1",
      linkType: LinkType.Blocks,
    });
  });
  it("does not resolve a provider identity through another organization's issue", async () => {
    mappings = [
      { organizationId: "other-org", nodeId: "I2", artifactId: "OTHER-A2" },
    ];
    expect(
      await githubIssueHierarchyProjection.project(
        org,
        issue,
        GitHubIssueHierarchyLane.Related,
        [{ id: "I2" }]
      )
    ).toMatchObject({ projected: false, unresolvedNodeIds: ["I2"] });
    expect(h.create).not.toHaveBeenCalled();
  });
  it("removes only this source owner's claim when another issue still owns the same relationship", async () => {
    await githubIssueHierarchyProjection.project(
      org,
      issue,
      GitHubIssueHierarchyLane.Related,
      [{ id: "I2" }]
    );
    await githubIssueHierarchyProjection.project(
      org,
      {
        artifactId: "A2",
        nodeId: "I2",
        url: "https://github.com/closedloop-ai/closedloop-ai/issues/2",
      },
      GitHubIssueHierarchyLane.Related,
      [{ id: "I1" }]
    );
    await githubIssueHierarchyProjection.project(
      org,
      issue,
      GitHubIssueHierarchyLane.Related,
      []
    );
    expect(links).toHaveLength(1);
    expect(h.delete).not.toHaveBeenCalled();
    expect(JSON.stringify(links[0].metadata)).not.toContain('"I1:related"');
    expect(JSON.stringify(links[0].metadata)).toContain('"I2:related"');
  });
  it("preserves a manually created relationship after the GitHub relationship disappears", async () => {
    links.push({
      id: "manual",
      organizationId: org,
      sourceId: "A1",
      targetId: "A2",
      linkType: LinkType.RelatesTo,
      metadata: { userAnnotation: "Keep this" },
    });
    await githubIssueHierarchyProjection.project(
      org,
      issue,
      GitHubIssueHierarchyLane.Related,
      [{ id: "I2" }]
    );
    await githubIssueHierarchyProjection.project(
      org,
      issue,
      GitHubIssueHierarchyLane.Related,
      []
    );
    expect(links).toHaveLength(1);
    expect(links[0].metadata.userAnnotation).toBe("Keep this");
    expect(h.delete).not.toHaveBeenCalled();
  });
  it("retracts a source-only dependency through the existing unblock process", async () => {
    await githubIssueHierarchyProjection.project(
      org,
      issue,
      GitHubIssueHierarchyLane.BlockedBy,
      [{ id: "I2" }]
    );
    await githubIssueHierarchyProjection.project(
      org,
      issue,
      GitHubIssueHierarchyLane.BlockedBy,
      []
    );
    expect(links).toHaveLength(0);
    expect(h.unblock).toHaveBeenCalledWith({
      organizationId: org,
      dependentIds: ["A1"],
    });
  });
  it("does not derive live duplicate edges from historical marks", async () => {
    await githubIssueHierarchyProjection.project(
      org,
      issue,
      GitHubIssueHierarchyLane.Timeline,
      [
        {
          id: "old-event",
          __typename: "MarkedAsDuplicateEvent",
          duplicate: { id: "I1" },
          canonical: { id: "I2" },
        },
      ]
    );
    expect(h.create).not.toHaveBeenCalled();
  });
});

describe("native issue PR and branch relationships", () => {
  it("links existing native PR and Branch objects without fabricating source objects", async () => {
    h.db.pullRequestDetail.findMany.mockResolvedValue([
      {
        artifactId: "PR-A",
        branchArtifactId: "BR-A",
        htmlUrl: "https://github.com/acme/repo/pull/1",
      },
    ]);
    await projectGitHubIssueRelations(
      h.db as unknown as Prisma.TransactionClient,
      org,
      issue.artifactId,
      issue.nodeId,
      GitHubIssueRelationLane.ClosingPullRequests,
      [{ id: "PR1", url: "https://github.com/acme/repo/pull/1" }]
    );
    expect(links).toMatchObject([
      { sourceId: "A1", targetId: "PR-A", linkType: LinkType.RelatesTo },
    ]);
    h.db.branchDetail.findMany.mockResolvedValue([
      {
        artifactId: "BR-A",
        repositoryFullName: "acme/repo",
        branchName: "fix/issue",
      },
    ]);
    await projectGitHubIssueRelations(
      h.db as unknown as Prisma.TransactionClient,
      org,
      issue.artifactId,
      issue.nodeId,
      GitHubIssueRelationLane.LinkedBranches,
      [
        {
          id: "LB1",
          ref: {
            name: "fix/issue",
            repository: { nameWithOwner: "acme/repo" },
          },
        },
      ]
    );
    expect(links.map((row) => row.targetId)).toEqual(["PR-A", "BR-A"]);
  });
  it("retracts only removed provider-owned links and retains human relationships", async () => {
    links.push({
      id: "human",
      organizationId: org,
      sourceId: "A1",
      targetId: "HUMAN",
      linkType: LinkType.RelatesTo,
      metadata: {},
    });
    h.db.pullRequestDetail.findMany.mockResolvedValue([
      {
        artifactId: "PR-A",
        branchArtifactId: "BR-A",
        htmlUrl: "https://github.com/acme/repo/pull/1",
      },
    ]);
    await projectGitHubIssueRelations(
      h.db as unknown as Prisma.TransactionClient,
      org,
      issue.artifactId,
      issue.nodeId,
      GitHubIssueRelationLane.ClosingPullRequests,
      [{ id: "PR1", url: "https://github.com/acme/repo/pull/1" }]
    );
    await projectGitHubIssueRelations(
      h.db as unknown as Prisma.TransactionClient,
      org,
      issue.artifactId,
      issue.nodeId,
      GitHubIssueRelationLane.ClosingPullRequests,
      []
    );
    expect(links.map((row) => row.id)).toEqual(["human"]);
  });
});
