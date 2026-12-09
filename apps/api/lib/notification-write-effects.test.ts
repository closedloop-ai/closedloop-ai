import { Result, Status } from "@repo/api/src/types/result";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tasks: [] as Promise<unknown>[],
  waitUntil: vi.fn(),
}));
vi.mock("@vercel/functions", () => ({ waitUntil: mocks.waitUntil }));
vi.mock("@repo/observability/log", () => ({ log: { error: vi.fn() } }));

import { scheduleNotificationWrite } from "./notification-write-effects";

afterEach(async () => {
  await Promise.all(mocks.tasks);
  mocks.tasks.length = 0;
  vi.resetAllMocks();
});

describe("notification post-commit scheduling", () => {
  it("registers work without awaiting notification completion", async () => {
    let complete: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      complete = resolve;
    });
    mocks.waitUntil.mockImplementation((task: Promise<unknown>) =>
      mocks.tasks.push(task)
    );
    const write = vi.fn(async () => {
      await pending;
      return Result.ok(undefined);
    });
    expect(scheduleNotificationWrite("org", write)).toBeUndefined();
    expect(mocks.waitUntil).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(write).toHaveBeenCalledOnce();
    complete?.();
  });

  it.each([
    () => Promise.reject(new Error("database unavailable")),
    () => {
      throw new Error("synchronous failure");
    },
    () => Promise.resolve(Result.err<void>(Status.ServiceUnavailable)),
  ])(
    "contains write failures after the origin has committed",
    async (write) => {
      mocks.waitUntil.mockImplementation((task: Promise<unknown>) =>
        mocks.tasks.push(task)
      );
      expect(() => scheduleNotificationWrite("org", write)).not.toThrow();
      await expect(Promise.all(mocks.tasks)).resolves.toEqual([undefined]);
    }
  );

  it("does not fail the originating write if waitUntil throws", async () => {
    mocks.waitUntil.mockImplementation((task: Promise<unknown>) => {
      mocks.tasks.push(task);
      throw new Error("request context unavailable");
    });
    expect(() =>
      scheduleNotificationWrite("org", () =>
        Promise.resolve(Result.ok(undefined))
      )
    ).not.toThrow();
    await expect(Promise.all(mocks.tasks)).resolves.toEqual([undefined]);
  });
});
