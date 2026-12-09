import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { GitHubInstallationStatus } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  withDb: (fn: (db: { $queryRaw: typeof h.query }) => unknown) =>
    fn({ $queryRaw: h.query }),
}));

import { githubProjectSourceService } from "./project-source-service";

const org = "01900000-0000-7000-8000-000000000001";
const projectId = "01900000-0000-7000-8000-000000000002";
const source = {
  host: "github.com",
  nodeId: "P1",
  projectId,
  ownerId: "O1",
  url: "https://github.com/orgs/closedloop-ai/projects/1",
  state: GitHubIssueSyncState.Current,
};
beforeEach(() => vi.clearAllMocks());
describe("bounded Project source reads", () => {
  it("scopes facts by organization, native Project, and active connection in the database", async () => {
    h.query.mockResolvedValue([]);
    expect(await githubProjectSourceService.read(org, projectId)).toBeNull();
    const [sql, ...values] = h.query.mock.calls[0];
    expect(sql.join("?")).toContain("i.id=m.installation_id");
    expect(sql.join("?")).toContain("i.organization_id=m.organization_id");
    expect(sql.join("?")).toContain("m.organization_id=");
    expect(values).toContain(org);
    expect(values).toContain(projectId);
    expect(values).toContain("ACTIVE");
  });
  it("retains full readme and field facts while paging definitions without Project items", async () => {
    const fields = Array.from({ length: 51 }, (_, index) => ({
      id: `F${String(index).padStart(3, "0")}`,
      name: `Field ${index}`,
      dataType: "TEXT",
      description: "Provider definition",
    }));
    h.query
      .mockResolvedValueOnce([
        {
          project: source,
          facts: {
            readme: "# Complete original readme",
            title: "Delivery",
            owner: { id: "O1", login: "closedloop-ai" },
          },
          fields,
        },
      ])
      .mockResolvedValueOnce([]);
    const page = await githubProjectSourceService.read(org, projectId, "F100");
    expect(page?.fields).toHaveLength(50);
    expect(page?.nextFieldId).toBe("F049");
    expect(page?.hasMore).toBe(true);
    expect(page?.facts.readme).toBe("# Complete original readme");
    const [sql, ...values] = h.query.mock.calls[0];
    const query = sql.join("?");
    expect(query).toContain("m.source - 'items' - 'fields' - 'repositoryIds'");
    expect(query).toContain("LIMIT ?");
    expect(values).toEqual([
      "F100",
      "F100",
      51,
      GitHubInstallationStatus.ACTIVE,
      org,
      projectId,
    ]);
  });
  it("rejects malformed stored facts rather than fabricating metadata", async () => {
    h.query.mockResolvedValue([
      { project: { ...source, nodeId: "" }, facts: {}, fields: [] },
    ]);
    await expect(
      githubProjectSourceService.read(org, projectId)
    ).rejects.toThrow();
  });
});
