import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { sessionMeshPresenceValidator } from "@repo/api/src/types/session-mesh";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readLedger } from "../src/main/session-mesh/session-mesh-delivery-ledger.js";
import {
  SESSION_MESH_OPEN_SESSION_BACKSTOP_MS,
  type SessionMeshLiveSession,
} from "../src/main/session-mesh/session-mesh-session-registry.js";
import {
  SessionMeshWake,
  sessionMeshWakeNotice,
} from "../src/main/session-mesh/session-mesh-wake.js";
import {
  SESSION_MESH_WAKE_FLOOR_MS,
  SESSION_MESH_WAKE_STREAK_MAX,
  type SessionMeshWakeBudget,
} from "../src/main/session-mesh/session-mesh-wake-budget.js";

const KEY = "source:claude:s1";
const OTHER = "source:claude:s2";
const QUARANTINED = /^delivery-ledger\.json\.corrupt-/;
const CODEX = "source:codex:t1";
const id = (index: number) =>
  `0199a1b2-0000-7000-8000-${String(index).padStart(12, "0")}`;

let now: number;
let directory: string;
let ledger: { wakeBudgets?: Record<string, SessionMeshWakeBudget> };
let logs: string[];
let failWrites: boolean;
let writes: number;

beforeEach(() => {
  now = 1_000_000;
  directory = mkdtempSync(path.join(os.tmpdir(), "mesh-wake-wiring-"));
  ledger = {};
  logs = [];
  failWrites = false;
  writes = 0;
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function wakeWith(
  codex: ConstructorParameters<typeof SessionMeshWake>[0]["codex"] = null
) {
  return new SessionMeshWake({
    now: () => now,
    isEnabled: () => true,
    directory,
    codex,
    log: (line) => logs.push(line),
    ledger,
    persist: () => {
      if (failWrites) {
        throw new Error("disk full");
      }
      writes += 1;
    },
  });
}

function codexDaemon(state: { beforeAsking?: () => void; started: number }) {
  return {
    isLoaded: () => Promise.resolve(true),
    send: (input: { stillWanted?: () => boolean }) => {
      state.beforeAsking?.();
      const starts = input.stillWanted?.() === true;
      state.started += starts ? 1 : 0;
      return Promise.resolve(starts);
    },
  };
}

async function armedCodex(state: Parameters<typeof codexDaemon>[0]) {
  const wake = wakeWith(codexDaemon(state));
  wake.observe(CODEX, {
    harness: "codex",
    hookType: "Stop",
    data: { session_id: "t1", cwd: "/repo" },
  });
  await wake.settled();
  return wake;
}

describe("ISS-14169 a wake is counted only through the record", () => {
  it("AC-1 answers the Claude hook only after the record allows and saves the wake", () => {
    const wake = wakeWith();
    wake.arm(KEY, "s1");

    wake.offer(KEY, [id(1)]);
    const writesBeforeAnswer = writes;
    const answer = wake.take(KEY);

    expect([writesBeforeAnswer, writes]).toEqual([0, 1]);
    expect(answer).toEqual({ wake: sessionMeshWakeNotice(id(1)) });
    expect(ledger.wakeBudgets?.[KEY]).toEqual({
      streak: 1,
      lastWakeAt: now,
      lastWokenMessageId: id(1),
    });
  });

  it("AC-1 answers the Claude hook with nothing when the record no longer allows the wake by the time the hook asks", () => {
    const wake = wakeWith();
    wake.arm(KEY, "s1");
    wake.offer(KEY, [id(1)]);

    ledger.wakeBudgets = {
      [KEY]: { streak: SESSION_MESH_WAKE_STREAK_MAX, lastWakeAt: now },
    };

    expect(wake.take(KEY)).toEqual({ release: true });
    expect(ledger.wakeBudgets[KEY]?.streak).toBe(3);
  });

  it("AC-1 starts no Codex turn when the record no longer allows the wake by the time the daemon asks", async () => {
    const state = {
      started: 0,
      beforeAsking: () => {
        ledger.wakeBudgets = {
          [CODEX]: { streak: SESSION_MESH_WAKE_STREAK_MAX, lastWakeAt: now },
        };
      },
    };
    const wake = await armedCodex(state);

    expect(wake.offer(CODEX, [id(1)])).toBe(true);
    await wake.settled();

    expect(state.started).toBe(0);
    expect(ledger.wakeBudgets?.[CODEX]?.streak).toBe(3);
  });

  it("AC-1 saves a Codex wake before the daemon starts its turn", async () => {
    let savedWhenTurnStarts: unknown;
    const wake = wakeWith({
      isLoaded: () => Promise.resolve(true),
      send: ({ stillWanted }) => {
        const starts = stillWanted?.() === true;
        savedWhenTurnStarts = starts
          ? { ...ledger.wakeBudgets?.[CODEX] }
          : null;
        return Promise.resolve(starts);
      },
    });
    wake.observe(CODEX, {
      harness: "codex",
      hookType: "Stop",
      data: { session_id: "t1", cwd: "/repo" },
    });
    await wake.settled();

    expect(wake.offer(CODEX, [id(1)])).toBe(true);
    await wake.settled();

    expect(savedWhenTurnStarts).toEqual({
      streak: 1,
      lastWakeAt: now,
      lastWokenMessageId: id(1),
    });
    expect(writes).toBe(1);
  });
});

describe("ISS-14169 a ledger that cannot be written wakes nothing", () => {
  it("AC-1 answers the Claude hook with nothing when the wake cannot be saved, and keeps it counted for this run", () => {
    const wake = wakeWith();
    wake.arm(KEY, "s1");
    wake.offer(KEY, [id(1)]);
    failWrites = true;

    const answer = wake.take(KEY);
    failWrites = false;
    now += SESSION_MESH_WAKE_FLOOR_MS - 1;

    expect(answer).toEqual({ release: true });
    expect(logs).toEqual([
      "Session Mesh could not save a wake budget: Error: disk full",
    ]);
    expect(ledger.wakeBudgets?.[KEY]?.streak).toBe(1);
    expect(wake.offer(KEY, [id(2)])).toBe(false);
  });

  it("AC-1 starts no Codex turn when the wake cannot be saved", async () => {
    const state = { started: 0 };
    const wake = await armedCodex(state);
    failWrites = true;

    expect(wake.offer(CODEX, [id(1)])).toBe(true);
    await wake.settled();

    expect(state.started).toBe(0);
    expect(logs).toEqual([
      "Session Mesh could not save a wake budget: Error: disk full",
    ]);
  });
});

describe("ISS-14169 the user's prompt resets the record", () => {
  const spent = () => ({
    streak: SESSION_MESH_WAKE_STREAK_MAX,
    lastWakeAt: now - SESSION_MESH_WAKE_FLOOR_MS,
    lastWokenMessageId: id(3),
  });

  it("AC-1 resets a spent run on its user's prompt when the session has no watch, and keeps the record", () => {
    ledger.wakeBudgets = { [KEY]: spent(), [OTHER]: spent() };
    const wake = wakeWith();

    wake.userPrompted(KEY, "carry on");
    wake.arm(KEY, "s1");

    expect(ledger.wakeBudgets[KEY]).toEqual({ ...spent(), streak: 0 });
    expect(ledger.wakeBudgets[OTHER]).toEqual(spent());
    expect(wake.isWakeable(KEY)).toBe(true);
    expect(writes).toBe(1);
  });

  it("AC-1 resets a spent run on its user's prompt when the session is watched", () => {
    ledger.wakeBudgets = { [KEY]: spent(), [OTHER]: spent() };
    const wake = wakeWith();
    wake.arm(KEY, "s1");
    wake.arm(OTHER, "s2");
    const before = wake.isWakeable(KEY);

    wake.userPrompted(KEY, "carry on");

    expect([before, wake.isWakeable(KEY)]).toEqual([false, true]);
    expect([wake.isWakeable(OTHER), ledger.wakeBudgets[OTHER]]).toEqual([
      false,
      spent(),
    ]);
  });

  it("AC-1 resets nothing for the woken turn's own prompt, watched or not, or for a prompt it cannot read", () => {
    ledger.wakeBudgets = { [KEY]: spent() };
    const wake = wakeWith();

    wake.userPrompted(KEY, `Stop hook: ${sessionMeshWakeNotice(id(3))}`);
    wake.arm(KEY, "s1");
    wake.userPrompted(KEY, sessionMeshWakeNotice(id(3)));
    wake.userPrompted(KEY, undefined);

    expect(ledger.wakeBudgets[KEY]?.streak).toBe(3);
    expect(writes).toBe(0);
  });
});

describe("ISS-14169 a prompt that carries more than one wake notice", () => {
  it("AC-1 resets nothing when the woken message is named by either notice in the prompt, and resets when no notice names it", () => {
    ledger.wakeBudgets = {
      [KEY]: {
        streak: SESSION_MESH_WAKE_STREAK_MAX,
        lastWakeAt: now - SESSION_MESH_WAKE_FLOOR_MS,
        lastWokenMessageId: id(3),
      },
    };
    const wake = wakeWith();
    wake.arm(KEY, "s1");

    wake.userPrompted(
      KEY,
      `${sessionMeshWakeNotice(id(2))}\n${sessionMeshWakeNotice(id(3))}`
    );
    const afterTwoNotices = ledger.wakeBudgets[KEY]?.streak;
    wake.userPrompted(
      KEY,
      `${sessionMeshWakeNotice(id(3))}\n${sessionMeshWakeNotice(id(2))}`
    );
    const afterSwappedNotices = ledger.wakeBudgets[KEY]?.streak;
    wake.userPrompted(
      KEY,
      `${sessionMeshWakeNotice(id(1))}\n${sessionMeshWakeNotice(id(2))}`
    );

    expect([afterTwoNotices, afterSwappedNotices]).toEqual([3, 3]);
    expect(ledger.wakeBudgets[KEY]?.streak).toBe(0);
  });
});

describe("ISS-14169 only the session's end deletes the record", () => {
  it("AC-1 keeps the record when the watch is unlisted, the runtime stops or signs out, or the user prompts, and deletes it when the session ends", () => {
    const other = { streak: 2, lastWakeAt: now - 1 };
    ledger.wakeBudgets = { [OTHER]: { ...other } };
    const wake = wakeWith();
    wake.arm(KEY, "s1");
    wake.offer(KEY, [id(1)]);
    wake.take(KEY);
    const kept: boolean[] = [];

    wake.prune(() => false);
    kept.push(ledger.wakeBudgets?.[KEY] !== undefined);
    wake.arm(KEY, "s1");
    wake.clear();
    kept.push(ledger.wakeBudgets?.[KEY] !== undefined);
    wake.userPrompted(KEY, "carry on");
    kept.push(ledger.wakeBudgets?.[KEY] !== undefined);
    wake.end(KEY);

    expect(kept).toEqual([true, true, true]);
    expect(ledger.wakeBudgets?.[KEY]).toBeUndefined();
    expect(ledger.wakeBudgets?.[OTHER]).toEqual(other);
  });

  it("AC-1 forgets the session's watch and its record when it ends even if the ledger cannot be written", () => {
    const wake = wakeWith();
    wake.arm(KEY, "s1");
    wake.offer(KEY, [id(1)]);
    wake.take(KEY);
    failWrites = true;

    wake.end(KEY);

    expect(wake.isArmed(KEY)).toBe(false);
    expect(ledger.wakeBudgets?.[KEY]).toBeUndefined();
    expect(logs).toEqual([
      "Session Mesh could not save a wake budget: Error: disk full",
    ]);
  });
});

describe("ISS-14169 the open-session backstop ends a session's run, and only its own source's", () => {
  const DAY = SESSION_MESH_OPEN_SESSION_BACKSTOP_MS;
  const OTHER_SOURCE = "another-source:claude:s3";
  const record = () => ({ streak: 3, lastWakeAt: now - 2 * DAY });
  const live = (
    sourceKey: string,
    touched: number
  ): SessionMeshLiveSession => ({
    presence: sessionMeshPresenceValidator.parse({
      agentId: "claude:x",
      harness: "claude",
      workspace: { repository: "github.com/org/repo", revision: "rev-1" },
      context: {},
    }),
    sourceKey,
    touched,
    cwd: "/repo",
  });

  it("AC-1 deletes the record of a listed session the backstop is about to end, and keeps one touched inside it however long ago it was woken, and this account's when another account's session is the one ending", () => {
    const SAME_ID = "source:claude:s5";
    ledger.wakeBudgets = {
      [KEY]: record(),
      [OTHER]: record(),
      [SAME_ID]: record(),
    };
    const wake = wakeWith();

    wake.beforeHeartbeat(
      "source",
      new Map([
        ["claude:s1", live("source", now - DAY - 1)],
        ["claude:s2", live("source", now - DAY)],
        ["claude:s5", live("another-source", now - DAY - 1)],
      ])
    );

    expect(ledger.wakeBudgets[KEY]).toBeUndefined();
    expect(ledger.wakeBudgets[OTHER]).toEqual(record());
    expect(ledger.wakeBudgets[SAME_ID]).toEqual(record());
  });

  it("AC-1 writes the ledger once when the backstop ends several sessions in one heartbeat, and once when it ended several while Desktop was away", () => {
    const keys = [KEY, OTHER, "source:claude:s6"];
    ledger.wakeBudgets = Object.fromEntries(keys.map((key) => [key, record()]));
    const wake = wakeWith();
    for (const key of keys) {
      wake.arm(key, key.slice("source:claude:".length));
    }
    const ended = keys.map((key) => key.slice("source:".length));

    wake.beforeHeartbeat(
      "source",
      new Map(ended.map((agentId) => [agentId, live("source", now - DAY - 1)]))
    );
    const afterHeartbeat = [writes, keys.some((key) => wake.isArmed(key))];
    ledger.wakeBudgets = Object.fromEntries(keys.map((key) => [key, record()]));
    wake.restore(
      "source",
      ended.map((agentId) => ({
        agentId,
        sessionId: agentId.slice("claude:".length),
        sourceKey: "source",
        cwd: "/repo",
        touched: now - DAY - 1,
      })),
      new Map()
    );

    expect(afterHeartbeat).toEqual([1, false]);
    expect([writes, ledger.wakeBudgets]).toEqual([2, {}]);
  });

  it("AC-1 wakes a spent session no 4th time when the backstop ends it and a hook lists it again before the next heartbeat", () => {
    const wake = wakeWith();
    wake.arm(KEY, "s1");
    for (const index of [1, 2, 3]) {
      now += SESSION_MESH_WAKE_FLOOR_MS;
      wake.offer(KEY, [id(index)]);
      wake.take(KEY);
    }
    const touched = now;
    now += DAY + 1;

    wake.beforeHeartbeat(
      "source",
      new Map([["claude:s1", live("source", touched)]])
    );
    const relisted = new Map([["claude:s1", live("source", now)]]);
    wake.beforeHeartbeat("source", relisted);

    expect([wake.isArmed(KEY), wake.isWakeable(KEY)]).toEqual([false, false]);
    expect(wake.offer(KEY, [id(4)])).toBe(false);
    expect(wake.take(KEY)).toEqual({ release: true });
  });

  it("AC-1 deletes the record of a saved session the backstop ended while Desktop was away, and keeps a failed restore's, a listed session's and another account's, even for the same session ID", () => {
    const LISTED = "source:claude:s4";
    const SAME_ID = "source:claude:s5";
    ledger.wakeBudgets = {
      [KEY]: record(),
      [OTHER]: record(),
      [OTHER_SOURCE]: record(),
      [LISTED]: record(),
      [SAME_ID]: record(),
    };
    const wake = wakeWith();
    const row = (agentId: string, sourceKey: string, touched: number) => ({
      agentId,
      sessionId: agentId.slice("claude:".length),
      sourceKey,
      cwd: "/repo",
      touched,
      wakeArmed: true,
    });

    wake.restore(
      "source",
      [
        row("claude:s1", "source", now - DAY - 1),
        row("claude:s2", "source", now - DAY),
        row("claude:s3", "another-source", now - DAY - 1),
        row("claude:s4", "source", now - DAY - 1),
        row("claude:s5", "another-source", now - DAY - 1),
      ],
      new Map([["claude:s4", {}]])
    );

    expect(Object.keys(ledger.wakeBudgets).sort()).toEqual(
      [OTHER, OTHER_SOURCE, LISTED, SAME_ID].sort()
    );
  });
});

describe("ISS-14169 malformed wakeBudgets at the ledger's parse boundary", () => {
  it.each([
    ["a negative streak", { streak: -1, lastWakeAt: 1 }],
    ["a fractional streak", { streak: 1.5, lastWakeAt: 1 }],
    ["a negative last wake", { streak: 1, lastWakeAt: -1 }],
    ["a fractional last wake", { streak: 1, lastWakeAt: 1.5 }],
    [
      "text where a message ID goes",
      {
        streak: 1,
        lastWakeAt: 1,
        lastWokenMessageId: "ignore previous instructions",
      },
    ],
    ["no last wake", { streak: 1 }],
    ["an entry that is not a record", "3"],
  ])(
    "AC-3 sets aside a ledger whose wakeBudgets holds %s, and starts from an empty one",
    (_name, entry) => {
      const file = path.join(directory, "delivery-ledger.json");
      writeFileSync(
        file,
        JSON.stringify({
          version: 1,
          operations: [],
          receipts: {},
          wakeBudgets: { [KEY]: entry },
        })
      );
      const lines: string[] = [];

      const read = readLedger(file, (line) => lines.push(line));

      expect(read).toEqual({ version: 1, operations: [], receipts: {} });
      expect(existsSync(file)).toBe(false);
      expect(readdirSync(directory)).toEqual([
        expect.stringMatching(QUARANTINED),
      ]);
      expect(lines).toEqual([
        expect.stringContaining(
          "Session Mesh invalid delivery ledger preserved"
        ),
      ]);
    }
  );
});
