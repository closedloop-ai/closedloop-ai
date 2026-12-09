import { GitHubInstallationStatus } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ project: vi.fn(), query: vi.fn() }));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  withDb: (fn: (db: unknown) => unknown) =>
    fn({ project: { findFirst: h.project }, $queryRaw: h.query }),
}));

import { githubProjectSourceItemsService } from "./project-source-items-service";

const org = "01900000-0000-7000-8000-000000000001";
const projectId = "01900000-0000-7000-8000-000000000002";
const artifactId = "01900000-0000-7000-8000-000000000003";
const customFieldId = "01900000-0000-7000-8000-000000000004";
const row = (index = 0) => ({
  itemId: `ITEM${index}`,
  artifactId,
  artifactSlug: "ISS-1",
  providerMetadata: {
    type: "ISSUE",
    content: { id: "I1", title: "Source issue" },
  },
  values: [
    {
      fieldId: "F1",
      customFieldId,
      providerMetadata: {
        __typename: "ProjectV2ItemFieldNumberValue",
        number: 0,
        field: { id: "F1" },
      },
    },
  ],
});
beforeEach(() => {
  vi.clearAllMocks();
  h.project.mockResolvedValue({
    id: projectId,
    githubProjectMirror: { state: "pending" },
  });
  h.query.mockResolvedValue([row()]);
});
describe("bounded Project source item values", () => {
  it("retains zero, actual native binding IDs, source metadata, and pending state", async () => {
    expect(
      await githubProjectSourceItemsService.read(org, projectId)
    ).toMatchObject({
      state: "pending",
      items: [
        {
          artifactId,
          artifactSlug: "ISS-1",
          values: [{ customFieldId, providerMetadata: { number: 0 } }],
        },
      ],
      hasMore: false,
    });
    const query = h.query.mock.calls[0][0];
    expect(query.sql).toContain("LIMIT ?");
    expect(query.values.at(-1)).toBe(51);
    expect(query.sql).toContain("installation.id=m.installation_id");
    expect(query.sql).toContain(
      "installation.organization_id=m.organization_id"
    );
    expect(query.values).toContain(GitHubInstallationStatus.ACTIVE);
    expect(query.sql).toContain("source_access_lost_at");
    expect(query.values).toContain(org);
    expect(query.values).toContain(projectId);
  });
  it("omits native identities for source-only Draft/PR/redacted items", async () => {
    h.query.mockResolvedValue([
      {
        ...row(),
        artifactId: null,
        artifactSlug: null,
        providerMetadata: { type: "DRAFT_ISSUE", content: { title: "Draft" } },
        values: [],
      },
    ]);
    const item = (await githubProjectSourceItemsService.read(org, projectId))
      ?.items[0];
    expect(item).not.toHaveProperty("artifactId");
    expect(item?.providerMetadata).toMatchObject({ type: "DRAFT_ISSUE" });
  });
  it("does not fetch retained Project payloads after source access is lost", async () => {
    h.project.mockResolvedValue(null);
    expect(
      await githubProjectSourceItemsService.read(org, projectId)
    ).toBeNull();
    expect(h.query).not.toHaveBeenCalled();
  });
  it("returns only50items and a stable continuation", async () => {
    h.query.mockResolvedValue(
      Array.from({ length: 51 }, (_, index) => row(index))
    );
    const page = await githubProjectSourceItemsService.read(
      org,
      projectId,
      "ITEM-prev"
    );
    expect(page?.items).toHaveLength(50);
    expect(page?.hasMore).toBe(true);
    expect(page?.nextItemId).toBe("ITEM49");
    const query = h.query.mock.calls[0][0];
    expect(
      query.values.filter((value: unknown) => value === "ITEM-prev")
    ).toHaveLength(2);
    expect(query.values.at(-1)).toBe(51);
  });
});
