import { GitHubInstallationStatus } from "@repo/api/src/types/github";
import { GitHubSyncSubjectKind } from "@repo/api/src/types/github-issue-sync";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: { gitHubProjectMirror: { findFirst: vi.fn() } },
}));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));

import { githubSyncConflictService } from "./conflict-service";

const org = "01900000-0000-7000-8000-000000000001";
const projectId = "01900000-0000-7000-8000-000000000002";

beforeEach(() => {
  vi.clearAllMocks();
  h.db.gitHubProjectMirror.findFirst.mockResolvedValue(null);
});

describe("project conflict source visibility", () => {
  it("reads retained remote values only through an active installation of the organization", async () => {
    expect(
      await githubSyncConflictService.read(
        org,
        GitHubSyncSubjectKind.Project,
        projectId
      )
    ).toBeNull();
    expect(h.db.gitHubProjectMirror.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: org,
          projectId,
          installation: {
            organizationId: org,
            status: GitHubInstallationStatus.Active,
          },
        },
      })
    );
  });
});
