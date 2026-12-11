import { describe, expect, it, vi } from "vitest";
import { settleAll } from "./test-helpers/settle-all";

const DESCRIPTION = "teardown failed";

describe("settleAll", () => {
  it("runs the steps in order when all succeed", async () => {
    const order: number[] = [];
    const record = (step: number) => () => {
      order.push(step);
      return Promise.resolve();
    };
    await settleAll([record(1), record(2), record(3)], DESCRIPTION);
    expect(order).toEqual([1, 2, 3]);
  });

  it("runs every later step even though an earlier one rejected", async () => {
    const later = vi.fn().mockResolvedValue(undefined);
    const last = vi.fn().mockResolvedValue(undefined);
    await expect(
      settleAll(
        [() => Promise.reject(new Error("first")), later, last],
        DESCRIPTION
      )
    ).rejects.toThrow("first");
    expect(later).toHaveBeenCalledTimes(1);
    expect(last).toHaveBeenCalledTimes(1);
  });

  it("rethrows a lone failure unchanged so its type and stack survive", async () => {
    const failure = new TypeError("only");
    await expect(
      settleAll(
        [() => Promise.reject(failure), () => Promise.resolve()],
        DESCRIPTION
      )
    ).rejects.toBe(failure);
  });

  it("preserves BOTH causes when the work and the cleanup reject", async () => {
    const work = new Error("delete failed");
    const cleanup = new Error("disconnect failed");
    const raised = await settleAll(
      [() => Promise.reject(work), () => Promise.reject(cleanup)],
      DESCRIPTION
    ).catch((error: unknown) => error);

    expect(raised).toBeInstanceOf(AggregateError);
    expect((raised as AggregateError).errors).toEqual([work, cleanup]);
    expect((raised as AggregateError).message).toBe(DESCRIPTION);
  });

  it("resolves when there are no steps", async () => {
    await expect(settleAll([], DESCRIPTION)).resolves.toBeUndefined();
  });
});
