import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SESSION_MESH_OPEN_SESSION_BACKSTOP_MS } from "../src/main/session-mesh/session-mesh-session-registry.js";
import { sessionMeshWakeNotice } from "../src/main/session-mesh/session-mesh-wake.js";
import {
  SESSION_MESH_WAKE_STREAK_MAX,
  SessionMeshWakeBudgets,
} from "../src/main/session-mesh/session-mesh-wake-budget.js";
import { deferred } from "./deferred.js";
import {
  disposeMeshHarnesses,
  identityA,
  identityB,
  type MeshIdentity,
  meshEvent,
  sessionEvent,
  sourceKeyOf,
} from "./session-mesh-runtime-cov-iss11283-harness.js";
import {
  ARMED,
  isBatchPost,
  wakeHarness,
} from "./session-mesh-wake-runtime-harness.js";

const id = (index: number) => `0199a1b2-0000-7000-8000-00000000000${index}`;
const S1 = `${sourceKeyOf(identityA)}:claude:s1`;
const S2 = `${sourceKeyOf(identityA)}:claude:s2`;
const identityC: MeshIdentity = {
  userId: "user-a",
  organizationId: "another-org",
  computeTargetId: "desktop-a",
};
const ownDirectories: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  disposeMeshHarnesses();
  for (const directory of ownDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const THREE_WAKES = [1, 2, 3].map((index) => ({
  wake: sessionMeshWakeNotice(id(index)),
}));

function folderWith(ledger: Record<string, unknown>): string {
  const directory = mkdtempSync(path.join(os.tmpdir(), "mesh-wake-ledger-"));
  ownDirectories.push(directory);
  writeFileSync(
    path.join(directory, "delivery-ledger.json"),
    JSON.stringify({ version: 1, operations: [], receipts: {}, ...ledger })
  );
  return directory;
}

async function spentSession() {
  let waiting: Record<string, string[]> = {};
  const first = wakeHarness(() => waiting);
  await first.send("SessionStart", ARMED);
  await first.send("Stop");
  await first.start();
  const answers: unknown[] = [];
  for (let index = 1; index <= SESSION_MESH_WAKE_STREAK_MAX; index += 1) {
    waiting = { "claude:s1": [id(index)] };
    await first.tick();
    answers.push(await first.hook());
    first.h.state.now += 60_000;
  }
  return {
    first,
    answers,
    wait: (next: Record<string, string[]>) => {
      waiting = next;
    },
    waiting: () => waiting,
  };
}

async function rearmedAndOffered(
  harness: ReturnType<typeof wakeHarness>,
  wait: (next: Record<string, string[]>) => void
) {
  await harness.send("SessionStart", { ...ARMED, source: "resume" });
  await harness.send("Stop");
  harness.h.state.now += 60_000;
  wait({ "claude:s1": [id(4)] });
  await harness.tick();
  return { batch: harness.lastBatch(), answer: await harness.hook() };
}

describe("ISS-14169 a spent run of wakes survives what rebuilds the session list", () => {
  it("AC-1 AC-5a keeps a spent run when Desktop switches to another org and back without restarting", async () => {
    const { first, wait, answers } = await spentSession();

    first.h.state.identity = identityC;
    await first.tick();
    first.h.state.identity = identityA;
    await first.tick();
    const offered = await rearmedAndOffered(first, wait);

    expect(answers).toEqual(THREE_WAKES);
    expect(offered).toEqual({
      batch: [["claude:s1", undefined]],
      answer: { release: true },
    });
    expect(first.h.ledger().wakeBudgets?.[S1]?.streak).toBe(3);
  });

  it("AC-1 AC-5a keeps a spent run when Desktop restarts signed in to another account and switches back", async () => {
    const { first, wait, waiting, answers } = await spentSession();
    first.runtime.stop();
    const second = wakeHarness(waiting, first.h.directory);
    second.h.state.now = first.h.state.now;
    second.h.state.identity = identityB;
    await second.start();
    await second.tick();

    second.h.state.identity = identityA;
    await second.tick();
    const offered = await rearmedAndOffered(second, wait);

    expect(answers).toEqual(THREE_WAKES);
    expect(offered).toEqual({
      batch: [["claude:s1", undefined]],
      answer: { release: true },
    });
    expect(second.h.ledger().wakeBudgets?.[S1]?.streak).toBe(3);
  });

  it("AC-1 AC-5b keeps a spent run when the session's registration throws during the restore: no 4th wake once it re-arms", async () => {
    const { first, wait, waiting, answers } = await spentSession();
    first.runtime.stop();
    const second = wakeHarness(waiting, first.h.directory);
    second.h.state.now = first.h.state.now;
    second.h.resolveWorkspace.mockImplementationOnce(() =>
      Promise.reject(new Error("git rev-parse timed out"))
    );

    await second.start();
    const restoreFailed = second.h.logs.some((line) =>
      line.includes("Session Mesh could not restore claude:s1")
    );
    const offered = await rearmedAndOffered(second, wait);

    expect(restoreFailed).toBe(true);
    expect(answers).toEqual(THREE_WAKES);
    expect(offered).toEqual({
      batch: [["claude:s1", undefined]],
      answer: { release: true },
    });
    expect(second.h.ledger().wakeBudgets?.[S1]?.streak).toBe(3);
  });

  it("AC-1 deletes a session's record when the session ends, and leaves another session's", async () => {
    const { first, answers, wait } = await spentSession();
    await first.runtime.handle(sessionEvent("SessionStart", "s2", ARMED));
    await first.runtime.handle(sessionEvent("Stop", "s2"));
    await first.runtime.whenIdle();
    wait({ "claude:s2": [id(5)] });
    await first.tick();
    const s2Woken = await first.runtime.handle(
      meshEvent("AwaitWake", { session_id: "s2" })
    );
    const beforeEnd = first.h.ledger().wakeBudgets?.[S1]?.streak;

    await first.send("SessionEnd");

    expect(answers).toEqual(THREE_WAKES);
    expect(s2Woken).toEqual({ wake: sessionMeshWakeNotice(id(5)) });
    expect(beforeEnd).toBe(3);
    expect(first.h.ledger().wakeBudgets?.[S1]).toBeUndefined();
    expect(first.h.ledger().wakeBudgets?.[S2]?.streak).toBe(1);
  });

  it("AC-1 saves an ended session's row and its record away in one write: Desktop started again from the first ledger written lists no such session", async () => {
    const { first } = await spentSession();
    const written: ReturnType<typeof first.h.ledger>[] = [];
    const deleteRecord = SessionMeshWakeBudgets.prototype.delete;
    vi.spyOn(SessionMeshWakeBudgets.prototype, "delete").mockImplementation(
      function (this: SessionMeshWakeBudgets, ...keys: string[]) {
        const wrote = deleteRecord.apply(this, keys);
        if (wrote) {
          written.push(first.h.ledger());
        }
        return wrote;
      }
    );

    await first.send("SessionEnd");
    const [afterFirstWrite] = written;
    const afterTheEvent = first.h.ledger();
    let waiting: Record<string, string[]> = {};
    const second = wakeHarness(
      () => waiting,
      folderWith({ ...afterFirstWrite })
    );
    second.h.state.now = first.h.state.now + 60_000;
    await second.start();
    waiting = { "claude:s1": [id(4)] };
    await second.tick();

    expect([second.lastBatch(), await second.hook()]).toEqual([
      [],
      { release: true },
    ]);
    expect(second.h.ledger().sessions ?? []).toEqual([]);
    expect(written).toHaveLength(1);
    expect(afterFirstWrite).toEqual(afterTheEvent);
    expect(afterFirstWrite?.sessions ?? []).toEqual([]);
    expect(afterFirstWrite?.wakeBudgets?.[S1]).toBeUndefined();
  });

  it("AC-1 takes an ended session off the list even when its record cannot be deleted", async () => {
    const { first } = await spentSession();
    vi.spyOn(SessionMeshWakeBudgets.prototype, "delete").mockImplementation(
      () => {
        throw new Error("disk full");
      }
    );
    const heartbeats = () => first.h.requests.filter(isBatchPost).length;

    await first.send("SessionEnd");
    const before = heartbeats();
    await first.tick();

    expect(heartbeats()).toBe(before);
    expect(first.h.ledger().sessions ?? []).toEqual([]);
    expect(first.h.logs).toContain(
      "Session Mesh could not save a wake budget: Error: disk full"
    );
  });

  it("AC-1 deletes a session's record when the open-session backstop ends it, and not before", async () => {
    const { first } = await spentSession();
    first.h.state.now += SESSION_MESH_OPEN_SESSION_BACKSTOP_MS - 5 * 60_000;
    await first.tick();
    const insideTheBackstop = first.h.ledger().wakeBudgets?.[S1]?.streak;

    first.h.state.now += 10 * 60_000;
    await first.tick();

    expect(insideTheBackstop).toBe(3);
    expect(first.h.ledger().wakeBudgets?.[S1]).toBeUndefined();
  });

  it("AC-1 keeps a spent run for a session still open a day after its last wake: another session's first wake then does not free a 4th", async () => {
    const { first, wait, answers } = await spentSession();
    first.h.state.now += 60 * 60_000;
    await first.send("Stop");
    first.h.state.now += 23.5 * 60 * 60_000;
    await first.runtime.handle(sessionEvent("SessionStart", "s2", ARMED));
    await first.runtime.handle(sessionEvent("Stop", "s2"));
    await first.runtime.whenIdle();
    wait({ "claude:s2": [id(5)] });
    await first.tick();
    const s2Woken = await first.runtime.handle(
      meshEvent("AwaitWake", { session_id: "s2" })
    );

    first.h.state.now += 60_000;
    wait({ "claude:s1": [id(4)] });
    await first.tick();

    expect(answers).toEqual(THREE_WAKES);
    expect(s2Woken).toEqual({ wake: sessionMeshWakeNotice(id(5)) });
    expect([
      first.lastBatch().find(([agentId]) => agentId === "claude:s1"),
      await first.hook(),
    ]).toEqual([["claude:s1", undefined], { release: true }]);
    expect(first.h.ledger().wakeBudgets?.[S1]?.streak).toBe(3);
  });
});

describe("ISS-14169 a tick whose account changed while its restore ran", () => {
  it("AC-1 keeps a session listed under the account it switched to while a restore for the previous account was still registering", async () => {
    const harness = wakeHarness();
    await harness.send("SessionStart", ARMED);
    await harness.send("Stop");
    await harness.start();
    harness.h.state.identity = null;
    await harness.tick();
    harness.h.state.identity = identityA;
    const held = deferred();
    harness.h.resolveWorkspace.mockImplementationOnce(async () => {
      await held.promise;
      return {
        repository: "github.com/org/repo",
        revision: "rev-1",
        paths: [],
        symbols: [],
      };
    });
    const listedS2 = () =>
      (harness.h.ledger().sessions ?? []).some(
        (row) => row.agentId === "claude:s2"
      );

    await vi.advanceTimersByTimeAsync(5000);
    harness.h.state.identity = identityB;
    await harness.runtime.handle(sessionEvent("SessionStart", "s2", ARMED));
    await harness.runtime.handle(sessionEvent("Stop", "s2"));
    for (let turn = 0; turn < 50 && !listedS2(); turn += 1) {
      await vi.advanceTimersByTimeAsync(0);
    }
    if (!listedS2()) {
      throw new Error("claude:s2 was never listed under account B");
    }
    held.resolve();
    await harness.runtime.whenIdle();
    await harness.tick();

    expect(harness.lastBatch()).toContainEqual(["claude:s2", true]);
  });
});

describe("ISS-14169 a ledger the build before wrote", () => {
  const savedRow = {
    agentId: "claude:s1",
    sessionId: "s1",
    harness: "claude",
    sourceKey: sourceKeyOf(identityA),
    cwd: "/repo",
    touched: 900_000,
    wakeArmed: true,
    betweenTurns: true,
  };

  it("AC-3 AC-5c moves a saved run kept on the session's row into the record, and wakes it no more", async () => {
    const lastWakeAt = 950_000;
    const directory = folderWith({
      sessions: [
        { ...savedRow, wakeStreak: 3, lastWakeAt, lastWokenMessageId: id(3) },
      ],
    });
    let waiting: Record<string, string[]> = {};
    const harness = wakeHarness(() => waiting, directory);
    harness.h.state.now = lastWakeAt + 120_000;

    await harness.start();
    waiting = { "claude:s1": [id(4)] };
    await harness.tick();

    expect([harness.lastBatch(), await harness.hook()]).toEqual([
      [["claude:s1", undefined]],
      { release: true },
    ]);
    expect(harness.h.ledger().wakeBudgets?.[S1]).toEqual({
      streak: 3,
      lastWakeAt,
      lastWokenMessageId: id(3),
    });
    expect(harness.h.ledger().sessions).toEqual([
      expect.not.objectContaining({ wakeStreak: expect.anything() }),
    ]);
  });

  it("AC-3 AC-5c reads a ledger with no record and no saved run as a fresh budget, and wakes the restored session", async () => {
    const directory = folderWith({ sessions: [savedRow] });
    let waiting: Record<string, string[]> = {};
    const harness = wakeHarness(() => waiting, directory);

    await harness.start();
    waiting = { "claude:s1": [id(1)] };
    await harness.tick();

    expect(harness.lastBatch()).toEqual([["claude:s1", true]]);
    expect(await harness.hook()).toEqual({
      wake: sessionMeshWakeNotice(id(1)),
    });
    expect(harness.h.ledger().wakeBudgets?.[S1]).toEqual({
      streak: 1,
      lastWakeAt: harness.h.state.now,
      lastWokenMessageId: id(1),
    });
  });

  it("AC-3 reads the record the ledger holds when Desktop starts, and wakes the spent session no more", async () => {
    const directory = folderWith({
      sessions: [savedRow],
      wakeBudgets: {
        [S1]: { streak: 3, lastWakeAt: 950_000, lastWokenMessageId: id(3) },
      },
    });
    let waiting: Record<string, string[]> = {};
    const harness = wakeHarness(() => waiting, directory);
    harness.h.state.now = 950_000 + 120_000;

    await harness.start();
    waiting = { "claude:s1": [id(4)] };
    await harness.tick();

    expect([harness.lastBatch(), await harness.hook()]).toEqual([
      [["claude:s1", undefined]],
      { release: true },
    ]);
  });
});
