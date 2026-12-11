import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));
vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: vi.fn() },
}));

import { orgInventoryWhere } from "../org-population-reads";

describe("orgInventoryWhere — tombstone scoping (FEA-4086)", () => {
  it("filters uninstalled (tombstoned) rows out of the org inventory read", () => {
    const where = orgInventoryWhere("org-1", {});
    expect(where).toMatchObject({
      organizationId: "org-1",
      uninstalledAt: null,
    });
  });

  it("keeps the tombstone predicate alongside the kind + search facets", () => {
    const where = orgInventoryWhere("org-2", {
      kinds: ["plugin"],
      search: "pack",
    });
    expect(where.organizationId).toBe("org-2");
    expect(where.uninstalledAt).toBeNull();
    expect(where.componentKind).toEqual({ in: ["plugin"] });
    expect(Array.isArray(where.OR)).toBe(true);
  });

  it("still emits the tombstone predicate on a bare unfiltered read", () => {
    const where = orgInventoryWhere("org-3", {});
    expect(Object.keys(where)).toContain("uninstalledAt");
    expect(where.uninstalledAt).toBeNull();
    expect(where.componentKind).toBeUndefined();
    expect(where.OR).toBeUndefined();
  });
});
