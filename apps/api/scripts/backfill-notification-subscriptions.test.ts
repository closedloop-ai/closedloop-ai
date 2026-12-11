import { Result, Status } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { backfillNotificationSubscriptions } from "./backfill-notification-subscriptions";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  backfill: vi.fn(),
}));
vi.mock("@repo/database", () => ({
  withDb: (
    fn: (db: { organization: { findMany: typeof mocks.findMany } }) => unknown
  ) => fn({ organization: { findMany: mocks.findMany } }),
}));
vi.mock("../app/notifications/service", () => ({
  notificationService: { backfillOwnerSubscriptions: mocks.backfill },
}));

describe("notification subscription backfill", () => {
  beforeEach(() => {
    mocks.backfill.mockResolvedValue(Result.ok(undefined));
    mocks.findMany.mockResolvedValue([]);
  });

  it("walks every organization across pages and reports exact totals", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: `org-${index}`,
    }));
    mocks.findMany
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce([{ id: "last-org" }]);
    expect(await backfillNotificationSubscriptions()).toEqual({
      completed: 101,
    });
    expect(mocks.backfill).toHaveBeenCalledTimes(101);
    expect(mocks.backfill).toHaveBeenLastCalledWith("last-org");
    expect(mocks.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ cursor: { id: "org-99" }, skip: 1 })
    );
  });

  it("does not suppress result failures", async () => {
    mocks.findMany.mockResolvedValueOnce([
      { id: "broken-org" },
      { id: "next-org" },
    ]);
    mocks.backfill.mockResolvedValueOnce(Result.err(Status.Error));
    await expect(backfillNotificationSubscriptions()).rejects.toThrow(
      "broken-org: 500"
    );
    expect(mocks.backfill).toHaveBeenCalledTimes(1);
  });

  it("does not suppress unexpected transaction failures", async () => {
    mocks.findMany.mockResolvedValueOnce([{ id: "broken-org" }]);
    const failure = new Error("transaction failure");
    mocks.backfill.mockRejectedValueOnce(failure);
    await expect(backfillNotificationSubscriptions()).rejects.toBe(failure);
  });
});
