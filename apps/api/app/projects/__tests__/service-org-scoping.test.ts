import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));

vi.mock("@/lib/slug-generator", () => ({
  generateSlug: vi.fn().mockResolvedValue("PRO-1"),
}));

vi.mock("@/app/search/search-index-service", () => ({
  searchIndexService: {
    indexAfterCommit: vi.fn(),
    removeAfterCommit: vi.fn(),
  },
}));

import { withDb } from "@repo/database";
import { projectsService } from "../service";

const ORG_A = "org-a";
const ORG_B = "org-b";
const PROJECT_IN_B = "project-in-b";

type ProjectRow = { id: string; organizationId: string };

const PROJECTS: ProjectRow[] = [{ id: PROJECT_IN_B, organizationId: ORG_B }];

function findUniqueImpl({
  where,
}: {
  where: { id?: string; organizationId?: string };
}) {
  const row = PROJECTS.find((p) => p.id === where.id);
  if (!row) {
    return Promise.resolve(null);
  }
  if (
    where.organizationId !== undefined &&
    where.organizationId !== row.organizationId
  ) {
    return Promise.resolve(null);
  }
  return Promise.resolve({
    ...row,
    name: "Project B",
    slug: "PRO-1",
    settings: {},
    assignee: null,
    teams: [],
    artifacts: [],
    tagProjects: [],
  });
}

describe("projectsService.findById — two-org isolation (ISS-6748)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (withDb as unknown as Mock).mockImplementation(
      (cb: (db: unknown) => unknown) =>
        cb({ project: { findUnique: vi.fn(findUniqueImpl) } })
    );
  });

  it("returns the project to a caller in its own org", async () => {
    const project = await projectsService.findById(PROJECT_IN_B, ORG_B);

    expect(project).not.toBeNull();
    expect(project?.id).toBe(PROJECT_IN_B);
  });

  it("returns null for a caller in another org", async () => {
    const project = await projectsService.findById(PROJECT_IN_B, ORG_A);

    expect(project).toBeNull();
  });
});
