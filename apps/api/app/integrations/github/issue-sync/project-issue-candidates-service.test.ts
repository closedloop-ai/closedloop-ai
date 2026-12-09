import { IssueStatus } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ project: vi.fn(), issues: vi.fn() }));
vi.mock("@repo/database", () => ({
  withDb: (fn: (db: unknown) => unknown) =>
    fn({
      project: { findFirst: h.project },
      gitHubIssueMirror: { findMany: h.issues },
    }),
}));

import { githubProjectIssueCandidatesService } from "./project-issue-candidates-service";

const org = "01900000-0000-7000-8000-000000000001";
const projectId = "01900000-0000-7000-8000-000000000002";
const row = (index = 0) => ({
  id: `01900000-0000-7000-8000-${String(index + 10).padStart(12, "0")}`,
  artifactId: `01900000-0000-7000-8000-${String(index + 100).padStart(12, "0")}`,
  artifact: {
    name: `Issue ${index}`,
    slug: `ISS-${index + 1}`,
    status: IssueStatus.Todo,
  },
  projects: [],
});
beforeEach(() => {
  vi.clearAllMocks();
  h.project.mockResolvedValue({ id: projectId });
  h.issues.mockResolvedValue([row()]);
});
describe("secondary Project membership candidates", () => {
  it("offers only existing native source issues with stable IDs and current status", async () => {
    expect(
      await githubProjectIssueCandidatesService.read(org, projectId, "")
    ).toMatchObject({
      items: [
        {
          artifactId: row().artifactId,
          slug: "ISS-1",
          status: IssueStatus.Todo,
          alreadyMember: false,
        },
      ],
      hasMore: false,
    });
    expect(h.issues.mock.calls[0][0].select).not.toHaveProperty("source");
    expect(h.issues.mock.calls[0][0].where.organizationId).toBe(org);
    expect(h.issues.mock.calls[0][0].where.AND[0]).toMatchObject({
      sourceAccessLostAt: null,
      repository: {
        removedAt: null,
        installation: { organizationId: org, status: "ACTIVE" },
      },
    });
  });
  it("does not enumerate source issues for an unavailable or foreign Project", async () => {
    h.project.mockResolvedValue(null);
    expect(
      await githubProjectIssueCandidatesService.read(org, projectId, "")
    ).toBeNull();
    expect(h.issues).not.toHaveBeenCalled();
  });
  it("retains actual plural membership without moving the native primary Project", async () => {
    h.issues.mockResolvedValue([{ ...row(), projects: [{ id: "existing" }] }]);
    expect(
      (await githubProjectIssueCandidatesService.read(org, projectId, ""))
        ?.items[0].alreadyMember
    ).toBe(true);
  });
  it("bounds search and cursor pages to25 plus one lookahead", async () => {
    h.issues.mockResolvedValue(
      Array.from({ length: 26 }, (_, index) => row(index))
    );
    const page = await githubProjectIssueCandidatesService.read(
      org,
      projectId,
      "parser",
      row().id
    );
    expect(page?.items).toHaveLength(25);
    expect(page?.hasMore).toBe(true);
    expect(page?.nextCursor).toBe(row(24).id);
    expect(h.issues).toHaveBeenCalledWith(
      expect.objectContaining({ take: 26, cursor: { id: row().id }, skip: 1 })
    );
    expect(h.issues.mock.calls[0][0].where.artifact.OR).toEqual([
      { name: { contains: "parser", mode: "insensitive" } },
      { slug: { contains: "parser", mode: "insensitive" } },
    ]);
  });
});
