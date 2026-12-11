import { withDb } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  readGitHubSourcePullRequestCandidates,
  readGitHubSourcePullRequestReferences,
} from "./source-pull-request-identity";

const h = vi.hoisted(() => ({
  db: { pullRequestDetail: { findMany: vi.fn() } },
}));
vi.mock("@repo/database", () => ({
  withDb: (fn: (db: typeof h.db) => unknown) => fn(h.db),
}));
beforeEach(() => {
  h.db.pullRequestDetail.findMany.mockResolvedValue([]);
});
describe("GitHub source PR identities", () => {
  it("requires both organization and explicit URL without excluding open or session-unlinked evidence", async () => {
    const rows = [
      {
        organizationId: "org",
        htmlUrl: "https://github.com/acme/api/pull/1",
        artifactId: null,
        branchArtifactId: "branch",
        prState: "OPEN",
      },
      {
        organizationId: "foreign",
        htmlUrl: "https://github.com/acme/api/pull/1",
        artifactId: null,
        branchArtifactId: "foreign",
      },
      {
        organizationId: "org",
        htmlUrl: "https://github.com/acme/api/pull/2",
        artifactId: null,
        branchArtifactId: "other",
      },
    ];
    h.db.pullRequestDetail.findMany.mockImplementation(({ where }) =>
      rows.filter(
        (row) =>
          (!where.organizationId ||
            where.organizationId === row.organizationId) &&
          (!where.htmlUrl || where.htmlUrl.in.includes(row.htmlUrl))
      )
    );
    const found = await withDb((db) =>
      readGitHubSourcePullRequestReferences(db, "org", [rows[0].htmlUrl])
    );
    expect(found).toEqual([rows[0]]);
    expect(h.db.pullRequestDetail.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: "org", htmlUrl: { in: [rows[0].htmlUrl] } },
      })
    );
  });
  it("preserves required branch ownership on relation projections", async () => {
    await withDb((db) =>
      readGitHubSourcePullRequestReferences(db, "org", ["url"], true)
    );
    expect(h.db.pullRequestDetail.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          branchArtifact: { organizationId: "org" },
        }),
      })
    );
  });
  it("returns a followable repository candidate page rather than truncating the population", async () => {
    h.db.pullRequestDetail.findMany.mockResolvedValue(
      Array.from({ length: 51 }, (_, i) => ({ id: `pr-${i}` }))
    );
    const page = await withDb((db) =>
      readGitHubSourcePullRequestCandidates(
        db,
        "org",
        { id: "repo", fullName: "acme/api" },
        "previous"
      )
    );
    expect(page).toMatchObject({ hasMore: true, nextCursor: "pr-49" });
    expect(page.rows).toHaveLength(50);
    expect(h.db.pullRequestDetail.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: "org",
          OR: [
            { repositoryId: "repo" },
            { repositoryFullName: { equals: "acme/api", mode: "insensitive" } },
          ],
        },
        cursor: { id: "previous" },
        skip: 1,
      })
    );
  });
});
