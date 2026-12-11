import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readLedger } from "../src/main/session-mesh/session-mesh-delivery-ledger.js";
import { SESSION_MESH_OPEN_SESSION_BACKSTOP_MS } from "../src/main/session-mesh/session-mesh-session-registry.js";
import {
  SESSION_MESH_WAKE_BUDGETS_MAX,
  SESSION_MESH_WAKE_FLOOR_MS,
  type SessionMeshWakeBudget,
  SessionMeshWakeBudgets,
} from "../src/main/session-mesh/session-mesh-wake-budget.js";

const id = (index: number) =>
  `0199a1b2-0000-7000-8000-${String(index).padStart(12, "0")}`;
const NOW = 10 * SESSION_MESH_OPEN_SESSION_BACKSTOP_MS;

let now: number;
let writes: number;
let directory: string;

beforeEach(() => {
  now = NOW;
  writes = 0;
  directory = mkdtempSync(path.join(os.tmpdir(), "mesh-wake-record-"));
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

type TestLedger = ConstructorParameters<typeof SessionMeshWakeBudgets>[0];

function budgetsOver(ledger: TestLedger) {
  return new SessionMeshWakeBudgets(
    ledger,
    () => {
      writes += 1;
    },
    () => now
  );
}

function fullRecordSet(count: number): Record<string, SessionMeshWakeBudget> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, index) => [
      `k${index}`,
      { streak: 1, lastWakeAt: NOW - count + index },
    ])
  );
}

describe("ISS-14169 the record set's cap (AC-4)", () => {
  it("AC-4 AC-5d evicts the record woken longest ago when a new session is counted at the cap, and never holds more than 500", () => {
    const ledger: TestLedger = {
      wakeBudgets: fullRecordSet(SESSION_MESH_WAKE_BUDGETS_MAX),
    };
    const budgets = budgetsOver(ledger);

    const counted = budgets.tryCount("new", id(1));

    expect(counted).toBe(true);
    expect(Object.keys(ledger.wakeBudgets ?? {})).toHaveLength(500);
    expect(ledger.wakeBudgets?.k0).toBeUndefined();
    expect(ledger.wakeBudgets?.k1).toEqual({
      streak: 1,
      lastWakeAt: NOW - 499,
    });
    expect(ledger.wakeBudgets?.new).toEqual({
      streak: 1,
      lastWakeAt: NOW,
      lastWokenMessageId: id(1),
    });
    expect(writes).toBe(1);
  });

  it("AC-4 AC-5d evicts nothing when a session already in the set is counted at the cap", () => {
    const ledger: TestLedger = {
      wakeBudgets: fullRecordSet(SESSION_MESH_WAKE_BUDGETS_MAX),
    };
    const budgets = budgetsOver(ledger);
    now += SESSION_MESH_WAKE_FLOOR_MS;

    expect(budgets.tryCount("k7", id(2))).toBe(true);
    expect(Object.keys(ledger.wakeBudgets ?? {})).toHaveLength(500);
    expect(ledger.wakeBudgets?.k0).toBeDefined();
    expect(ledger.wakeBudgets?.k7?.streak).toBe(2);
  });

  it("AC-4 AC-5d trims a ledger that holds more than 500 records to the 500 woken last", () => {
    const ledger: TestLedger = { wakeBudgets: fullRecordSet(502) };

    budgetsOver(ledger);

    expect(Object.keys(ledger.wakeBudgets ?? {})).toHaveLength(500);
    expect([ledger.wakeBudgets?.k0, ledger.wakeBudgets?.k1]).toEqual([
      undefined,
      undefined,
    ]);
    expect(ledger.wakeBudgets?.k2).toBeDefined();
  });

  it("AC-4 AC-5d breaks a tie on the last wake by key, whatever order the ledger holds the records in", () => {
    const tied = Object.fromEntries(
      Array.from({ length: SESSION_MESH_WAKE_BUDGETS_MAX }, (_, index) => [
        `k${String(SESSION_MESH_WAKE_BUDGETS_MAX - 1 - index).padStart(3, "0")}`,
        { streak: 1, lastWakeAt: NOW - 1 },
      ])
    );
    const ledger: TestLedger = { wakeBudgets: tied };

    budgetsOver(ledger).tryCount("new", id(1));

    expect(Object.keys(tied)[0]).toBe("k499");
    expect([ledger.wakeBudgets?.k000, ledger.wakeBudgets?.k499]).toEqual([
      undefined,
      { streak: 1, lastWakeAt: NOW - 1 },
    ]);
  });

  it("AC-1 keeps a record however long ago its session was last woken: a session's run ends with the session, not with its last wake", () => {
    const ledger: TestLedger = {
      wakeBudgets: {
        a: {
          streak: 3,
          lastWakeAt: NOW - 2 * SESSION_MESH_OPEN_SESSION_BACKSTOP_MS,
        },
      },
    };
    const budgets = budgetsOver(ledger);

    budgets.tryCount("b", id(1));

    expect(budgets.isSpent("a")).toBe(true);
    expect(Object.keys(ledger.wakeBudgets ?? {}).sort()).toEqual(["a", "b"]);
  });
});

describe("ISS-14169 ledgers the builds around this one write (AC-3)", () => {
  const sourceKey = '["org-a","user-a","desktop-a"]';
  const row = {
    agentId: "claude:s1",
    sessionId: "s1",
    harness: "claude" as const,
    sourceKey,
    cwd: "/repo",
    touched: NOW,
  };

  function written(ledger: Record<string, unknown>) {
    const file = path.join(directory, "delivery-ledger.json");
    writeFileSync(
      file,
      JSON.stringify({ version: 1, operations: [], receipts: {}, ...ledger })
    );
    const logs: string[] = [];
    return { ledger: readLedger(file, (line) => logs.push(line)), logs, file };
  }

  it("AC-3 AC-5c reads a ledger with no wakeBudgets as no budget spent", () => {
    const { ledger, logs } = written({ sessions: [row] });

    const budgets = budgetsOver(ledger);

    expect(logs).toEqual([]);
    expect(budgets.get(`${sourceKey}:claude:s1`)).toBeUndefined();
    expect(budgets.allows(`${sourceKey}:claude:s1`)).toBe(true);
    expect(ledger.wakeBudgets).toBeUndefined();
  });

  it("AC-3 AC-5c moves the run a saved session row carries into the record and off the row", () => {
    const { ledger, logs } = written({
      sessions: [
        {
          ...row,
          wakeStreak: 3,
          lastWakeAt: NOW - 1000,
          lastWokenMessageId: id(3),
        },
      ],
    });

    const budgets = budgetsOver(ledger);

    expect(logs).toEqual([]);
    expect(budgets.get(`${sourceKey}:claude:s1`)).toEqual({
      streak: 3,
      lastWakeAt: NOW - 1000,
      lastWokenMessageId: id(3),
    });
    expect(budgets.isSpent(`${sourceKey}:claude:s1`)).toBe(true);
    expect(ledger.sessions).toEqual([row]);
  });

  it("AC-3 keeps the record when a saved row also carries a run, and takes the run off the row", () => {
    const { ledger } = written({
      sessions: [{ ...row, wakeStreak: 3, lastWakeAt: NOW - 1000 }],
      wakeBudgets: {
        [`${sourceKey}:claude:s1`]: { streak: 0, lastWakeAt: NOW - 500 },
      },
    });

    const budgets = budgetsOver(ledger);

    expect(budgets.get(`${sourceKey}:claude:s1`)).toEqual({
      streak: 0,
      lastWakeAt: NOW - 500,
    });
    expect(ledger.sessions).toEqual([row]);
  });

  it("AC-3 counts the floor from now when the saved last wake is ahead of this run's clock", () => {
    const { ledger } = written({
      wakeBudgets: {
        k: { streak: 1, lastWakeAt: NOW + 10 * SESSION_MESH_WAKE_FLOOR_MS },
      },
    });
    const budgets = budgetsOver(ledger);

    const atLoad = budgets.allows("k");
    now += SESSION_MESH_WAKE_FLOOR_MS;

    expect(atLoad).toBe(false);
    expect(budgets.allows("k")).toBe(true);
  });

  it("AC-3 reads a ledger carrying a field this build does not know without setting it aside, as an older Desktop reads wakeBudgets", () => {
    const { ledger, logs, file } = written({
      sessions: [row],
      aFieldFromANewerBuild: { anything: true },
    });

    expect(logs).toEqual([]);
    expect(existsSync(file)).toBe(true);
    expect(readdirSync(directory)).toEqual(["delivery-ledger.json"]);
    expect(ledger.sessions).toEqual([row]);
  });
});
