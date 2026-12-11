import { afterEach, describe, expect, it, vi } from "vitest";
import { raceDeadline, unloadWaiter } from "../commands/unload-waiter";

const NAME = "doc-a";
const OTHER = "doc-b";

afterEach(() => {
  vi.useRealTimers();
});

describe("unloadWaiter", () => {
  it("registers one resolver per waiter under the document name", () => {
    const waiters = new Map<string, Set<() => void>>();
    unloadWaiter(waiters, NAME);
    unloadWaiter(waiters, NAME);
    unloadWaiter(waiters, OTHER);

    expect(waiters.get(NAME)?.size).toBe(2);
    expect(waiters.get(OTHER)?.size).toBe(1);
  });

  it("settles its promise when a registered resolver runs", async () => {
    const waiters = new Map<string, Set<() => void>>();
    const { promise } = unloadWaiter(waiters, NAME);
    for (const resolve of waiters.get(NAME) ?? []) {
      resolve();
    }

    await expect(promise).resolves.toBeUndefined();
  });

  it("cancel keeps the entry while another waiter for the name remains", () => {
    const waiters = new Map<string, Set<() => void>>();
    const first = unloadWaiter(waiters, NAME);
    unloadWaiter(waiters, NAME);

    first.cancel();

    expect(waiters.get(NAME)?.size).toBe(1);
  });

  it("cancel of the last waiter deletes the name's entry", () => {
    const waiters = new Map<string, Set<() => void>>();
    const { cancel } = unloadWaiter(waiters, NAME);

    cancel();

    expect(waiters.has(NAME)).toBe(false);
  });

  it("cancel leaves a replacement set for the same name in place", () => {
    const waiters = new Map<string, Set<() => void>>();
    const { cancel } = unloadWaiter(waiters, NAME);
    const replacement = new Set<() => void>();
    waiters.set(NAME, replacement);

    cancel();

    expect(waiters.get(NAME)).toBe(replacement);
  });
});

describe("raceDeadline", () => {
  it("is true and never cancels when the unload settles first", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();

    const won = raceDeadline(Promise.resolve(), 1000, cancel);
    await expect(won).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(1000);

    expect(cancel).not.toHaveBeenCalled();
  });

  it("is false and cancels the waiter once the deadline passes", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const never = new Promise<void>(() => undefined);

    const won = raceDeadline(never, 1000, cancel);
    await vi.advanceTimersByTimeAsync(999);
    expect(cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    await expect(won).resolves.toBe(false);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
