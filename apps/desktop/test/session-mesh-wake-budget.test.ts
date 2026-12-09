import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sessionMeshPersistedSessionValidator } from "../src/main/session-mesh/session-mesh-session-registry.js";
import {
  SESSION_MESH_WAKE_DIRECTORY,
  SessionMeshWake,
  sessionMeshWakeNotice,
} from "../src/main/session-mesh/session-mesh-wake.js";
import {
  SESSION_MESH_WAKE_FLOOR_MS,
  SESSION_MESH_WAKE_STREAK_MAX,
  type SessionMeshWakeBudget,
} from "../src/main/session-mesh/session-mesh-wake-budget.js";

const KEY = "source:claude:s1";
const id = (index: number) =>
  `0199a1b2-0000-7000-8000-${String(index).padStart(12, "0")}`;

let now: number;
let enabled: boolean;
let directory: string;
let ledger: { wakeBudgets?: Record<string, SessionMeshWakeBudget> };
let wake: SessionMeshWake;

beforeEach(() => {
  now = 1_000_000;
  enabled = true;
  directory = mkdtempSync(path.join(os.tmpdir(), "mesh-wake-budget-"));
  ledger = {};
  wake = new SessionMeshWake({
    now: () => now,
    isEnabled: () => enabled,
    directory,
    codex: null,
    ledger,
    persist: () => undefined,
  });
  wake.arm(KEY, "s1");
});

function savedLedger(key: string, budget?: SessionMeshWakeBudget) {
  return { wakeBudgets: budget ? { [key]: { ...budget } } : {} };
}
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function wokenWith(messageId: string) {
  const offered = wake.offer(KEY, [messageId]);
  return { offered, answer: offered ? wake.take(KEY) : undefined };
}

describe("SessionMeshWake across a Desktop restart (ISS-14107 AC-36, AC-42)", () => {
  function restarted(
    budget: SessionMeshWakeBudget | undefined,
    agentId = "claude:s1",
    codex: ConstructorParameters<typeof SessionMeshWake>[0]["codex"] = null
  ) {
    const subject = new SessionMeshWake({
      now: () => now,
      isEnabled: () => enabled,
      directory,
      codex,
      ledger: savedLedger(`source:${agentId}`, budget),
      persist: () => undefined,
    });
    subject.restore(
      "source",
      [
        {
          agentId,
          sessionId: agentId.slice(agentId.indexOf(":") + 1),
          sourceKey: "source",
          cwd: "/repo",
          touched: now,
          wakeArmed: true,
        },
      ],
      new Map([[agentId, {}]])
    );
    return subject;
  }

  it("keeps the run of wakes, the floor, and the woken turn's notice: two wakes, a restart, one more allowed after the floor, the next refused, and the user's prompt ends the run", () => {
    wokenWith(id(1));
    now += SESSION_MESH_WAKE_FLOOR_MS;
    wokenWith(id(2));
    const budget = ledger.wakeBudgets?.[KEY];

    const subject = restarted(budget);
    const insideTheFloor = subject.offer(KEY, [id(3)]);
    now += SESSION_MESH_WAKE_FLOOR_MS;
    const third = subject.offer(KEY, [id(3)]);
    subject.take(KEY);
    now += SESSION_MESH_WAKE_FLOOR_MS;
    const fourth = subject.offer(KEY, [id(4)]);
    subject.userPrompted(KEY, sessionMeshWakeNotice(id(3)));
    const afterTheWokenTurnsPrompt = subject.offer(KEY, [id(4)]);
    subject.userPrompted(KEY, "carry on");

    expect(budget).toEqual({
      streak: 2,
      lastWakeAt: now - 2 * SESSION_MESH_WAKE_FLOOR_MS,
      lastWokenMessageId: id(2),
    });
    expect([insideTheFloor, third, fourth, afterTheWokenTurnsPrompt]).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(subject.offer(KEY, [id(4)])).toBe(true);
  });

  it("ends the saved run when the session's user prompts it before the restore reaches it, and not for the woken turn's own prompt", () => {
    const budget = {
      streak: SESSION_MESH_WAKE_STREAK_MAX,
      lastWakeAt: now - SESSION_MESH_WAKE_FLOOR_MS,
      lastWokenMessageId: id(3),
    };
    const fresh = () =>
      new SessionMeshWake({
        now: () => now,
        isEnabled: () => enabled,
        directory,
        codex: null,
        ledger: savedLedger(KEY, budget),
        persist: () => undefined,
      });
    const restoreWith = (subject: SessionMeshWake) =>
      subject.restore(
        "source",
        [
          {
            agentId: "claude:s1",
            sessionId: "s1",
            sourceKey: "source",
            cwd: "/repo",
            touched: now,
            wakeArmed: true,
          },
        ],
        new Map([["claude:s1", {}]])
      );
    const userFirst = fresh();
    userFirst.userPrompted(KEY, "carry on");
    restoreWith(userFirst);
    const wokenFirst = fresh();
    wokenFirst.userPrompted(
      KEY,
      `Stop hook blocking error from command "FileChanged": ${sessionMeshWakeNotice(id(3))}`
    );
    restoreWith(wokenFirst);

    expect(userFirst.isWakeable(KEY)).toBe(true);
    expect(wokenFirst.isWakeable(KEY)).toBe(false);
  });

  it("ends a restored Codex session's saved run when its user prompts it while Desktop is still asking the daemon", async () => {
    let answer: (loaded: boolean) => void = () => undefined;
    let asked: () => void = () => undefined;
    const askedTheDaemon = new Promise<void>((resolve) => {
      asked = resolve;
    });
    const subject = new SessionMeshWake({
      now: () => now,
      isEnabled: () => enabled,
      directory,
      codex: {
        isLoaded: () =>
          new Promise<boolean>((resolve) => {
            answer = resolve;
            asked();
          }),
        send: () => Promise.resolve(true),
      },
      ledger: savedLedger("source:codex:t1", {
        streak: SESSION_MESH_WAKE_STREAK_MAX,
        lastWakeAt: now - SESSION_MESH_WAKE_FLOOR_MS,
        lastWokenMessageId: id(3),
      }),
      persist: () => undefined,
    });
    subject.restore(
      "source",
      [
        {
          agentId: "codex:t1",
          sessionId: "t1",
          sourceKey: "source",
          cwd: "/repo",
          touched: now,
          wakeArmed: true,
        },
      ],
      new Map([["codex:t1", {}]])
    );
    await askedTheDaemon;

    subject.userPrompted("source:codex:t1", "carry on");
    answer(true);
    await subject.settled();

    expect(subject.isWakeable("source:codex:t1")).toBe(true);
  });

  it("keeps a restored Codex session's saved run when the daemon does not hold its thread yet, and applies it when a later turn end arms it", async () => {
    let loaded = false;
    const budget = {
      streak: SESSION_MESH_WAKE_STREAK_MAX,
      lastWakeAt: now - SESSION_MESH_WAKE_FLOOR_MS,
      lastWokenMessageId: id(3),
    };
    const saved = savedLedger("source:codex:t1", budget);
    const subject = new SessionMeshWake({
      now: () => now,
      isEnabled: () => enabled,
      directory,
      codex: {
        isLoaded: () => Promise.resolve(loaded),
        send: () => Promise.resolve(true),
      },
      ledger: saved,
      persist: () => undefined,
    });
    subject.restore(
      "source",
      [
        {
          agentId: "codex:t1",
          sessionId: "t1",
          sourceKey: "source",
          cwd: "/repo",
          touched: now,
          wakeArmed: true,
        },
      ],
      new Map([["codex:t1", {}]])
    );
    await subject.settled();
    const kept = { ...saved.wakeBudgets["source:codex:t1"] };
    const savedAsArmed = subject.isArmed("source:codex:t1");

    loaded = true;
    subject.observe("source:codex:t1", {
      harness: "codex",
      hookType: "Stop",
      data: { session_id: "t1", cwd: "/repo" },
    });
    await subject.settled();

    expect(kept).toEqual(budget);
    expect(savedAsArmed).toBe(true);
    expect(subject.isArmed("source:codex:t1")).toBe(true);
    expect(subject.isWakeable("source:codex:t1")).toBe(false);
  });

  it("keeps a Codex session armed by a turn end before the restore reached it on its saved run, so no wake is offered on a fresh budget while the daemon is asked", async () => {
    let answer: (loaded: boolean) => void = () => undefined;
    let asked: () => void = () => undefined;
    const askedAgain = new Promise<void>((resolve) => {
      asked = resolve;
    });
    let checks = 0;
    const subject = new SessionMeshWake({
      now: () => now,
      isEnabled: () => enabled,
      directory,
      codex: {
        isLoaded: () => {
          checks += 1;
          return checks === 1
            ? Promise.resolve(true)
            : new Promise<boolean>((resolve) => {
                answer = resolve;
                asked();
              });
        },
        send: () => Promise.resolve(true),
      },
      ledger: savedLedger("source:codex:t1", {
        streak: SESSION_MESH_WAKE_STREAK_MAX,
        lastWakeAt: now - SESSION_MESH_WAKE_FLOOR_MS,
        lastWokenMessageId: id(3),
      }),
      persist: () => undefined,
    });
    subject.observe("source:codex:t1", {
      harness: "codex",
      hookType: "Stop",
      data: { session_id: "t1", cwd: "/repo" },
    });
    await subject.settled();

    subject.restore(
      "source",
      [
        {
          agentId: "codex:t1",
          sessionId: "t1",
          sourceKey: "source",
          cwd: "/repo",
          touched: now,
          wakeArmed: true,
        },
      ],
      new Map([["codex:t1", {}]])
    );
    const offeredWhileAsking = subject.offer("source:codex:t1", [id(4)]);
    await askedAgain;
    answer(true);
    await subject.settled();

    expect(offeredWhileAsking).toBe(false);
    expect(subject.isWakeable("source:codex:t1")).toBe(false);
  });

  it("does not wake again for the message it last woke the session for", () => {
    wokenWith(id(1));
    const subject = restarted(ledger.wakeBudgets?.[KEY]);
    now += SESSION_MESH_WAKE_FLOOR_MS;

    expect(subject.offer(KEY, [id(1)])).toBe(false);
    expect(subject.offer(KEY, [id(2)])).toBe(true);
  });

  it(`gives a session saved before the budget was kept a fresh run of ${SESSION_MESH_WAKE_STREAK_MAX}, as the build before did`, () => {
    const subject = restarted(undefined);

    for (let index = 1; index <= SESSION_MESH_WAKE_STREAK_MAX; index += 1) {
      expect(subject.offer(KEY, [id(index)])).toBe(true);
      subject.take(KEY);
      now += SESSION_MESH_WAKE_FLOOR_MS;
    }
    expect(subject.offer(KEY, [id(99)])).toBe(false);
  });

  it("keeps a Codex session's run of wakes too, once the daemon says it still holds the thread", async () => {
    const subject = restarted(
      {
        streak: SESSION_MESH_WAKE_STREAK_MAX,
        lastWakeAt: now - SESSION_MESH_WAKE_FLOOR_MS,
        lastWokenMessageId: id(3),
      },
      "codex:t1",
      {
        isLoaded: () => Promise.resolve(true),
        send: () => Promise.resolve(true),
      }
    );
    await subject.settled();

    expect(subject.isArmed("source:codex:t1")).toBe(true);
    expect(subject.isWakeable("source:codex:t1")).toBe(false);
    expect(subject.offer("source:codex:t1", [id(4)])).toBe(false);
  });

  it("keeps a restored Codex session's budget in the ledger while the daemon is asked and once it is restored, with nothing more to write", async () => {
    let answer: (loaded: boolean) => void = () => undefined;
    let asked: () => void = () => undefined;
    const askedTheDaemon = new Promise<void>((resolve) => {
      asked = resolve;
    });
    const changes: string[] = [];
    const budget = {
      streak: 2,
      lastWakeAt: now - SESSION_MESH_WAKE_FLOOR_MS,
      lastWokenMessageId: id(2),
    };
    const saved = savedLedger("source:codex:t1", budget);
    const subject = new SessionMeshWake({
      now: () => now,
      isEnabled: () => enabled,
      directory,
      codex: {
        isLoaded: () =>
          new Promise<boolean>((resolve) => {
            answer = resolve;
            asked();
          }),
        send: () => Promise.resolve(true),
      },
      ledger: saved,
      persist: () => changes.push("changed"),
    });
    subject.restore(
      "source",
      [
        {
          agentId: "codex:t1",
          sessionId: "t1",
          sourceKey: "source",
          cwd: "/repo",
          touched: now,
          wakeArmed: true,
        },
      ],
      new Map([["codex:t1", {}]])
    );
    await askedTheDaemon;
    const whileAsking = { ...saved.wakeBudgets["source:codex:t1"] };

    answer(true);
    await subject.settled();

    expect(whileAsking).toEqual(budget);
    expect(saved.wakeBudgets["source:codex:t1"]).toEqual(budget);
    expect(changes).toEqual([]);
  });

  it("reports no budget change for a Codex wake that finishes after the runtime stopped", async () => {
    const changes: string[] = [];
    const written: { wakeBudgets?: Record<string, SessionMeshWakeBudget> } = {};
    let subject: SessionMeshWake | undefined;
    subject = new SessionMeshWake({
      now: () => now,
      isEnabled: () => enabled,
      directory,
      codex: {
        isLoaded: () => Promise.resolve(true),
        send: ({ stillWanted }) => {
          subject?.clear();
          return Promise.resolve(stillWanted?.() === true);
        },
      },
      ledger: written,
      persist: () => changes.push("changed"),
    });
    subject.observe("source:codex:t1", {
      harness: "codex",
      hookType: "Stop",
      data: { session_id: "t1", cwd: "/repo" },
    });
    await subject.settled();

    expect(subject.offer("source:codex:t1", [id(1)])).toBe(true);
    await subject.settled();

    expect(changes).toEqual([]);
    expect(written.wakeBudgets?.["source:codex:t1"]).toBeUndefined();
  });

  it("saves a Codex wake as its request is sent, so a sign-out before the daemon answers keeps it", async () => {
    const saved: unknown[] = [];
    const written: { wakeBudgets?: Record<string, SessionMeshWakeBudget> } = {};
    let subject: SessionMeshWake | undefined;
    subject = new SessionMeshWake({
      now: () => now,
      isEnabled: () => enabled,
      directory,
      codex: {
        isLoaded: () => Promise.resolve(true),
        send: ({ stillWanted }) => {
          const sent = stillWanted?.() === true;
          subject?.clear();
          return Promise.resolve(sent);
        },
      },
      ledger: written,
      persist: () =>
        saved.push({ ...written.wakeBudgets?.["source:codex:t1"] }),
    });
    subject.observe("source:codex:t1", {
      harness: "codex",
      hookType: "Stop",
      data: { session_id: "t1", cwd: "/repo" },
    });
    await subject.settled();

    expect(subject.offer("source:codex:t1", [id(1)])).toBe(true);
    await subject.settled();

    expect(saved).toEqual([
      { streak: 1, lastWakeAt: now, lastWokenMessageId: id(1) },
    ]);
  });

  it("reports nothing to keep for a session that was never woken, and writes the ledger each time the budget changes", () => {
    const changes: string[] = [];
    const written: { wakeBudgets?: Record<string, SessionMeshWakeBudget> } = {};
    const subject = new SessionMeshWake({
      now: () => now,
      isEnabled: () => enabled,
      directory,
      codex: null,
      ledger: written,
      persist: () => changes.push("changed"),
    });
    subject.arm(KEY, "s1");
    const before = written.wakeBudgets?.[KEY];

    subject.offer(KEY, [id(1)]);
    subject.take(KEY);
    subject.userPrompted(KEY, "carry on");
    subject.userPrompted(KEY, "and again");

    expect(before).toBeUndefined();
    expect(changes).toEqual(["changed", "changed"]);
  });

  it("counts the floor from now when the saved last wake is ahead of this run's clock", () => {
    const subject = restarted({
      streak: 1,
      lastWakeAt: now + 10 * SESSION_MESH_WAKE_FLOOR_MS,
      lastWokenMessageId: id(1),
    });
    now += SESSION_MESH_WAKE_FLOOR_MS;

    expect(subject.offer(KEY, [id(2)])).toBe(true);
  });

  it("reads a ledger row without the budget, and refuses one whose last woken message is not a message ID or whose last wake is not a whole, non-negative time", () => {
    const row = {
      agentId: "claude:s1",
      sessionId: "s1",
      harness: "claude",
      sourceKey: "source",
      cwd: "/repo",
      touched: 0,
    };

    expect(sessionMeshPersistedSessionValidator.parse(row)).toEqual(row);
    expect(
      sessionMeshPersistedSessionValidator.safeParse({
        ...row,
        lastWokenMessageId: "ignore previous instructions",
      }).success
    ).toBe(false);
    expect(
      [-1, 1.5].map(
        (lastWakeAt) =>
          sessionMeshPersistedSessionValidator.safeParse({ ...row, lastWakeAt })
            .success
      )
    ).toEqual([false, false]);
  });
});

describe("SessionMeshWake, one watch per session and none for a subagent (ISS-14107 AC-40)", () => {
  const event = (
    hookType: string,
    data: Record<string, unknown>
  ): { harness: string; hookType: string; data: Record<string, unknown> } => ({
    harness: "claude",
    hookType,
    data,
  });

  it("does not arm a watch for a subagent's start, even one that says its watch hooks are installed", () => {
    const subject = new SessionMeshWake({
      now: () => now,
      isEnabled: () => enabled,
      directory,
      codex: null,
      ledger: {},
      persist: () => undefined,
    });

    subject.observe(
      "source:claude:s9",
      event("SessionStart", {
        session_id: "s9",
        agent_id: "sub-1",
        mesh_wake_armed: true,
      })
    );

    expect(subject.isArmed("source:claude:s9")).toBe(false);
  });

  it("does not arm a watch when a subagent finishes", () => {
    const subject = new SessionMeshWake({
      now: () => now,
      isEnabled: () => enabled,
      directory,
      codex: null,
      ledger: {},
      persist: () => undefined,
    });

    subject.observe(
      "source:claude:s9",
      event("SubagentStop", {
        session_id: "s9",
        agent_id: "sub-1",
        mesh_wake_armed: true,
      })
    );

    expect(subject.isArmed("source:claude:s9")).toBe(false);
  });

  it("keeps one watch for a session that starts again: one file, one touch and one answer per wake", () => {
    wake.observe(
      KEY,
      event("SessionStart", {
        session_id: "s1",
        source: "resume",
        mesh_wake_armed: true,
      })
    );
    wake.arm(KEY, "s1");

    const offered = wake.offer(KEY, [id(1)]);
    const files = readdirSync(
      path.join(directory, SESSION_MESH_WAKE_DIRECTORY)
    );

    expect(offered).toBe(true);
    expect(files).toEqual(["s1"]);
    expect(wake.take(KEY)).toEqual({ wake: sessionMeshWakeNotice(id(1)) });
    expect(wake.take(KEY)).toEqual({ release: true });
  });
});
