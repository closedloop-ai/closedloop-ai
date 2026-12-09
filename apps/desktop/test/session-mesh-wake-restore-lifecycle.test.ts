import { afterEach, describe, expect, it, vi } from "vitest";
import { deferred } from "./deferred.js";
import {
  disposeMeshHarnesses,
  identityA,
  sessionEvent,
  sourceKeyOf,
} from "./session-mesh-runtime-cov-iss11283-harness.js";
import {
  ARMED,
  idleSession,
  wakeHarness,
} from "./session-mesh-wake-runtime-harness.js";

const id = (index: number) => `0199a1b2-0000-7000-8000-00000000000${index}`;
const S1 = `${sourceKeyOf(identityA)}:claude:s1`;

afterEach(() => {
  vi.useRealTimers();
  disposeMeshHarnesses();
});

async function spentSession() {
  let waiting: Record<string, string[]> = {};
  const first = await idleSession(() => waiting);
  for (let index = 1; index <= 3; index += 1) {
    waiting = { "claude:s1": [id(index)] };
    await first.tick();
    await first.hook();
    first.h.state.now += 60_000;
  }
  return { first, waiting: () => waiting };
}

describe("ISS-14107 a saved run of wakes across the restore's lifecycle", () => {
  it("keeps the saved sessions when Desktop stops while the restore is still registering them", async () => {
    const { first, waiting } = await spentSession();
    first.runtime.stop();
    const second = wakeHarness(waiting, first.h.directory);
    second.h.state.now = first.h.state.now;
    const held = deferred();
    second.h.resolveWorkspace.mockImplementationOnce(async () => {
      await held.promise;
      return {
        repository: "github.com/org/repo",
        revision: "rev-1",
        paths: [],
        symbols: [],
      };
    });

    second.runtime.start();
    await vi.advanceTimersByTimeAsync(0);
    second.runtime.stop();
    held.resolve();
    await second.runtime.whenIdle();

    expect(second.h.ledger().sessions).toEqual([
      expect.objectContaining({ agentId: "claude:s1", wakeArmed: true }),
    ]);
    expect(second.h.ledger().wakeBudgets?.[S1]?.streak).toBe(3);
  });

  it("keeps the saved sessions when Desktop signs out while the restore is still registering them", async () => {
    const { first, waiting } = await spentSession();
    first.runtime.stop();
    const second = wakeHarness(waiting, first.h.directory);
    second.h.state.now = first.h.state.now;
    const identity = second.h.state.identity;
    const held = deferred();
    second.h.resolveWorkspace.mockImplementationOnce(async () => {
      await held.promise;
      return {
        repository: "github.com/org/repo",
        revision: "rev-1",
        paths: [],
        symbols: [],
      };
    });

    second.runtime.start();
    await vi.advanceTimersByTimeAsync(0);
    second.h.state.identity = null;
    held.resolve();
    await second.runtime.whenIdle();
    second.h.state.identity = identity;
    await second.tick();

    expect(second.lastBatch()).toEqual([["claude:s1", undefined]]);
    expect(second.h.ledger().sessions).toEqual([
      expect.objectContaining({ agentId: "claude:s1", wakeArmed: true }),
    ]);
    expect(second.h.ledger().wakeBudgets?.[S1]?.streak).toBe(3);
  });

  it("keeps the saved sessions when Desktop signs out and back in while the restore is still registering them", async () => {
    const { first, waiting } = await spentSession();
    first.runtime.stop();
    const second = wakeHarness(waiting, first.h.directory);
    second.h.state.now = first.h.state.now;
    const identity = second.h.state.identity;
    let signedOutReads = 0;
    Object.defineProperty(second.h.state, "identity", {
      configurable: true,
      get: () => {
        signedOutReads -= 1;
        return signedOutReads < 0 ? identity : null;
      },
    });
    const held = deferred();
    second.h.resolveWorkspace.mockImplementationOnce(async () => {
      await held.promise;
      return {
        repository: "github.com/org/repo",
        revision: "rev-1",
        paths: [],
        symbols: [],
      };
    });

    second.runtime.start();
    await vi.advanceTimersByTimeAsync(0);
    signedOutReads = 1;
    held.resolve();
    await second.runtime.whenIdle();

    expect(second.h.ledger().sessions).toEqual([
      expect.objectContaining({ agentId: "claude:s1" }),
    ]);
    expect(second.h.ledger().wakeBudgets?.[S1]?.streak).toBe(3);
    await second.tick();
    expect(second.lastBatch()).toEqual([["claude:s1", undefined]]);
  });

  it("wakes no session its hooks armed before a restore that a sign-out and back in skipped", async () => {
    const { first, waiting } = await spentSession();
    await first.runtime.handle(sessionEvent("SessionStart", "s2", ARMED));
    await first.tick();
    first.runtime.stop();
    const second = wakeHarness(waiting, first.h.directory);
    second.h.state.now = first.h.state.now;
    await second.send("SessionStart", ARMED);
    await second.send("Stop");
    const identity = second.h.state.identity;
    let signedOutReads = 0;
    Object.defineProperty(second.h.state, "identity", {
      configurable: true,
      get: () => {
        signedOutReads -= 1;
        return signedOutReads < 0 ? identity : null;
      },
    });
    const held = deferred();
    second.h.resolveWorkspace.mockImplementationOnce(async () => {
      await held.promise;
      return {
        repository: "github.com/org/repo",
        revision: "rev-1",
        paths: [],
        symbols: [],
      };
    });

    second.runtime.start();
    await vi.advanceTimersByTimeAsync(0);
    signedOutReads = 1;
    held.resolve();
    await second.runtime.whenIdle();
    await second.hook();
    const afterSkippedRestore = second.h.ledger().sessions;
    await second.tick();
    await second.hook();

    const s1 = expect.objectContaining({ agentId: "claude:s1" });
    const s2 = expect.objectContaining({ agentId: "claude:s2" });
    expect([afterSkippedRestore, second.h.ledger().sessions]).toEqual([
      [s1, s2],
      [s1, s2],
    ]);
    expect(second.h.ledger().wakeBudgets?.[S1]?.streak).toBe(3);
  });

  it("restores the saved run when Desktop signs out and back in without restarting", async () => {
    const { first } = await spentSession();
    const identity = first.h.state.identity;

    first.h.state.identity = null;
    await first.tick();
    first.h.state.identity = identity;
    await first.tick();

    expect(first.lastBatch()).toEqual([["claude:s1", undefined]]);
    expect(first.h.ledger().sessions).toEqual([
      expect.objectContaining({ agentId: "claude:s1" }),
    ]);
    expect(first.h.ledger().wakeBudgets?.[S1]?.streak).toBe(3);
  });
});
