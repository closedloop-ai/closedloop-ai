import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubIssueSyncConfig: { findFirst: vi.fn(), updateMany: vi.fn() },
  },
  run: vi.fn(),
}));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  withDb: (fn: (db: typeof h.db) => unknown) => fn(h.db),
}));
vi.mock("./worker", () => ({ githubIssueSyncWorker: { run: h.run } }));

import { githubIssueSyncRecoveryService } from "./recovery-service";

const first = "01900000-0000-7000-8000-000000000001";
const second = "01900000-0000-7000-8000-000000000002";

beforeEach(() => {
  vi.clearAllMocks();
  h.db.gitHubIssueSyncConfig.updateMany.mockResolvedValue({ count: 1 });
});

describe("issue sync recovery rotation", () => {
  it("starts from the least recently recovered organization and stamps it before running", async () => {
    h.db.gitHubIssueSyncConfig.findFirst
      .mockResolvedValueOnce({ organizationId: second })
      .mockResolvedValueOnce({ organizationId: first })
      .mockResolvedValueOnce(null);
    h.run.mockResolvedValue(undefined);
    const result = await githubIssueSyncRecoveryService.run(
      Date.now() + 60_000
    );
    expect(result).toEqual({ organizations: 2 });
    expect(h.run.mock.calls.map(([org]) => org)).toEqual([second, first]);
    expect(h.db.gitHubIssueSyncConfig.findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { enabled: true },
        orderBy: [
          { lastRecoveryAt: { sort: "asc", nulls: "first" } },
          { organizationId: "asc" },
        ],
      })
    );
    expect(h.db.gitHubIssueSyncConfig.findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { enabled: true, organizationId: { notIn: [second] } },
      })
    );
    expect(
      h.db.gitHubIssueSyncConfig.updateMany.mock.invocationCallOrder[0]
    ).toBeLessThan(h.run.mock.invocationCallOrder[0] ?? 0);
    expect(h.db.gitHubIssueSyncConfig.updateMany).toHaveBeenCalledWith({
      where: { organizationId: second },
      data: { lastRecoveryAt: expect.any(Date) },
    });
  });
});
